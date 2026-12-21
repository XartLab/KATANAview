// SPDX-License-Identifier: AGPL-3.0-only
// 全市场的概念与行业成分（#2969）：市场主线、主线排行、板块涨幅轮动、题材成分、阶段段的主导主线都要「票 → 板块」的整张映射。
// 新浪的板块成分（board-members.ts）要一个板块一个板块问，几百个板块串行要半小时以上；这里用东方财富 datacenter-web 的 F10 报表
// RPT_F10_CORETHEME_BOARDTYPE，一行是一只票在一个板块里，翻页就是全量。2026-12-22 从本机实测：111,074 行、23 页（一页 5000 行），
// 每页 1.8–21.8 秒，(SECUCODE, NEW_BOARD_CODE) 没有重复；没有上游文档，字段含义照数据认：
// - BOARD_TYPE='行业'：BOARD_LEVEL 1、2、3 级各一行，5664 只票每只三级各恰好一个。行业取前两级、写成「电子-半导体」，照 tick-stock-panel 的
//   backend/app/services/market_mainline.py（_INDUSTRY_LEVEL = 2，@2fcd397，2026-12-22 读）；二级名尾巴上的「Ⅱ」去掉，去掉后跟一级同名的只写一级。
// - BOARD_TYPE='板块'：地域，不收。
// - BOARD_TYPE 为空：题材与风格、名单混在一起，用 IS_PRECISE='1' 认题材（404 个）。逐个看过名字：'0'（84 个）是融资融券、深股通、机构重仓、昨日涨停、低价股
//   这类名单与风格，空（88 个）是连续亏损、小盘成长、2026 中报预增这类财务与风格。分错的：该算题材却是 '0' 或空的有华为昇腾、反内卷概念、期货概念、酿酒概念、
//   虚拟数字人、粮食概念，漏掉；'1' 里混着地域与主题政策（西部大开发、深圳特区、雄安新区、几个自贸区）和央国企改革、独角兽、贬值受益，照收——
//   成分上千的央国企改革、机器人概念等由主线的成分上限（默认 600）去掉。不按名字写死例外：名单会变。
// 上面是题材排名的规矩（concept、industry 两份）。板块成分（cn.boardMembers，#2692）另存一份不筛的（boards）：BOARD_TYPE 三种都收、按板块代码存。
// 「热门板块」（cn.boards，push2 的 clist）列的概念就是这里 BOARD_TYPE 为空的全部，融资融券、昨日涨停这些名单也在内；代码是同一套 BK。
// 2026-12-22 实测：clist 的概念 576 个、行业 495 个（取自东方财富自己的 data.eastmoney.com/dataapi/bkzj/getbkzj，push2 从本机连不上），
// 1071 个的代码全在这张表里；只有「B股」（BK0636）成分全是 B 股、列不出票。只收 IS_PRECISE='1' 的话概念只剩 404 个点得开。
// 上游只给当前这一刻的成分，没有历史版本：往回看是拿今天的成分看过去，归属会漂移（同 TSP docs/market-phase.md 的口径提示），表里写清快照的日子。
// 存一份全量：数据目录 ashare/theme-membership.json.gz（没给数据目录只在内存里），带取到的时刻。没有、或早于最近一个交易日 17:30 的就在后台重取
// （17:30 同盘后包的点，day-bars.ts）；翻页全取齐、行数对得上才换，少一页都不换，过 30 分钟再试。请求走数据中心那一个请求口（串行、限频，index.ts），排在前台请求后面。

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { CnMemberBoardKind } from '@katanaview/market/wire/cn/history'
import { runInBackground } from '../../priority.ts'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { latestPackageDay, PUBLISH_AFTER } from './day-bars.ts'
import { dayTime } from './periods.ts'
import { stockRef } from './pools.ts'

const REPORT = 'RPT_F10_CORETHEME_BOARDTYPE'
const COLUMNS = 'SECUCODE,NEW_BOARD_CODE,BOARD_NAME,BOARD_TYPE,BOARD_LEVEL,IS_PRECISE'
/** 一页 5000 行是上游肯给的上限附近（2026-12-22 实测 5000 能全回）；最多翻 60 页（30 万行），比现在的 23 页宽出一倍多。 */
const PAGE_SIZE = 5000
const MAX_PAGES = 60
const MINUTE = 60_000
const BEIJING = 8 * 3_600_000
/** 失败后再试的间隔：同 day-bars.ts 的 RETRY_MS。 */
const RETRY_MS = 30 * MINUTE
/** 一页等多久：2026-12-22 单独取 23 页最慢一页 21.8 秒，请求口默认的 15 秒会让整份白取（同日起真服务时撞上过）；留到近三倍。 */
const PAGE_TIMEOUT_MS = 60_000
const HEADERS = { Referer: 'https://data.eastmoney.com/' }

/** 票 → 板块的一对：[代码.交易所, 板块名]。 */
export type MemberPair = readonly [string, string]
/** 一个板块：members 是 Membership.symbols 的下标（11 万对各写一遍代码太占内存）。 */
export type EmBoard = { code: string; name: string; kind: CnMemberBoardKind; level: number | null; members: number[] }
export type Membership = {
  /** 取到这份成分的时刻（毫秒 epoch）。 */
  fetchedAt: number
  concept: MemberPair[]
  industry: MemberPair[]
  /** 全部板块，不筛。成分全是 B 股的也在，members 是空的。 */
  boards: EmBoard[]
  /** 出现过的票（代码.交易所）。 */
  symbols: string[]
}

type Row = {
  SECUCODE: string
  NEW_BOARD_CODE: string
  BOARD_NAME: string
  BOARD_TYPE: unknown
  BOARD_LEVEL: unknown
  IS_PRECISE: unknown
}

const changed = () => new UpstreamError(`东方财富 ${REPORT} 的格式不对，接口可能变了`, 'format_changed')

/** 一页响应 → 行、总页数、总行数。 */
export function parseMembershipPage(payload: unknown): { rows: Row[]; pages: number; count: number } {
  const result = (payload as { result?: { data?: unknown; pages?: unknown; count?: unknown } | null } | null)?.result
  if (!result || !Array.isArray(result.data) || typeof result.pages !== 'number' || typeof result.count !== 'number')
    throw changed()
  const rows = result.data as Row[]
  if (
    rows.some(
      (row) =>
        typeof row?.SECUCODE !== 'string' ||
        typeof row.BOARD_NAME !== 'string' ||
        typeof row.NEW_BOARD_CODE !== 'string',
    )
  )
    throw changed()
  return { rows, pages: result.pages, count: result.count }
}

/** 全部行 → 概念与行业的成分；B 股等认不出板块的票不收。 */
export function membershipOf(rows: readonly Row[], fetchedAt: number): Membership {
  const concept: MemberPair[] = []
  const levels = new Map<string, { one?: string; two?: string }>()
  const boards = new Map<string, EmBoard>()
  const indexes = new Map<string, number>()
  for (const row of rows) {
    const ref = stockRef(row.SECUCODE.split('.')[0]!)
    let board = boards.get(row.NEW_BOARD_CODE)
    if (!board) boards.set(row.NEW_BOARD_CODE, (board = boardOfRow(row)))
    if (!ref) continue
    let index = indexes.get(ref)
    if (index === undefined) indexes.set(ref, (index = indexes.size))
    board.members.push(index)
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 上游字段的取值，不是界面文案
    if (row.BOARD_TYPE === '行业') {
      const level = levels.get(ref) ?? {}
      levels.set(ref, level)
      if (row.BOARD_LEVEL === '1') level.one = row.BOARD_NAME
      else if (row.BOARD_LEVEL === '2') level.two = row.BOARD_NAME.replace(/Ⅱ$/, '')
    } else if (row.BOARD_TYPE === null && row.IS_PRECISE === '1') concept.push([ref, row.BOARD_NAME])
  }
  const industry = [...levels].flatMap(([ref, { one, two }]): MemberPair[] =>
    one ? [[ref, two && two !== one ? `${one}-${two}` : one]] : [],
  )
  // 判据失效（字段改了取值）时两边会有一边是空的：当格式变了，不拿空的换旧的。
  if (concept.length === 0 || industry.length === 0) throw changed()
  return { fetchedAt, concept, industry, boards: [...boards.values()], symbols: [...indexes.keys()] }
}

const boardOfRow = (row: Row): EmBoard => ({
  code: row.NEW_BOARD_CODE,
  // 上游有的名字尾巴带空格（「百日新高 」），clist 里没有。
  name: row.BOARD_NAME.trim(),
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 上游字段的取值，不是界面文案
  kind: row.BOARD_TYPE === '行业' ? 'industry' : row.BOARD_TYPE === '板块' ? 'region' : 'concept',
  level: Number(row.BOARD_LEVEL) || null,
  members: [],
})

const isMembership = (value: unknown): value is Membership => {
  const it = value as Partial<Membership> | null
  return (
    !!it && typeof it.fetchedAt === 'number' && [it.concept, it.industry, it.boards, it.symbols].every(Array.isArray)
  )
}

export type ThemeMembershipOptions = {
  url: string
  dataDir?: string
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

export type ThemeMembership = {
  /** 开始每分钟看一次要不要重取；返回停止函数。 */
  start(clock: ServiceClock): () => void
  /** 要重取就重取一次（测试直接调）。 */
  sync(): Promise<void>
  /** 现有的成分；还没有是 null。 */
  load(): Promise<Membership | null>
  /** 最近一次没取成的原因；没失败过、或后来取成了是 null。 */
  failure(): string | null
}

export function createThemeMembership(provider: Provider, options: ThemeMembershipOptions): ThemeMembership {
  const now = options.now ?? Date.now
  const file = options.dataDir ? join(options.dataDir, 'ashare', 'theme-membership.json.gz') : null
  let stored: Promise<Membership | null> | null = null
  let failed: { text: string; retryAt: number } | null = null
  let running = false

  async function readFileOnce(): Promise<Membership | null> {
    if (!file) return null
    try {
      const value: unknown = JSON.parse(gunzipSync(await readFile(file)).toString('utf8'))
      if (isMembership(value)) return value
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    }
    options.log?.('A 股板块成分存档读不出来，当作没有，重新取')
    return null
  }
  const load = () => (stored ??= readFileOnce())

  async function fetchAll(): Promise<Membership> {
    const rows: Row[] = []
    let pages = 1
    let count = 0
    for (let page = 1; page <= pages; page++) {
      const query = new URLSearchParams({
        reportName: REPORT,
        columns: COLUMNS,
        pageSize: String(PAGE_SIZE),
        pageNumber: String(page),
        sortColumns: 'SECUCODE,NEW_BOARD_CODE',
        sortTypes: '1,1',
      })
      const got = await provider.request(
        `${options.url}?${query.toString()}`,
        (body) => parseMembershipPage(decodeJson(body)),
        { headers: HEADERS, timeoutMs: PAGE_TIMEOUT_MS },
      )
      if (page === 1) ({ pages, count } = got)
      if (pages > MAX_PAGES) throw changed()
      rows.push(...got.rows)
    }
    if (rows.length !== count)
      throw new UpstreamError(`东方财富 ${REPORT} 应有 ${count} 行，只取到 ${rows.length} 行，不换旧的`)
    return membershipOf(rows, now())
  }

  /** 最近一个交易日 17:30（那天的盘后包该发了）：早于它取的成分算旧。 */
  const dueFrom = () => dayTime(latestPackageDay(now())) + PUBLISH_AFTER * MINUTE - BEIJING

  async function sync() {
    const current = await load()
    if (current && current.fetchedAt >= dueFrom()) return
    if (failed && failed.retryAt > now()) return
    try {
      const next = await runInBackground(fetchAll)
      if (file) {
        await mkdir(join(file, '..'), { recursive: true })
        await writeFile(`${file}.tmp`, gzipSync(JSON.stringify(next)))
        await rename(`${file}.tmp`, file)
      }
      stored = Promise.resolve(next)
      failed = null
      options.log?.(`A 股板块成分：存下了 ${next.concept.length} 对概念、${next.industry.length} 对行业`)
    } catch (error) {
      failed = { text: error instanceof Error ? error.message : String(error), retryAt: now() + RETRY_MS }
      options.log?.('A 股板块成分：这次没取全，留着旧的，过 30 分钟再试', error)
    }
  }

  function run() {
    if (running) return
    running = true
    void sync().finally(() => {
      running = false
    })
  }

  return {
    sync,
    load,
    failure: () => failed?.text ?? null,
    start(clock) {
      run()
      return clock.every(MINUTE, run)
    },
  }
}
