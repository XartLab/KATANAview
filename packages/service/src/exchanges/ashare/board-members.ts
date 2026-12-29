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

import { CN_BOARD_MEMBERS } from '@katanaview/market/wire/cn/history'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { UpstreamError, type Provider } from '../http.ts'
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

export const boardMembersSpec = (): DatasetSpec =>
  describeDataset(CN_BOARD_MEMBERS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'sina',
      official: false,
      note: 'Sina Finance sector constituents (public web data, not an official API); sector codes are Sina’s own',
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
export function parseMembers(body: string): { rows: DatasetRow[]; count: number; codes: string[] } {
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
      },
    ]
  })
  // 上游这一页给的每一条的代码（不收的也在内），翻页时认有没有哪条在前面的页里出现过。
  const codes = parsed.map((item) => String((item as Record<string, unknown>).symbol))
  return { rows, count: parsed.length, codes }
}

export type BoardMembersOptions = {
  url?: string
  now?: () => number
  /** 新浪全部板块的代码与名字（行业加概念，cn.fundFlow 的两张表）：把联动组里的板块名换成代码用。 */
  boards?: () => Promise<readonly { code: string; name: string; type: string }[]>
  /** 今天涨停池里的品种（ref）；取不到抛错或给 null，这一列就是 null。 */
  limitUpSymbols?: () => Promise<ReadonlySet<string> | null>
}

export function createBoardMembers(provider: Provider, options: BoardMembersOptions = {}) {
  const now = options.now ?? Date.now
  const url = options.url ?? SINA_MEMBERS_URL
  const cache = createTableCache(now)
  const ttl = () => (marketHours(now()) ? LIVE_TTL : IDLE_TTL)

  // 新浪的代码里有大写（5G 概念是 gn_5Ggn）。
  const CODE = /^[a-z]{2,4}_[A-Za-z0-9_]{2,40}$/

  /**
   * 板块代码照用；别的当板块名，到新浪的板块清单里找（行业与概念各一张，同名的要用户给代码）。
   * 名字对不上、同名两个是请求的问题（invalid_request），不是上游格式变了（format_changed）：上游照常，换个板块名就好（#2181 独立审）。
   */
  async function resolve(input: string): Promise<string> {
    if (CODE.test(input)) return input
    const list = (await options.boards?.()) ?? []
    const hits = list.filter((item) => item.name === input)
    if (hits.length === 1) return hits[0].code
    if (hits.length > 1)
      throw new WireError(
        'invalid_request',
        `新浪的${hits.map((item) => item.type).join('与')}里都有叫「${input}」的板块（${hits.map((item) => item.code).join('、')}），请用代码`,
      )
    throw new WireError(
      'invalid_request',
      `新浪的板块里没有叫「${input}」的（东方财富与新浪的板块名对不上，这里只认新浪的；板块名或代码请从新浪板块表里选）`,
    )
  }

  async function load(board: string, day: string): Promise<DatasetTable> {
    const seen = new Map<string, DatasetRow>()
    const listed = new Set<string>()
    // 名单没变时，翻页期间有一只从后页升到前页（这里就漏了它），必有另一只从前页掉到后页（这里见它两次）：
    // 出现两次就是没取齐。上游这个接口不给总数。
    let repeated = false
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
      for (const code of got.codes) {
        if (listed.has(code)) repeated = true
        listed.add(code)
      }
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
    let limitUp: ReadonlySet<string> | null = null
    try {
      limitUp = (await options.limitUpSymbols?.()) ?? null
    } catch {
      limitUp = null
    }
    const rows = [...seen.values()]
      .sort(
        (a, b) => ((b.changePercent as number | null) ?? -Infinity) - ((a.changePercent as number | null) ?? -Infinity),
      )
      .map((row, index) => ({ ...row, rank: index + 1, limitUp: limitUp ? limitUp.has(String(row.symbol)) : null }))
    // 按开始取的那个交易日记：09:25 之前发出、之后才回来的，不当成新一天的名单。
    const asOf = Math.min(now(), closeOf(day))
    return {
      dataset: CN_BOARD_MEMBERS.id,
      asOf,
      availableAt: asOf,
      source: {
        provider: 'sina',
        fallback: false,
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 数据来源的缺口说明，和别的表一样原样给界面
        ...(repeated && { incomplete: '翻页时名单在动，可能漏了几只' }),
      },
      rows,
    }
  }

  return {
    /** fresh：不用缓存里那份，重新问一次上游（正在取的照样共用）。 */
    async members(input: string, { fresh = false }: { fresh?: boolean } = {}): Promise<DatasetTable> {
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
      const board = await resolve(input)
      // 缓存按交易日分开：换了日子不拿上一天的名单。
      const day = tradeDate(undefined, now())
      return cache(`${CN_BOARD_MEMBERS.id}:${board}:${day}`, fresh ? 0 : ttl(), () => load(board, day))
    },
  }
}
