// SPDX-License-Identifier: AGPL-3.0-only
// 板块成分 cn.boardMembers（标准定义在 market wire/cn/history.ts）认两家的板块（#2692）：东方财富的在 em-board-members.ts，新浪的在这里（#2167）；
// 给代码按代码定是哪家，给名字先东方财富后新浪，两家的成分不互相补。
// 新浪的一套自洽：板块清单与行情用 cn.fundFlow（新浪资金流向页，sina-flow.ts），成分与成分行情用这里（同一家）。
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

import { cnBoardLeader, type CnBoardMember, type CnLimitUpPool } from '@katanaview/market/cn-board-members'
import { CN_BOARD_MEMBERS } from '@katanaview/market/wire/cn/history'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { UpstreamError, type Provider } from '../http.ts'
import { EM_BOARD_CODE, type createEmBoardMembers } from './em-board-members.ts'
import { beforeOpen, marketHours } from './periods.ts'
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

export const boardMembersSpec = (): DatasetSpec =>
  describeDataset(CN_BOARD_MEMBERS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'eastmoney+tencent',
      official: false,
      note: 'Eastmoney sector constituents (daily snapshot) with Tencent quotes; Sina sector codes use Sina Finance constituents and quotes (public web data, not official APIs)',
    },
  })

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
        volumeRatio: null,
        limitUp: null,
        streak: null,
        // 上游没有停牌标记：成交量是 0 的先记着，load 里看这个板块今天有没有成交再定。
        suspended: num(record.volume) === 0,
      },
    ]
  })
  return { rows, count: parsed.length }
}

export type BoardMembersOptions = {
  url?: string
  now?: () => number
  /** 新浪全部板块的代码与名字（行业加概念，cn.fundFlow 的两张表）：把联动组里的板块名换成代码用。 */
  boards?: () => Promise<readonly { code: string; name: string; type: string }[]>
  /** 今天涨停池里的品种（ref）与连板数；取不到抛错或给 null，那两列就是 null。 */
  limitUp?: () => Promise<CnLimitUpPool | null>
  /** 东方财富的板块（em-board-members.ts）；不给就只认新浪的。 */
  eastmoney?: Pick<ReturnType<typeof createEmBoardMembers>, 'members' | 'gap'>
}

export function createBoardMembers(provider: Provider, options: BoardMembersOptions = {}) {
  const now = options.now ?? Date.now
  const url = options.url ?? SINA_MEMBERS_URL
  const cache = createTableCache(now)
  const ttl = () => (marketHours(now()) ? LIVE_TTL : IDLE_TTL)

  const CODE = /^[a-z]{2,4}_[a-z0-9_]{2,40}$/

  /**
   * 新浪的代码照用；别的当板块名，到新浪的板块清单里找（行业与概念各一张，同名的要用户给代码）。
   * 新浪也没有时：东方财富的归属还没取到就说还没取到（多半是它的板块），取到了就是两家都没有。
   * 名字对不上、同名两个是请求的问题（invalid_request），不是上游格式变了（format_changed）：上游照常，换个板块名就好（#2181 独立审）。
   */
  async function resolve(input: string): Promise<{ code: string; name: string | null }> {
    if (CODE.test(input)) return { code: input, name: null }
    const gap = (await options.eastmoney?.gap()) ?? null
    let list: readonly { code: string; name: string; type: string }[] = []
    try {
      list = EM_BOARD_CODE.test(input) ? [] : ((await options.boards?.()) ?? [])
    } catch (error) {
      throw gap ?? error
    }
    const hits = list.filter((item) => item.name === input)
    if (hits.length === 1) return hits[0]!
    if (hits.length > 1)
      throw new WireError(
        'invalid_request',
        `新浪的${hits.map((item) => item.type).join('与')}里都有叫「${input}」的板块（${hits.map((item) => item.code).join('、')}），请用代码`,
      )
    throw gap ?? new WireError('invalid_request', `东方财富与新浪都没有叫「${input}」的板块`)
  }

  async function load(board: string, boardName: string | null): Promise<DatasetTable> {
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
    let limitUp: CnLimitUpPool | null = null
    try {
      limitUp = (await options.limitUp?.()) ?? null
    } catch {
      limitUp = null
    }
    // 开没开盘看交易日历与钟点，不看这个板块里有没有成交：整个板块都停牌时也要标成停牌（#2974 审）。
    // 交易日 09:30 之前上游还没有今天的成交，谁的量都是 0，不当停牌；别的时候（盘中、收盘后、休市日给的上一个交易日收盘）量是 0 就是停牌。
    const traded = !beforeOpen(now())
    const rows = [...seen.values()]
      .sort(
        (a, b) => ((b.changePercent as number | null) ?? -Infinity) - ((a.changePercent as number | null) ?? -Infinity),
      )
      .map((row, index): DatasetRow => {
        const symbol = String(row.symbol)
        const sealed = limitUp ? limitUp.has(symbol) : null
        return {
          ...row,
          rank: index + 1,
          limitUp: sealed,
          streak: sealed ? (limitUp?.get(symbol) ?? null) : sealed === false ? 0 : null,
          suspended: traded && row.suspended === true,
          boardCode: board,
          boardName,
          boardKind: null,
          membershipDate: null,
        }
      })
    const leader = cnBoardLeader(rows as unknown as CnBoardMember[])?.member.symbol
    const asOf = Math.min(now(), closeOf(tradeDate(undefined, now())))
    return {
      dataset: CN_BOARD_MEMBERS.id,
      asOf,
      availableAt: asOf,
      source: { provider: 'sina', fallback: false },
      rows: rows.map((row) => ({ ...row, leader: row.symbol === leader })),
    }
  }

  return {
    async members(input: string): Promise<DatasetTable> {
      if (input === '') {
        const at = now()
        return {
          dataset: CN_BOARD_MEMBERS.id,
          asOf: at,
          availableAt: at,
          source: { provider: 'sina', fallback: false },
          rows: [],
        }
      }
      const eastmoney = CODE.test(input) ? null : await options.eastmoney?.members(input)
      if (eastmoney) return eastmoney
      const board = await resolve(input)
      return cache(`${CN_BOARD_MEMBERS.id}:${board.code}:${board.name ?? ''}`, ttl(), () =>
        load(board.code, board.name),
      )
    },
  }
}
