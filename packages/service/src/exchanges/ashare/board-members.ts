// SPDX-License-Identifier: AGPL-3.0-only
// 板块成分 cn.boardMembers（#2167，标准定义在 market wire/cn/history.ts）：新浪板块（行业与概念）里的票。规格定「新浪板块一套自洽」：
// 板块清单与行情用 cn.fundFlow（新浪资金流向页，sina-flow.ts），成分与成分行情用这里（同一家），不跟东方财富的板块名混用（两家名字对不上）。
// 2026-11-20 从本机实测、照事实自己写：
// - GET vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=N&num=100&sort=changepercent&asc=0&node={板块代码}&symbol=&_s_r_a=page
//   板块代码就是 cn.fundFlow 的 code（new_blhy 玻璃行业 19 只、gn_hwqc 华为汽车 97 只、gn_rzrq 融资融券 391 只都取到了）。响应是 UTF-8 JSON 数组（中文是 \uXXXX 转义），
//   一页最多 100 条（num 给 200、500、1000 也只回 100），翻到某页不满 100 条就到头；不认识的板块代码回 []。
// - 一条：symbol（sh603960）、name、trade（现价，字符串）、changepercent（百分数，10 是 10%）、amount（成交额，元）、volume（股）、turnoverratio（换手，百分数）、
//   mktcap 总市值与 nmc 流通市值（万元）、ticktime（行情时刻，HH:MM:SS）。字段位置按名字认，不按位置。
// - 限频：跟复权因子、资金流向共用新浪那一个请求口（串行至少隔 5 秒，index.ts），391 只的板块要 4 页约 20 秒；结果按板块缓存（盘中 60 秒、盘后 10 分钟）。
// - 涨停标记：这只票今天在不在东方财富涨停池（pools.ts 的 cn.limitUp）里。两家的涨停口径可能差一两只（新浪的行情刷新时刻与东方财富不同），所以标的是「涨停池里有没有」，
//   不用涨幅自己判；涨停池取不到时整列是 null，不写 false。
// 没有时间戳：描述的时刻按交易日推（盘中是此刻，收盘后是那天 15:00），同 sina-flow.ts。
//
// 两家板块对齐（#2692）：联动组里的板块也可以是东方财富的（「热门板块」点一行写的是东方财富的板块名），这里按 market 的 cn-board-match.ts 找新浪对应的那个：
// 先名字（原样、归一、同义词），名字对不上再按成分重合兜底。成分重合要两边的成分：东方财富一侧取 datacenter 的「核心题材 · 所属板块」报表
// （RPT_F10_CORETHEME_BOARDTYPE，按 BOARD_NAME 筛，一个板块一次请求；2026-12-05 从本机实测：「人形机器人」351 只、一页 500 条放得下），
// 新浪一侧只取名字最像的 NEIGHBOURS 个候选（每个要按页取、每页隔 5 秒），不把两百多个板块都取一遍。对不上就回空表并在 cn.boardMatch 里写 none，不拿别的板块顶。
// 板块成分的行另带连板数（涨停池的 streak）与龙头标记（cn-board-match.ts 的 pickBoardLeader）。

import {
  boardMatchRow,
  matchBoardByName,
  matchBoardByOverlap,
  nameNeighbours,
  pickBoardLeader,
  type BoardMatch,
  type BoardRef,
  NAME_CONFIDENCE,
} from '@katanaview/market/cn-board-match'
import { CN_BOARD_MATCH, CN_BOARD_MEMBERS } from '@katanaview/market/wire/cn/history'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { parseDatacenter } from './dragon-tiger.ts'
import { marketHours } from './periods.ts'
import { closeOf, tradeDate } from './pools.ts'
import { prefixedStockRef } from './symbols.ts'
import { createTableCache } from './table-cache.ts'

export const SINA_MEMBERS_URL =
  'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData'
const HEADERS = { Referer: 'https://vip.stock.finance.sina.com.cn/' }
const PAGE = 100
/** 最多翻几页（1000 只）：2026-11-20 实测最大的板块融资融券 391 只；超过就报错，不给残缺的一半。 */
const MAX_PAGES = 10
const LIVE_TTL = 60_000
const IDLE_TTL = 600_000
/**
 * 名字对不上时取几个新浪候选来比成分。依据：推导——新浪一页 100 只、每页隔 5 秒（index.ts 的限频），三个候选最坏（各 4 页）约 60 秒，
 * 是第一次点开一个对不上名字的板块肯等的上限；之后按板块缓存。
 */
const NEIGHBOURS = 3
/** 东方财富「核心题材 · 所属板块」报表（datacenter 的 securities 路径，跟龙虎榜同一个域名、同一个请求口）。 */
export const EASTMONEY_BOARD_MEMBERS_PATH = '/securities/api/data/v1/get'
const EM_REPORT = 'RPT_F10_CORETHEME_BOARDTYPE'
/** 东方财富一个板块最多取几页（一页 500）：实测最大的「融资融券」3895 只，8 页。 */
const EM_MAX_PAGES = 10

export const boardMembersSpec = (): DatasetSpec[] => [
  describeDataset(CN_BOARD_MEMBERS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'sina',
      official: false,
      note: 'Sina Finance sector constituents (public web data, not an official API); sector codes are Sina’s own',
    },
  }),
  describeDataset(CN_BOARD_MATCH, {
    refresh: { kind: 'interval', seconds: 600 },
    origin: {
      provider: 'sina',
      official: false,
      note: 'Which Sina sector an Eastmoney sector maps to: by name, then by constituent overlap (Eastmoney and Sina public web data)',
    },
  }),
]

/** 东方财富的证券代码（600000.SH、000555.SZ、920001.BJ）→ ref；不是 A 股股票的是 null。 */
const emStockRef = (code: string): string | null => {
  const match = /^(\d{6})\.(SH|SZ|BJ)$/.exec(code)
  return match ? prefixedStockRef(`${match[2].toLowerCase()}${match[1]}`) : null
}

const changed = () => new UpstreamError('新浪板块成分的格式不对，接口可能变了', 'format_changed')

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
const times = (value: unknown, factor: number) => {
  const parsed = num(value)
  return parsed === null ? null : Math.round(parsed * factor)
}

/** 一页的原文 → 行（还没排名、没标涨停）与这一页上游给了几条（不收的 B 股、基金也算，翻页靠它判断到没到头）；不是数组、条目不是对象是格式变了。 */
export function parseMembers(body: string): { rows: DatasetRow[]; count: number } {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw changed()
  }
  if (!Array.isArray(parsed)) throw changed()
  const rows = parsed.flatMap((item): DatasetRow[] => {
    if (!item || typeof item !== 'object') throw changed()
    const record = item as Record<string, unknown>
    const symbol = prefixedStockRef(typeof record.symbol === 'string' ? record.symbol : '')
    // 板块里混着 B 股、基金（不是股票）的不收。
    if (!symbol) return []
    return [
      {
        rank: null,
        symbol,
        name: typeof record.name === 'string' ? record.name : '',
        last: num(record.trade),
        changePercent: num(record.changepercent),
        amount: num(record.amount),
        turnoverRate: num(record.turnoverratio),
        marketCap: times(record.mktcap, 10_000),
        floatMarketCap: times(record.nmc, 10_000),
        limitUp: null,
        streak: null,
        leader: false,
      },
    ]
  })
  return { rows, count: parsed.length }
}

export type BoardMembersOptions = {
  url?: string
  now?: () => number
  /** 新浪全部板块的代码与名字（行业加概念，cn.fundFlow 的两张表）：把联动组里的板块名换成代码用。 */
  boards?: () => Promise<readonly BoardRef[]>
  /** 东方财富全部板块（行业加概念，cn.boards 的两张表）：认出联动组里的东方财富板块名用；取不到当作不认识。 */
  emBoards?: () => Promise<readonly BoardRef[]>
  /** 东方财富某个板块的成分（ref）：名字对不上时比成分用；不给就只按名字对。 */
  emMembers?: (board: BoardRef) => Promise<ReadonlySet<string>>
  /** 今天涨停池里的品种（ref）→ 连板数；取不到抛错或给 null，涨停、连板两列就是 null。 */
  limitUp?: () => Promise<ReadonlyMap<string, number | null> | null>
}

/** 东方财富某个板块的成分：datacenter 的「核心题材 · 所属板块」报表按板块名筛，翻完所有页。 */
export function createEmBoardMembers(provider: Provider, url: string) {
  return async (board: BoardRef): Promise<ReadonlySet<string>> => {
    const refs = new Set<string>()
    for (let page = 1; page <= EM_MAX_PAGES; page++) {
      const query = new URLSearchParams({
        reportName: EM_REPORT,
        columns: 'SECUCODE,BOARD_NAME',
        filter: `(BOARD_NAME="${board.name.replaceAll('"', '')}")`,
        pageSize: '500',
        pageNumber: String(page),
        source: 'WEB',
        client: 'WEB',
      })
      const got = await provider.request(`${url}?${query.toString()}`, (body) =>
        parseDatacenter(EM_REPORT, decodeJson(body)),
      )
      for (const row of got.rows) {
        const ref = emStockRef(typeof row.SECUCODE === 'string' ? row.SECUCODE : '')
        if (ref) refs.add(ref)
      }
      if (page >= got.pages) return refs
    }
    throw new UpstreamError(`东方财富板块「${board.name}」的成分超过 ${EM_MAX_PAGES} 页，没取全`, 'format_changed')
  }
}

export function createBoardMembers(provider: Provider, options: BoardMembersOptions = {}) {
  const now = options.now ?? Date.now
  const url = options.url ?? SINA_MEMBERS_URL
  const cache = createTableCache(now)
  const ttl = () => (marketHours(now()) ? LIVE_TTL : IDLE_TTL)

  const CODE = /^[a-z]{2,4}_[a-z0-9_]{2,40}$/

  /**
   * 联动组里的板块落到哪个新浪板块（#2692）。新浪的代码、新浪的名字直接用（direct）；东方财富的名字按 cn-board-match.ts 对；
   * 新浪同名两个、两家都不认识是请求的问题（invalid_request），不是上游格式变了（#2181 独立审）。
   */
  async function resolve(input: string): Promise<{ row: DatasetRow; to: string | null }> {
    // 新浪的板块代码直接用，不等板块清单（#2695 审查）：清单只用来给 cn.boardMatch 补上板块名，取不到就拿代码当名字，
    // 不能因为资金流向那两张表失败就把已经给了代码的成分查询也挡住。
    if (CODE.test(input)) {
      let known: BoardRef = { code: input, name: input }
      try {
        known = ((await options.boards?.()) ?? []).find((item) => item.code === input) ?? known
      } catch {
        // 补名失败：照样直通。
      }
      return { row: boardMatchRow('sina', { from: known, direct: true }), to: input }
    }
    const list = (await options.boards?.()) ?? []
    const hits = list.filter((item) => item.name === input)
    if (hits.length === 1) return { row: boardMatchRow('sina', { from: hits[0], direct: true }), to: hits[0].code }
    if (hits.length > 1)
      throw new WireError(
        'invalid_request',
        `新浪的${hits.map((item) => item.type).join('与')}里都有叫「${input}」的板块（${hits.map((item) => item.code).join('、')}），请用代码`,
      )
    let em: readonly BoardRef[] = []
    try {
      em = (await options.emBoards?.()) ?? []
    } catch {
      em = []
    }
    const from = em.find((item) => item.name === input) ?? em.find((item) => item.code === input)
    if (!from)
      throw new WireError(
        'invalid_request',
        `新浪与东方财富的板块里都没有叫「${input}」的（板块名或代码请从「新浪板块」或「热门板块」里选）`,
      )
    const match = await matchEastmoney(from, list)
    return { row: boardMatchRow('eastmoney', match), to: match.to?.code ?? null }
  }

  /** 东方财富板块 → 新浪：名字对上就用；对不上再取成分比（只比名字最像的几个，取不到成分就当没有对应，不猜）。结果按板块缓存。 */
  const matched = new Map<string, { at: number; match: BoardMatch }>()
  async function matchEastmoney(from: BoardRef, list: readonly BoardRef[]): Promise<BoardMatch> {
    const byName = matchBoardByName(from, list)
    if (byName)
      return { from, to: byName.to, method: byName.method, confidence: NAME_CONFIDENCE[byName.method], overlap: null }
    const cached = matched.get(from.code)
    if (cached && now() - cached.at < IDLE_TTL) return cached.match
    let match: BoardMatch = { from, to: null, method: 'none', confidence: 0, overlap: null }
    const candidates = nameNeighbours(from, list, NEIGHBOURS)
    if (options.emMembers && candidates.length > 0) {
      try {
        const sets = new Map<BoardRef, ReadonlySet<string>>([[from, await options.emMembers(from)]])
        for (const candidate of candidates) {
          const table = await cache(`${CN_BOARD_MEMBERS.id}:${candidate.code}`, ttl(), () => load(candidate.code))
          sets.set(candidate, new Set(table.rows.map((row) => String(row.symbol))))
        }
        const best = matchBoardByOverlap(from, candidates, (board) => sets.get(board))
        if (best) match = { from, to: best.to, method: 'overlap', confidence: best.overlap, overlap: best.overlap }
      } catch {
        // 成分取不到：没法比，当作没有对应（界面写「新浪没有对应板块」），不拿名字像的顶。
      }
    }
    matched.set(from.code, { at: now(), match })
    return match
  }

  async function load(board: string): Promise<DatasetTable> {
    const seen = new Map<string, DatasetRow>()
    let page = 1
    for (; page <= MAX_PAGES; page++) {
      const query = new URLSearchParams({
        page: String(page),
        num: String(PAGE),
        sort: 'changepercent',
        asc: '0',
        node: board,
        symbol: '',
        _s_r_a: 'page',
      })
      const got = await provider.request(
        `${url}?${query.toString()}`,
        (body) => parseMembers(new TextDecoder().decode(body)),
        { headers: HEADERS },
      )
      // 盘中排名在翻页之间会动，同一只可能在两页都出现：按代码去重，后来的覆盖前面的。
      for (const row of got.rows) seen.set(String(row.symbol), row)
      if (got.count < PAGE) break
      if (page === MAX_PAGES)
        throw new UpstreamError(
          `新浪板块 ${board} 的成分超过 ${MAX_PAGES * PAGE} 只，没取全，不给残缺的表`,
          'format_changed',
        )
    }
    if (seen.size === 0)
      throw new UpstreamError(`新浪没有板块 ${board} 的成分（板块代码不对，或这个板块今天没有票）`, 'format_changed')
    let limitUp: ReadonlyMap<string, number | null> | null = null
    try {
      limitUp = (await options.limitUp?.()) ?? null
    } catch {
      limitUp = null
    }
    const ranked = [...seen.values()]
      .sort(
        (a, b) => ((b.changePercent as number | null) ?? -Infinity) - ((a.changePercent as number | null) ?? -Infinity),
      )
      .map((row, index): DatasetRow => {
        const symbol = String(row.symbol)
        return {
          ...row,
          rank: index + 1,
          limitUp: limitUp ? limitUp.has(symbol) : null,
          streak: limitUp?.get(symbol) ?? null,
        }
      })
    const leader = pickBoardLeader(
      ranked.map((row) => ({
        symbol: String(row.symbol),
        limitUp: row.limitUp as boolean | null,
        streak: row.streak as number | null,
        changePercent: row.changePercent as number | null,
        amount: row.amount as number | null,
      })),
    )
    const rows = ranked.map((row) => ({ ...row, leader: row.symbol === leader }))
    const asOf = Math.min(now(), closeOf(tradeDate(undefined, now())))
    return {
      dataset: CN_BOARD_MEMBERS.id,
      asOf,
      availableAt: asOf,
      source: { provider: 'sina', fallback: false },
      rows,
    }
  }

  const empty = (dataset: string): DatasetTable => {
    const at = now()
    return { dataset, asOf: at, availableAt: at, source: { provider: 'sina', fallback: false }, rows: [] }
  }

  return {
    async members(input: string): Promise<DatasetTable> {
      if (input === '') return empty(CN_BOARD_MEMBERS.id)
      // 代码直通，不经 resolve（同上）：成分查询不依赖板块清单。
      const { to } = CODE.test(input) ? { to: input } : await resolve(input)
      // 东方财富的板块新浪没有对应：空表（同组的 cn.boardMatch 写明原因），不拿别的板块顶。
      if (to === null) return empty(CN_BOARD_MEMBERS.id)
      return cache(`${CN_BOARD_MEMBERS.id}:${to}`, ttl(), () => load(to))
    },
    async match(input: string): Promise<DatasetTable> {
      if (input === '') return empty(CN_BOARD_MATCH.id)
      const { row } = await resolve(input)
      return { ...empty(CN_BOARD_MATCH.id), rows: [row] }
    },
  }
}
