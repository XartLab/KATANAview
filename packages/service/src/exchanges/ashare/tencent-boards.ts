// SPDX-License-Identifier: AGPL-3.0-only
// 腾讯的板块行情 cn.boards（标准定义在 market wire/cn/boards.ts），网页行情中心取数的接口，2026-12-26 从本机实测、照事实自己写：
// proxy.finance.qq.com/cgi/cgi-bin/rank/pt/getRank?board_type={gn|hy2}&sort_type=price&direct=down&offset={n}&count=200
// - 返回 {code: 0, data: {rank_list, offset, total}}，数都是文字。一次最多 200 条：概念 811 个要翻 5 页。
// - 单位逐个核对过（拿食品饮料、银行两个板块的全部成分相加）：zsz 总市值是亿元；hsl 换手是 %；zdf 涨跌幅是 %，跟板块日线收盘对昨收一致；
//   zgb 是「上涨家数/成分总数」（食品饮料 27/122：成分里 27 涨 3 平 92 跌），所以没有下跌家数，有成分数。
// - 行业用申万二级（hy2，124 个），不用一级（hy，31 个）：东方财富涨停池的「所属行业」就是二级的名字（2026-12-25 池子里 18 个名字，
//   16 个跟二级逐字相同，另 2 个是截到四个字的二级名，没有一个跟一级同名），点行业筛连板梯队要靠它对上。
// - 概念里不是题材的（昨日涨停、融资融券这类，market 的 cn-label-boards.ts）不收，2026-12-26 是 811 个里 64 个；说明里写了。
// - 排行自己不带时刻：拿第一个板块去问腾讯行情（qt.gtimg.cn），第 30 个字段是 YYYYMMDDHHMMSS，当这张表描述的时刻。
// 板块里有哪些票 cn.themeMembers（标准定义在 wire/cn/cycle.ts），同一个域名，2026-12-26 从本机实测：
// proxy.finance.qq.com/cgi/cgi-bin/rank/hs/getBoardRankList?_appver=11.17.0&board_code={编号}&sort_type=price&direct=down&offset={n}&count=200
// - 一次最多 200 条，多要直接回错误码 1619377101。不认识的编号回空表、total 0。
// - _appver 要带（值照网页行情中心发的）：不带就没有科创板的票，人形机器人 382 只，带上 469 只，跟排行的 zgb 对得上；概念抽 58 个、行业抽 42 个全部相等。
// - turnover 成交额是万元（茅台 316658，跟腾讯行情的成交额字段相同），zdf 是 %。
// - 只有现在的成分，没有往日的：看往日时成分照给，那天的涨跌与成交额写空，不拿今天的顶。
// 编号是腾讯自己的（pt01801125、pt02GN2071），跟换源前东方财富的 BK 编号没有对应关系。

import { isLabelBoard } from '@katanaview/market/cn-label-boards'
import { sameTheme } from '@katanaview/market/cn-themes'
import { CN_BOARDS, type CnBoardType } from '@katanaview/market/wire/cn/boards'
import { CN_THEME_MEMBERS } from '@katanaview/market/wire/cn/cycle'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { createProvider, decodeJson, UpstreamError, type ProviderOptions } from '../http.ts'
import type { AshareEndpoints } from './endpoints.ts'
import { beijingDate } from './periods.ts'
import { closeOf, tradeDate } from './pools.ts'
import { prefixedStockRef } from './symbols.ts'
import { createTableCache } from './table-cache.ts'

export const TENCENT_BOARDS_URL = 'https://proxy.finance.qq.com/cgi/cgi-bin/rank/pt/getRank'
export const TENCENT_BOARD_MEMBERS_URL = 'https://proxy.finance.qq.com/cgi/cgi-bin/rank/hs/getBoardRankList'
/** 网页行情中心发的版本号（见文件头：不带就缺科创板）。 */
const APP_VERSION = '11.17.0'
const HEADERS = { Referer: 'https://stockapp.finance.qq.com/' }
const KINDS: Record<CnBoardType, string> = { concept: 'gn', industry: 'hy2' }
/** 上游一页最多给这么多。 */
const PAGE = 200
const REFRESH_SECONDS = 60
/** 几格（榜、云图、情绪分、异动监视）共用一次。比刷新间隔短一点，免得格子按 60 秒来取时总拿到上一轮的。 */
const TTL = 50_000
/** 最小间隔同别的腾讯请求口（index.ts 的 TENCENT_GAP_MS）；2026-12-26 按这个间隔连着取 811 次板块日线没有被限。 */
const GAP_MS = 150
const BEIJING = 8 * 3_600_000

const changed = () => new UpstreamError('腾讯板块排行的格式不对，接口可能变了', 'format_changed')

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '' || value === '-' || value === '--') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

type Item = Record<string, unknown> & { code: string }

/** 排行的一页 → 总数与原始行。 */
export function parseRankPage(payload: unknown): { total: number; items: Item[] } {
  const body = payload as { code?: unknown; msg?: unknown; data?: { rank_list?: unknown; total?: unknown } } | null
  if (!body || typeof body !== 'object') throw changed()
  if (body.code !== 0)
    throw new UpstreamError(`腾讯板块排行回了错误码 ${JSON.stringify(body.code)}：${JSON.stringify(body.msg ?? '')}`)
  const list = body.data?.rank_list
  const total = num(body.data?.total)
  if (!Array.isArray(list) || total === null) throw changed()
  for (const item of list as unknown[])
    if (!item || typeof item !== 'object' || !text((item as Item).code) || !text((item as Item).name)) throw changed()
  return { total, items: list as Item[] }
}

/** 原始行 → 标准列，按涨跌幅从高到低排（没有涨跌幅的在最后），rank 从 1 起。 */
export function boardRows(items: readonly Item[]): DatasetRow[] {
  const rows = items.map((item): DatasetRow => {
    const cap = num(item.zsz)
    const counts = /^(\d+)\/(\d+)$/.exec(text(item.zgb))
    const leader = item.lzg as Record<string, unknown> | null | undefined
    return {
      rank: null,
      code: item.code,
      name: text(item.name),
      price: num(item.zxj),
      change: num(item.zd),
      changePercent: num(item.zdf),
      // 亿元，两位小数：乘完取整，去掉浮点尾巴。
      marketCap: cap === null ? null : Math.round(cap * 1e8),
      turnoverRate: num(item.hsl),
      rising: counts ? Number(counts[1]) : null,
      members: counts ? Number(counts[2]) : null,
      leader: text(leader?.name) || null,
      leaderSymbol: prefixedStockRef(text(leader?.code)),
      leaderChangePercent: num(leader?.zdf),
    }
  })
  rows.sort(
    (a, b) => ((b.changePercent as number | null) ?? -Infinity) - ((a.changePercent as number | null) ?? -Infinity),
  )
  return rows.map((row, index) => ({ ...row, rank: index + 1 }))
}

/** 成分的原始行 → 标准列，按涨跌幅从高到低。live 为假（看的是往日）时涨跌与成交额是今天的，写空；streaks 是那天的连板数，没取到是 null。 */
export function memberRows(
  items: readonly Item[],
  live: boolean,
  streaks: ReadonlyMap<string, number> | null,
): DatasetRow[] {
  const rows = items.flatMap((item): DatasetRow[] => {
    const symbol = prefixedStockRef(item.code)
    // 板块里混着 B 股、基金（不是股票）的不收。
    if (!symbol) return []
    const change = num(item.zdf)
    const amount = num(item.turnover)
    return [
      {
        symbol,
        name: text(item.name),
        change: live && change !== null ? change / 100 : null,
        boards: streaks === null ? null : (streaks.get(symbol) ?? 0),
        amount: live && amount !== null ? Math.round(amount * 10_000) : null,
      },
    ]
  })
  return rows.sort((a, b) => ((b.change as number | null) ?? -Infinity) - ((a.change as number | null) ?? -Infinity))
}

/** 腾讯行情一行（v_pt01801120="…"）里的时刻 → 毫秒。 */
export function parseQuoteTime(body: string): number {
  const stamp = /="([^"]*)"/.exec(body)?.[1].split('~')[30] ?? ''
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(stamp)
  if (!match) throw new UpstreamError('腾讯板块行情里没有时刻，接口可能变了', 'format_changed')
  const [, year, month, day, hour, minute, second] = match.map(Number)
  return Date.UTC(year, month - 1, day, hour, minute, second) - BEIJING
}

export const tencentBoardsSpec = (): DatasetSpec =>
  describeDataset(CN_BOARDS, {
    refresh: { kind: 'interval', seconds: REFRESH_SECONDS },
    origin: {
      provider: 'tencent',
      official: false,
      note: 'Tencent concept boards (non-theme groups such as "limit up yesterday" or index constituents are left out) and Shenwan level-2 industries (public web data, not an official API)',
    },
  })

export const themeMembersSpec = (): DatasetSpec =>
  describeDataset(CN_THEME_MEMBERS, {
    refresh: { kind: 'interval', seconds: REFRESH_SECONDS },
    origin: {
      provider: 'tencent',
      official: false,
      note: 'Constituents of a Tencent concept board or Shenwan level-2 industry, by its name or code in cn.boards. Only the current constituents exist: for a past date the list is still the current one and that day’s change and turnover are blank (public web data, not an official API)',
    },
  })

export function createTencentBoards({
  endpoints,
  streaks,
  isMainlineIndustry,
  now = Date.now,
  ...common
}: {
  endpoints: Pick<AshareEndpoints, 'tencentBoards' | 'tencentBoardMembers' | 'tencentQuote'>
  /** 那天涨停的票各是几连板（涨停池）；没给或取不到，成分表的连板那一列是空的。 */
  streaks?: (date: string) => Promise<ReadonlyMap<string, number>>
  isMainlineIndustry?: (name: string) => Promise<boolean>
  now?: () => number
} & Pick<ProviderOptions, 'fetch' | 'zone' | 'sleep'>) {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 请求口的名字拼进 Error / 失败原因，不进界面的翻译
  const provider = createProvider({ ...common, now, name: '腾讯板块排行', gapMs: GAP_MS, headers: HEADERS })
  const cache = createTableCache(now)
  const memberCache = createTableCache<{ found: Map<string, Item>; total: number }>(now)

  const page = (url: string, which: Record<string, string>, offset: number) => {
    const query = new URLSearchParams({
      ...which,
      sort_type: 'price',
      direct: 'down',
      offset: String(offset),
      count: String(PAGE),
    })
    return provider.request(`${url}?${query.toString()}`, (body) => parseRankPage(decodeJson(body)))
  }

  /**
   * 翻完一遍，并进 found（按编号，后取的覆盖先取的）。排行是按涨幅现排的，盘中翻页时有板块换到别的页，会重一个、漏一个；
   * 有一页该满却没满是上游少给了，两种都靠再翻一遍补。
   */
  async function sweep(url: string, which: Record<string, string>, found: Map<string, Item>) {
    let total = Infinity
    let short = false
    for (let offset = 0; offset < total; offset += PAGE) {
      const result = await page(url, which, offset)
      total = result.total
      if (result.items.length < Math.min(PAGE, total - offset)) short = true
      for (const item of result.items) found.set(item.code, item)
    }
    return { total, short }
  }

  /** 一张排行的全部行。有一页没给全就是失败，不拿前几页当全部；只是串页漏了几个的，由调用方写明。 */
  async function whole(what: string, url: string, which: Record<string, string>) {
    const found = new Map<string, Item>()
    let { total, short } = await sweep(url, which, found)
    if (found.size < total) ({ total, short } = await sweep(url, which, found))
    if (found.size === 0) throw new UpstreamError(`${what}是空的，接口可能变了`, 'format_changed')
    if (found.size < total && short)
      throw new UpstreamError(`${what}缺了一页：上游说有 ${total} 个，两遍只给了 ${found.size} 个`)
    return { found, total }
  }

  async function fetchBoards(type: CnBoardType): Promise<DatasetTable> {
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 拼进失败原因，不进界面的翻译
    const { found, total } = await whole('腾讯板块排行', endpoints.tencentBoards, { board_type: KINDS[type] })
    const [first] = found.keys()
    const asOf = await provider.request(`${endpoints.tencentQuote}${first}`, (body) =>
      // 只要里面的数字时刻，中文名字（GBK）解成什么都不影响。
      parseQuoteTime(new TextDecoder('latin1').decode(body)),
    )
    const items = [...found.values()].filter((item) => type === 'industry' || !isLabelBoard(text(item.name)))
    const at = now()
    return {
      dataset: CN_BOARDS.id,
      asOf: Math.min(asOf, at),
      availableAt: at,
      source: {
        provider: 'tencent',
        fallback: false,
        ...(found.size < total ? { incomplete: `${found.size} of ${total} boards` } : {}),
      },
      rows: boardRows(items),
    }
  }

  /** 一种板块此刻的全部行情。 */
  const boards = (type: CnBoardType): Promise<DatasetTable> => cache(type, TTL, () => fetchBoards(type))

  /** 板块名（末尾的「Ⅱ」不管，跟题材条同一条规则）或编号 → cn.boards 里的那一行。只认那张表里有的：不是题材的概念那里已经剔掉，这里同样没有。概念与行业没有同名的（2026-12-26 核对）。 */
  async function boardNamed(input: string): Promise<{ code: string; asOf: number }> {
    for (const type of ['concept', 'industry'] as const) {
      const table = await boards(type)
      const row = table.rows.find((item) => item.code === input || sameTheme(text(item.name), input))
      if (row) return { code: String(row.code), asOf: table.asOf }
      // 市场主线按「一级-二级」联动，腾讯行业榜只列二级。先匹配完整名称，避免误拆概念名。
      if (type === 'industry' && input.includes('-') && (await isMainlineIndustry?.(input))) {
        const level = input.slice(input.indexOf('-') + 1)
        const industry = table.rows.find((item) => sameTheme(text(item.name), level))
        if (industry) return { code: String(industry.code), asOf: table.asOf }
      }
    }
    throw new WireError(
      'invalid_request',
      `腾讯的板块里没有叫「${input}」的（板块名或编号请从 cn.boards 里选，那里不收昨日涨停这类不是题材的）`,
      // 名字不在它的表里是本来就没有，不是取坏了：格子只写一句，不标红（#3124）。
      { code: 'source_unsupported', text: `腾讯的板块里没有「${input}」` },
    )
  }

  /** 一个板块现在的全部成分。date 是看哪天：成分只有现在的，那天的涨跌只有最新一个交易日才有。没给板块是空表。 */
  async function members(board: string, date: string | undefined): Promise<DatasetTable> {
    const target = tradeDate(date, now())
    const at = now()
    const table = (rows: DatasetRow[], asOf: number, incomplete?: string): DatasetTable => ({
      dataset: CN_THEME_MEMBERS.id,
      asOf: Math.min(asOf, at),
      availableAt: at,
      source: { provider: 'tencent', fallback: false, ...(incomplete ? { incomplete } : {}) },
      rows,
    })
    if (!board) return table([], closeOf(target))
    const { code, asOf } = await boardNamed(board)
    const [{ found, total }, known] = await Promise.all([
      memberCache(code, TTL, () =>
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 拼进失败原因，不进界面的翻译
        whole(`腾讯「${board}」的成分`, endpoints.tencentBoardMembers, { _appver: APP_VERSION, board_code: code }),
      ),
      streaks?.(target).catch(() => null) ?? null,
    ])
    const live = beijingDate(asOf) === target
    const notes = [
      ...(found.size < total ? [`${found.size} of ${total} constituents`] : []),
      ...(live ? [] : [`current constituents, no prices for ${target}`]),
      ...(known === null ? ['no limit-up streaks'] : []),
    ]
    return table(memberRows([...found.values()], live, known), live ? asOf : closeOf(target), notes.join('; '))
  }

  return { boards, members, port: provider }
}
