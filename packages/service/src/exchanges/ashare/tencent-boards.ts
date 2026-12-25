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
// 编号是腾讯自己的（pt01801125、pt02GN2071），跟换源前东方财富的 BK 编号没有对应关系。

import { isLabelBoard } from '@katanaview/market/cn-label-boards'
import { CN_BOARDS, type CnBoardType } from '@katanaview/market/wire/cn/boards'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { createProvider, decodeJson, UpstreamError, type ProviderOptions } from '../http.ts'
import type { AshareEndpoints } from './endpoints.ts'
import { prefixedStockRef } from './symbols.ts'
import { createTableCache } from './table-cache.ts'

export const TENCENT_BOARDS_URL = 'https://proxy.finance.qq.com/cgi/cgi-bin/rank/pt/getRank'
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

export function createTencentBoards({
  endpoints,
  now = Date.now,
  ...common
}: {
  endpoints: Pick<AshareEndpoints, 'tencentBoards' | 'tencentQuote'>
  now?: () => number
} & Pick<ProviderOptions, 'fetch' | 'zone' | 'sleep'>) {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 请求口的名字拼进 Error / 失败原因，不进界面的翻译
  const provider = createProvider({ ...common, now, name: '腾讯板块排行', gapMs: GAP_MS, headers: HEADERS })
  const cache = createTableCache(now)

  const page = (type: CnBoardType, offset: number) => {
    const query = new URLSearchParams({
      board_type: KINDS[type],
      sort_type: 'price',
      direct: 'down',
      offset: String(offset),
      count: String(PAGE),
    })
    return provider.request(`${endpoints.tencentBoards}?${query.toString()}`, (body) => parseRankPage(decodeJson(body)))
  }

  /**
   * 翻完一遍，并进 found（按编号，后取的覆盖先取的）。排行是按涨幅现排的，盘中翻页时有板块换到别的页，会重一个、漏一个；
   * 有一页该满却没满是上游少给了，两种都靠再翻一遍补。
   */
  async function sweep(type: CnBoardType, found: Map<string, Item>) {
    let total = Infinity
    let short = false
    for (let offset = 0; offset < total; offset += PAGE) {
      const result = await page(type, offset)
      total = result.total
      if (result.items.length < Math.min(PAGE, total - offset)) short = true
      for (const item of result.items) found.set(item.code, item)
    }
    return { total, short }
  }

  async function fetchBoards(type: CnBoardType): Promise<DatasetTable> {
    const found = new Map<string, Item>()
    let { total, short } = await sweep(type, found)
    if (found.size < total) ({ total, short } = await sweep(type, found))
    if (found.size === 0) throw new UpstreamError('腾讯板块排行是空的，接口可能变了', 'format_changed')
    if (found.size < total && short)
      throw new UpstreamError(`腾讯板块排行缺了一页：上游说有 ${total} 个，两遍只给了 ${found.size} 个`)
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

  return {
    /** 一种板块此刻的全部行情。 */
    boards: (type: CnBoardType): Promise<DatasetTable> => cache(type, TTL, () => fetchBoards(type)),
  }
}
