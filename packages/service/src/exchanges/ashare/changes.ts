// SPDX-License-Identifier: AGPL-3.0-only AND ISC
//
// 照搬部分（类型码、请求参数与翻页、行的字段对应）出自 stock-sdk，原许可证如下：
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
// 东方财富的全市场盘口异动（#630），换成 market wire/cn/changes.ts 的标准数据集 cn.changes。
// 类型码、请求参数、翻页（按 tc，单页 5000、最多 10 页）与行的字段对应照搬 stock-sdk（chengzuopeng/stock-sdk 2.4.6，
// src/providers/eastmoney/topicData.ts 的 STOCK_CHANGE_TYPE_TO_CODE、getStockChanges，ISC License，
// Copyright (c) 2025 chengzuopeng，2026-10-26 读）。不装它：它把 rc≠0 当空列表，翻到 10 页上限就静默截断。这里：
//   - rc 不是 0、行的形状不对、回了没请求的类型码：失败（参与熔断，原因传到前端）；rc 是 0、data 为 null 是没有异动（空表；
//     2026-10-26 实测请求不存在的类型码就是这样回的）；
//   - 翻到上限还没收全（收到的少于 tc）：照样回已收到的，在表的 source.incomplete 里写明不全。
// 相关信息 i 是逗号分隔的原文，各类的列不同。2026-10-26 收盘后逐类各取两条看过（全部 22 类），列只有这五种排法：
//   大笔买入 / 大笔卖出 / 有大买盘 / 有大卖盘：成交量（股）、价格、涨跌幅（比例）、成交额（元）——量 × 价 = 额，对得上；
//   封涨停 / 封跌停：价格、（不明的数）、价格、涨跌幅；打开涨停 / 打开跌停：价格、涨跌幅；其余十四类：（不明的数）、价格、涨跌幅。
// 这里只取出价格、涨跌幅（比例 × 100 换成 %），成交量类再取成交量与成交额；不明的数不猜，原文放在 detail 里。
// 上游只给 HHMMSS，没有日期：当作最近一个已开盘（09:15 起）的交易日的，这条规则待核对（周末、开盘前上游回的是哪天还没实测）。
// 上游的异动带 B 股（2026-11-12 实测 5000 条里有 4 条深市 B 股 200xxx，如 200488 ST晨鸣B）：数据集只收 A 股，B 股（深 200、沪 900）跳过；
// 别的认不出的代码照旧当格式变了。原先一条 B 股就让整张表失败（#1801：涨速、跌速、盘中异动三格因此一直空着）。
// 同一组类型在一个刷新间隔（30 秒）里共用一次（createChanges）。

import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_CHANGE_TYPES, CN_CHANGES, type CnChangeType } from '@katanaview/market/wire/cn/changes'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { beijingDate } from './periods.ts'
import {
  closeOf,
  EASTMONEY_TOPIC_URL,
  EM_PUSH_TOKEN,
  outsideDirectory,
  outsideNote,
  sealTime,
  stockRef,
} from './pools.ts'
import { createTableCache } from './table-cache.ts'

/** 单页上限与翻页上限（照 stock-sdk 的 STOCK_CHANGES_PAGE_SIZE、STOCK_CHANGES_MAX_PAGES）。 */
export const CHANGES_PAGE_SIZE = 5000
export const CHANGES_MAX_PAGES = 10
/** cn.changes 声明的刷新间隔；也是同一组类型的异动在服务里共用多久（理由同 pools.ts 的 createPools）。 */
const CHANGES_REFRESH_SECONDS = 30
/** B 股：深市 200xxx、沪市 900xxx。 */

const BEIJING = 8 * 3_600_000
/** 09:15 开始集合竞价之前，当天还没有异动。 */
const SESSION_OPEN = 9 * 60 + 15

/** 类型 → 上游的类型码（照 stock-sdk 的 STOCK_CHANGE_TYPE_TO_CODE）。 */
const CODES: Record<CnChangeType, number> = {
  rocket_launch: 8201,
  quick_rebound: 8202,
  large_buy: 8193,
  limit_up_seal: 4,
  limit_down_open: 32,
  big_buy_order: 64,
  auction_up: 8207,
  high_open_5d: 8209,
  gap_up: 8211,
  high_60d: 8213,
  surge_60d: 8215,
  accelerate_down: 8204,
  high_dive: 8203,
  large_sell: 8194,
  limit_down_seal: 8,
  limit_up_open: 16,
  big_sell_order: 128,
  auction_down: 8208,
  low_open_5d: 8210,
  gap_down: 8212,
  low_60d: 8214,
  drop_60d: 8216,
}

const TYPE_OF = new Map(CN_CHANGE_TYPES.map((type) => [CODES[type.id], type]))

/** 相关信息里价格、涨跌幅（比例）、成交量、成交额各在第几列（见文件头）；没有的是 null。 */
type Columns = { price: number; ratio: number; volume: number | null; amount: number | null }
const VOLUME_COLUMNS: Columns = { price: 1, ratio: 2, volume: 0, amount: 3 }
const SEAL_COLUMNS: Columns = { price: 0, ratio: 3, volume: null, amount: null }
const OPEN_COLUMNS: Columns = { price: 0, ratio: 1, volume: null, amount: null }
const MOVE_COLUMNS: Columns = { price: 1, ratio: 2, volume: null, amount: null }

function columnsOf(type: CnChangeType): Columns {
  if (type === 'limit_up_seal' || type === 'limit_down_seal') return SEAL_COLUMNS
  if (type === 'limit_up_open' || type === 'limit_down_open') return OPEN_COLUMNS
  return TYPE_OF.get(CODES[type])!.group === 'volume' ? VOLUME_COLUMNS : MOVE_COLUMNS
}

const num = (value: string | undefined): number | null => {
  if (value === undefined || value === '' || value === '-') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** 上游的异动是哪个交易日的：今天是交易日且到了 09:15 是今天，否则是上一个交易日（待核对，见文件头）。 */
export function sessionDate(at: number): string {
  const today = beijingDate(at)
  const local = new Date(at + BEIJING)
  if (isTradingDay(today, 'cn') && local.getUTCHours() * 60 + local.getUTCMinutes() >= SESSION_OPEN) return today
  return previousTradingDay(today, 'cn')
}

/**
 * 一页的响应 → 上游说的总数 tc、这一页的行、跳过的目录外代码（B 股等，pools.ts 的 outsideDirectory）。
 * rc 不是 0、形状不对、类型码没请求过都抛 UpstreamError。
 */
export function parseChangesPage(
  date: string,
  requested: ReadonlySet<CnChangeType>,
  payload: unknown,
): { total: number; rows: DatasetRow[]; skipped: string[] } {
  const malformed = (why: string) =>
    new UpstreamError(`东方财富 /getAllStockChanges 的格式不对（${why}），接口可能变了`, 'format_changed')
  const body = payload as { rc?: unknown; data?: { tc?: unknown; allstock?: unknown } | null } | null
  if (!body || typeof body !== 'object') throw malformed('body')
  if (body.rc !== 0) throw new UpstreamError(`东方财富 /getAllStockChanges 回了错误码 ${String(body.rc)}`)
  if (body.data === null || body.data === undefined) return { total: 0, rows: [], skipped: [] }
  const list = body.data.allstock
  if (!Array.isArray(list)) throw malformed('allstock')
  const skipped: string[] = []
  const rows = list.flatMap((raw: unknown): DatasetRow[] => {
    const item = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
    if (!item) throw malformed('row')
    const type = TYPE_OF.get(Number(item.t))
    if (!type || !requested.has(type.id)) throw malformed(`t=${String(item.t)}`)
    const code = typeof item.c === 'string' ? item.c : ''
    const symbol = stockRef(code)
    if (!symbol) {
      if (!outsideDirectory(code)) throw malformed(`c=${code}`)
      skipped.push(code)
      return []
    }
    const time = sealTime(date, item.tm)
    if (time === null) throw malformed(`tm=${String(item.tm)}`)
    const detail = typeof item.i === 'string' ? item.i : ''
    const parts = detail.split(',')
    const columns = columnsOf(type.id)
    const ratio = num(parts[columns.ratio])
    return [
      {
        time,
        symbol,
        name: typeof item.n === 'string' ? item.n : '',
        type: type.id,
        group: type.group,
        price: num(parts[columns.price]),
        changePercent: ratio === null ? null : Math.round(ratio * 1e6) / 1e4,
        volume: columns.volume === null ? null : num(parts[columns.volume]),
        amount: columns.amount === null ? null : num(parts[columns.amount]),
        detail,
      },
    ]
  })
  return { total: Number(body.data.tc) || 0, rows, skipped }
}

export const changesSpec = (): DatasetSpec =>
  describeDataset(CN_CHANGES, {
    refresh: { kind: 'interval', seconds: CHANGES_REFRESH_SECONDS },
    origin: {
      provider: 'eastmoney',
      official: false,
      note: 'Eastmoney intraday stock changes (public web data, not an official API); latest session only',
    },
  })

export type ChangesOptions = { url?: string; now?: () => number }

export function createChanges(provider: Provider, options: ChangesOptions = {}) {
  const now = options.now ?? Date.now
  const base = options.url ?? EASTMONEY_TOPIC_URL
  // 同一组类型（涨速、跌速、全部）在一个刷新间隔里共用一次；不传调用方的取消，理由同 pools.ts。
  const shared = createTableCache(now)

  async function fetchChanges(date: string, requested: ReadonlySet<CnChangeType>): Promise<DatasetTable> {
    // 类型码用裸逗号拼（照 stock-sdk：URLSearchParams 会把逗号编成 %2C，上游只认第一个码）。
    const codes = [...requested].map((type) => CODES[type]).join(',')
    const rows: DatasetRow[] = []
    const skipped: string[] = []
    let total = 0
    // 最后一页不满、或者收够了 tc 条（上游的 tc 与页大小都把跳过的目录外行算在内），就是收全了；翻满上限页都还没到这一步，就是不全。
    let complete = false
    for (let page = 0; page < CHANGES_MAX_PAGES && !complete; page++) {
      const query = new URLSearchParams({
        pageindex: String(page),
        pagesize: String(CHANGES_PAGE_SIZE),
        ut: EM_PUSH_TOKEN,
        dpt: 'wzchanges',
      })
      const result = await provider.request(
        `${base}/getAllStockChanges?type=${codes}&${query.toString()}`,
        (body) => parseChangesPage(date, requested, decodeJson(body)),
        { headers: { Referer: 'https://quote.eastmoney.com/' } },
      )
      total = Math.max(total, result.total)
      rows.push(...result.rows)
      skipped.push(...result.skipped)
      const received = result.rows.length + result.skipped.length
      complete = received < CHANGES_PAGE_SIZE || rows.length + skipped.length >= total
    }
    const asOf = Math.min(now(), closeOf(date))
    // 照 stock-sdk 翻到 10 页为止；上限到了还没收全不截断了事，写在来源里（原因写在 new Error 里，决策记录 0034）。
    const truncated = complete
      ? null
      : new Error(
          `翻满 ${CHANGES_MAX_PAGES} 页（每页 ${CHANGES_PAGE_SIZE} 条）还没收全：收到 ${rows.length + skipped.length} 条，上游说一共 ${total} 条`,
        ).message
    const incomplete = [truncated, outsideNote(skipped)].filter((part) => part !== null).join('; ') || null
    return {
      dataset: CN_CHANGES.id,
      asOf,
      availableAt: asOf,
      source: { provider: 'eastmoney', fallback: false, ...(incomplete ? { incomplete } : {}) },
      rows,
    }
  }

  return {
    /** 最近一个交易日的盘口异动（types 不写是全部 22 类）。参数已由调用方核对过。 */
    async query(types: readonly CnChangeType[] | undefined): Promise<DatasetTable> {
      const requested = new Set(types ?? CN_CHANGE_TYPES.map((type) => type.id))
      const date = sessionDate(now())
      const key = `${date}/${[...requested].sort().join(',')}`
      return shared(key, CHANGES_REFRESH_SECONDS * 1000, () => fetchChanges(date, requested))
    },
  }
}
