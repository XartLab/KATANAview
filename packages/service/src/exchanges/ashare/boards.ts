// SPDX-License-Identifier: AGPL-3.0-only AND ISC
//
// 照搬部分（板块列表的接口参数、字段列表与行的字段对应、翻页）出自 stock-sdk，原许可证如下：
//   ISC License
//   Copyright (c) 2025 chengzuopeng
//   Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby
//   granted, provided that the above copyright notice and this permission notice appear in all copies.
//   THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL
//   IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
//   INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
//   ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE
//   OF THIS SOFTWARE.
//
// 东方财富的板块行情与涨跌分布（#629），换成 market wire/cn/boards.ts 的标准数据集。
// - cn.boards：clist 接口，参数、字段列表、行的字段对应与翻页照搬 stock-sdk（chengzuopeng/stock-sdk 2.4.6，
//   src/providers/eastmoney/boardCommon.ts 的 fetchBoardList、utils.ts 的 fetchPaginatedData，ISC License，
//   Copyright (c) 2025 chengzuopeng，2026-10-26 读）：概念 fs=m:90 t:3 f:!50、行业 m:90 t:2 f:!50，一页 100 条。
//   不装它：它把 rc≠0、data 为 null 都当成空列表（fetchPaginatedData 第 219 行），翻页是并发的；这里 rc≠0、形状不对都是失败，
//   板块列表为空也当失败（全市场不会一个板块都没有），翻页走东方财富那一个串行请求口（http.ts）。
// - cn.breadth：push2ex 的 getTopicZDFenBu（涨跌分布）加 ulist.np（沪深京三个综指的上涨 / 下跌 / 平盘家数与成交额），
//   照 #447 调研笔记第 3 节。分布的 data.qdate 2026-10-26 实测有（20261026）；对不上要取的那天当作「还没有数据」，不拿别的日子冒充。
//   clist、ulist.np 在云端访问不到（2026-10-26 回 502），形状照 stock-sdk 与调研笔记，待核对。

import {
  CN_BOARDS,
  CN_BREADTH,
  CN_BREADTH_BINS,
  type CnBoardType,
  type CnBreadthBin,
} from '@katanaview/market/wire/cn/boards'
import { describeDataset } from '@katanaview/market/wire/dataset'
import type { DatasetRow, DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { EASTMONEY_TOPIC_URL, EM_PUSH_TOKEN, closeOf, PoolUnavailableError, tradeDate } from './pools.ts'
import { createTableCache } from './table-cache.ts'

/** cn.breadth 声明的刷新间隔；也是同一张涨跌分布在服务里共用多久（理由同 pools.ts 的 createPools）。 */
const BREADTH_REFRESH_SECONDS = 60

/** 板块列表（stock-sdk core/constants.ts 的 EM_CLIST_URL；它的板块列表用 17.push2 / 79.push2，同一个接口）。 */
export const EASTMONEY_CLIST_URL = 'https://push2.eastmoney.com/api/qt/clist/get'
/** 三个综指的涨跌家数（#447 调研笔记第 2 节）。 */
export const EASTMONEY_ULIST_URL = 'https://push2delay.eastmoney.com/api/qt/ulist.np/get'

/** 东方财富网页里写死的公开令牌（stock-sdk boardCommon.ts 的 ut），不是账户凭据。 */
const CLIST_TOKEN = 'bd1d9ddb04089700cf9c27f6f7426281'
const PAGE_SIZE = 100
const HEADERS = { Referer: 'https://quote.eastmoney.com/' }

/** 板块类型 → 过滤器与字段列表（照 stock-sdk 的 conceptBoard.ts / industryBoard.ts 与 fetchBoardList）。 */
const BOARD_TYPES: Record<CnBoardType, { fs: string; fid: string; fields: string }> = {
  concept: {
    fs: 'm:90 t:3 f:!50',
    fid: 'f12',
    fields: 'f2,f3,f4,f8,f12,f14,f15,f16,f17,f18,f20,f21,f24,f25,f22,f33,f11,f62,f128,f124,f107,f104,f105,f136',
  },
  industry: {
    fs: 'm:90 t:2 f:!50',
    fid: 'f3',
    fields:
      'f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f12,f13,f14,f15,f16,f17,f18,f20,f21,f23,f24,f25,f26,f22,f33,f11,f62,f128,f136,f115,f152,f124,f107,f104,f105,f140,f141,f207,f208,f209,f222',
  },
}

/** 三个综指：沪市综指、深证综指、北证口径（#447 调研笔记第 2 节）。 */
const BREADTH_SECIDS = '1.000001,0.399106,0.899050'

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '' || value === '-') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')

/** 东方财富 push2 一页的通用外壳（what 是上游路径，原因文字里用它指明是哪个接口，同 pools.ts）：rc 不是 0 是失败；data 为 null 是这一页没有（翻过了头）。 */
function pushData(what: string, payload: unknown): Record<string, unknown> | null {
  const body = payload as { rc?: unknown; data?: unknown } | null
  if (!body || typeof body !== 'object')
    throw new UpstreamError(`东方财富 ${what} 的格式不对，接口可能变了`, 'format_changed')
  if (body.rc !== 0) throw new UpstreamError(`东方财富 ${what} 回了错误码 ${text(body.rc)}`)
  if (body.data === null || body.data === undefined) return null
  if (typeof body.data !== 'object')
    throw new UpstreamError(`东方财富 ${what} 的格式不对，接口可能变了`, 'format_changed')
  return body.data as Record<string, unknown>
}

/** 板块列表的一页 → 总数与这一页的原始行。 */
export function parseBoardsPage(payload: unknown): { total: number; items: Record<string, unknown>[] } {
  const data = pushData('clist', payload)
  if (!data) return { total: 0, items: [] }
  const diff = data.diff
  if (!Array.isArray(diff) || diff.some((item) => !item || typeof item !== 'object'))
    throw new UpstreamError('东方财富板块列表的格式不对，接口可能变了', 'format_changed')
  return { total: num(data.total) ?? 0, items: diff as Record<string, unknown>[] }
}

/** 一行原始记录 → 标准列（照 stock-sdk fetchBoardList 的对应；rank 排好序再给）。 */
function toBoardRow(item: Record<string, unknown>): DatasetRow {
  const code = text(item.f12)
  if (!code) throw new UpstreamError('东方财富板块列表有一行没有板块代码，接口可能变了', 'format_changed')
  return {
    rank: null,
    code,
    name: text(item.f14),
    price: num(item.f2),
    change: num(item.f4),
    changePercent: num(item.f3),
    marketCap: num(item.f20),
    turnoverRate: num(item.f8),
    rising: num(item.f104),
    falling: num(item.f105),
    leader: typeof item.f128 === 'string' && item.f128 !== '' && item.f128 !== '-' ? item.f128 : null,
    leaderChangePercent: num(item.f136),
    // 同名板块的代码由 index.ts 按板块归属换上（em-board-members.ts 的 withSectorKeys）。
    sectorKey: text(item.f14),
  }
}

/** 照 stock-sdk：按涨跌幅从高到低排（没有涨跌幅的当 0），rank 从 1 起。 */
export function rankBoards(items: readonly Record<string, unknown>[]): DatasetRow[] {
  const rows = items.map(toBoardRow)
  rows.sort((a, b) => ((b.changePercent as number | null) ?? 0) - ((a.changePercent as number | null) ?? 0))
  return rows.map((row, index) => ({ ...row, rank: index + 1 }))
}

/** 分布的键 k 落在哪一档：±11 涨跌停，±10 是超 9% 未封，其余 k 是涨（k−1）~k%（#447 调研笔记第 3 节）。 */
function binOf(k: number): CnBreadthBin {
  const side = k > 0 ? 'up' : 'down'
  const size = Math.abs(k)
  if (size === 0) return 'flat'
  if (size >= 11) return k > 0 ? 'limitUp' : 'limitDown'
  if (size >= 8) return `${side}Over7`
  if (size >= 6) return `${side}5To7`
  if (size >= 4) return `${side}3To5`
  return `${side}0To3`
}

export type FenbuResult = { kind: 'bins'; bins: Record<CnBreadthBin, number> } | { kind: 'otherDay'; qdate: string }

/** 涨跌分布的响应 → 十一档的只数，或者「上游回的是别的日子」。 */
export function parseFenbu(date: string, payload: unknown): FenbuResult {
  const malformed = () => new UpstreamError('东方财富 /getTopicZDFenBu 的格式不对，接口可能变了', 'format_changed')
  const body = payload as { rc?: unknown; data?: { qdate?: unknown; fenbu?: unknown } | null } | null
  if (!body || typeof body !== 'object') throw malformed()
  if (body.rc !== 0) throw new UpstreamError(`东方财富 /getTopicZDFenBu 回了错误码 ${text(body.rc)}`)
  if (!body.data || typeof body.data !== 'object') throw malformed()
  const qdate = text(body.data.qdate)
  if (qdate !== date.replaceAll('-', '')) return { kind: 'otherDay', qdate }
  if (!Array.isArray(body.data.fenbu)) throw malformed()
  const bins = Object.fromEntries(CN_BREADTH_BINS.map((bin) => [bin, 0])) as Record<CnBreadthBin, number>
  for (const entry of body.data.fenbu) {
    if (!entry || typeof entry !== 'object') throw malformed()
    for (const [key, value] of Object.entries(entry as Record<string, unknown>)) {
      const k = Number(key)
      const count = num(value)
      if (!Number.isInteger(k) || Math.abs(k) > 11 || count === null) throw malformed()
      bins[binOf(k)] += count
    }
  }
  return { kind: 'bins', bins }
}

/** 三个综指的上涨 / 平盘 / 下跌家数与成交额，合起来；三个缺一个就是失败（家数少一个交易所会误导）。 */
export function parseUlist(payload: unknown): { rising: number; unchanged: number; falling: number; amount: number } {
  const data = pushData('ulist.np', payload)
  const diff = data?.diff
  if (!Array.isArray(diff) || diff.length !== 3)
    throw new UpstreamError('东方财富涨跌家数的格式不对，接口可能变了', 'format_changed')
  const total = { rising: 0, unchanged: 0, falling: 0, amount: 0 }
  for (const item of diff as Record<string, unknown>[]) {
    const values = [num(item?.f104), num(item?.f106), num(item?.f105), num(item?.f6)]
    if (values.some((value) => value === null))
      throw new UpstreamError('东方财富涨跌家数有一个综指缺数，接口可能变了', 'format_changed')
    total.rising += values[0]!
    total.unchanged += values[1]!
    total.falling += values[2]!
    total.amount += values[3]!
  }
  return total
}

export const boardsSpecs = (): DatasetSpec[] => [
  describeDataset(CN_BOARDS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'eastmoney',
      official: false,
      note: 'Eastmoney concept / industry boards (public web data, not an official API)',
    },
  }),
  describeDataset(CN_BREADTH, {
    refresh: { kind: 'interval', seconds: BREADTH_REFRESH_SECONDS },
    origin: {
      provider: 'eastmoney',
      official: false,
      note: 'Eastmoney advance / decline distribution (public web data, not an official API); today only',
    },
  }),
]

export type BoardsOptions = {
  topicUrl?: string
  clistUrl?: string
  ulistUrl?: string
  now?: () => number
}

/**
 * 三个请求口（index.ts）：topic 是 push2ex（涨跌分布），quote 是 push2 一族（clist），counts 是 push2delay（ulist.np）。几族从同一台机器上表现不同
 * （2026-11-12 境外出口实测：push2ex 约 0.4 秒都回，push2 一族连接超时、502、断开；2026-11-14 云端实测 clist 两个域名都 502，push2delay 的 ulist.np 回得好好的），
 * 分开排队与熔断，一族坏了不拖累另一族。
 */
export type BoardsProviders = { topic: Provider; quote: Provider; counts: Provider }

export function createBoards(providers: BoardsProviders, options: BoardsOptions = {}) {
  const now = options.now ?? Date.now
  const topicUrl = options.topicUrl ?? EASTMONEY_TOPIC_URL
  const clistUrl = options.clistUrl ?? EASTMONEY_CLIST_URL
  const ulistUrl = options.ulistUrl ?? EASTMONEY_ULIST_URL
  const get = <T>(provider: Provider, url: string, parse: (payload: unknown) => T, signal?: AbortSignal) =>
    provider.request(url, (body) => parse(decodeJson(body)), { signal, headers: HEADERS })
  // 涨跌分布在一个刷新间隔里共用一次（#1801）：2026-11-12 真上游下开「综合看盘」，市场广度与情绪格同时取了 7 次，每次都占 push2ex 一个请求。
  // 不传调用方的取消，理由同 pools.ts。
  const shared = createTableCache(now)

  async function fetchBreadth(date: string): Promise<DatasetTable> {
    const query = new URLSearchParams({ ut: EM_PUSH_TOKEN, dpt: 'wz.ztzt' })
    const fenbu = await get(providers.topic, `${topicUrl}/getTopicZDFenBu?${query.toString()}`, (payload) =>
      parseFenbu(date, payload),
    )
    if (fenbu.kind === 'otherDay')
      throw new PoolUnavailableError('not_ready', `东方财富的涨跌分布还是 ${fenbu.qdate} 的，${date} 的还没有`)
    const counts = await get(
      providers.counts,
      `${ulistUrl}?${new URLSearchParams({ fltt: '2', secids: BREADTH_SECIDS, fields: 'f12,f104,f105,f106,f6' }).toString()}`,
      parseUlist,
    )
    // 同涨停四池：收盘后描述的是那天 15:00，盘中是此刻。
    const asOf = Math.min(now(), closeOf(date))
    return {
      dataset: CN_BREADTH.id,
      asOf,
      availableAt: asOf,
      source: { provider: 'eastmoney', fallback: false },
      rows: [{ date, ...fenbu.bins, ...counts }],
    }
  }

  return {
    /** 一种板块的全部行情。翻页照 stock-sdk：先取第一页知道总数，空页就停。 */
    async boards(type: CnBoardType, signal?: AbortSignal): Promise<DatasetTable> {
      const config = BOARD_TYPES[type]
      const items: Record<string, unknown>[] = []
      let total = Infinity
      for (let page = 1; items.length < total; page++) {
        const query = new URLSearchParams({
          po: '1',
          np: '1',
          ut: CLIST_TOKEN,
          fltt: '2',
          invt: '2',
          fid: config.fid,
          fs: config.fs,
          pn: String(page),
          pz: String(PAGE_SIZE),
          fields: config.fields,
        })
        const result = await get(providers.quote, `${clistUrl}?${query.toString()}`, parseBoardsPage, signal)
        if (result.items.length === 0) break
        total = result.total
        items.push(...result.items)
      }
      if (items.length === 0) throw new UpstreamError('东方财富板块列表是空的，接口可能变了', 'format_changed')
      // f124 是上游这一行的更新时刻（Unix 秒，待核对）；取最新的一行当这张表描述的时刻，没有就用取到的时刻。
      const updated = Math.max(...items.map((item) => (num(item.f124) ?? 0) * 1000))
      const asOf = updated > 0 ? Math.min(updated, now()) : now()
      return {
        dataset: CN_BOARDS.id,
        asOf,
        availableAt: asOf,
        source: { provider: 'eastmoney', fallback: false },
        rows: rankBoards(items),
      }
    },

    /**
     * 最近一个交易日的涨跌分布：盘中是此刻，收盘后、周末、09:25 前是上一个交易日收盘时的（2026-11-14 周六实测：getTopicZDFenBu 回 qdate 20261113，
     * 家数也是 11-13 收盘的），跟涨停四池不写日期时同一个口径。别的日子上游没有：没到、非交易日照 tradeDate 的原因，过去的交易日回 source_unsupported。
     */
    async breadth(requested: string | undefined): Promise<DatasetTable> {
      const date = tradeDate(undefined, now())
      if (requested !== undefined && requested !== date) {
        tradeDate(requested, now())
        throw new PoolUnavailableError(
          'source_unsupported',
          `东方财富的涨跌分布只有最近一个交易日的，没有 ${requested} 的`,
        )
      }
      return shared(`breadth/${date}`, BREADTH_REFRESH_SECONDS * 1000, () => fetchBreadth(date))
    },
  }
}
