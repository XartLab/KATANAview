// SPDX-License-Identifier: AGPL-3.0-only
// 日 K cn.dailyBars（#2661，标准定义在 market wire/cn/intraday.ts）：指数页的日 K 要按起止日期取一个品种的日线、带每天的涨跌幅。
// 不另找上游：走同一个连接的 K 线（bars.ts：沪深腾讯、失败用东方财富补，北交所东方财富），所以跟图表面板的日线是同一份数；
// 表的 source 写实际用的那一家，用了备源写 fallback 与口径（#2661 审查）。
// 区间第一根的涨跌幅要它前一天的收盘：多往前取一段（20 个自然日，长假也够一个交易日），算完再截掉。
// 表按参数缓存（盘中 60 秒、盘后 10 分钟，同分时）。

import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import {
  CN_DAILY_BARS,
  CN_DAILY_DEFAULT_BARS,
  CN_DAILY_MAX_BARS,
  type CnDailyBarsParams,
} from '@katanaview/market/wire/cn/intraday'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { UpstreamError } from '../http.ts'
import { beijingDate, dayTime, isoDate, marketHours } from './periods.ts'
import { createTableCache } from './table-cache.ts'
import type { AshareBars } from './bars.ts'
import type { DayBarsStore } from './day-bars.ts'

export function referencePrices(store: DayBarsStore, log?: (message: string, error?: unknown) => void) {
  return async (request: BarsRequest, bars: Bar[]) => {
    if (!bars.length || request.interval === 'W' || request.interval === 'MN') return bars
    const from = beijingDate(bars[0]!.time)
    const to = beijingDate(bars.at(-1)!.time)
    try {
      const prices = await store.previousCloses(request.symbol, from, to)
      if (!prices.size) return bars
      return bars.map((bar) => {
        const prevClose = prices.get(beijingDate(bar.time))
        return prevClose && prevClose > 0 ? { ...bar, prevClose } : bar
      })
    } catch (error) {
      log?.('本机日线昨收读取失败', error)
      return bars
    }
  }
}

const DAY = 86_400_000
/** 日线的收盘：北京时间 15:00 = 那天 UTC 0 点之后 7 小时。 */
const CLOSE = 7 * 3_600_000
const LIVE_TTL = 60_000
const IDLE_TTL = 600_000
/** 往前多取的自然日：春节最长休 9 天左右，20 天里一定有一个交易日。 */
const LEAD_DAYS = 20

export const dailyBarsSpec = (): DatasetSpec =>
  describeDataset(CN_DAILY_BARS, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'tencent',
      official: false,
      note: 'Tencent daily K lines (Eastmoney as fallback), unadjusted; public web data, not an official API',
    },
  })

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

/** K 线 → 标准行：从早到晚，除息日优先用交易所昨收；from 之前的那几根只用来算，不出表。 */
export function dailyRows(symbol: string, bars: readonly Bar[], from: string | undefined, limit: number): DatasetRow[] {
  const sorted = bars.toSorted((a, b) => a.time - b.time)
  const rows = sorted.map((bar, index) => {
    const base = bar.prevClose && bar.prevClose > 0 ? bar.prevClose : sorted[index - 1]?.close
    return {
      symbol,
      date: isoDate(bar.time),
      time: bar.time,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      changePercent: base && base > 0 ? round((bar.close / base - 1) * 100, 4) : null,
      volume: bar.volume,
    }
  })
  const kept = from === undefined ? rows : rows.filter((row) => row.date >= from)
  return kept.slice(-limit)
}

export function createDailyBars(options: {
  bars: Pick<AshareBars, 'getBarsSourced'>
  references?: ReturnType<typeof referencePrices>
  now?: () => number
}) {
  const now = options.now ?? Date.now
  const cache = createTableCache(now)

  async function load({ symbol, start, end }: CnDailyBarsParams): Promise<DatasetTable> {
    if (start !== undefined && end !== undefined && start > end)
      throw new UpstreamError(`起点 ${start} 晚于终点 ${end}`)
    const last = end ?? beijingDate(now())
    const request: BarsRequest = {
      symbol,
      interval: 'D',
      end: dayTime(last),
      signal: new AbortController().signal,
      ...(start === undefined
        ? { limit: CN_DAILY_DEFAULT_BARS + 1 }
        : { start: dayTime(start) - LEAD_DAYS * DAY, limit: CN_DAILY_MAX_BARS + LEAD_DAYS }),
    }
    // 实际用了哪家照实写进 source（北交所是东方财富；沪深腾讯失败时东方财富补，写成备源）。
    const { bars, provider, fallback } = await options.bars.getBarsSourced(request)
    const priced = options.references ? await options.references(request, bars) : bars
    const rows = dailyRows(symbol, priced, start, start === undefined ? CN_DAILY_DEFAULT_BARS : CN_DAILY_MAX_BARS)
    if (rows.length === 0) {
      // 区间里没有日 K（上市之前、全是休市日）是预期的限制，不是出错（#2661）。
      const text =
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 失败原因的原文，同别的 WireError 的文字直接给人看，不进界面的翻译
        start === undefined ? `${symbol} 到 ${last} 没有日 K` : `${symbol} 在 ${start} 到 ${last} 之间没有日 K`
      throw new WireError('source_error', text, { code: 'source_unsupported', text })
    }
    const latest = rows.at(-1)!.time as number
    return {
      dataset: CN_DAILY_BARS.id,
      asOf: Math.min(latest + CLOSE, now()),
      availableAt: now(),
      source: fallback === null ? { provider, fallback: false } : { provider, fallback: true, difference: fallback },
      rows,
    }
  }

  return {
    /** 一个品种在区间里的日 K；参数已由调用方核对过。 */
    query(params: CnDailyBarsParams): Promise<DatasetTable> {
      const key = `${params.symbol}@${params.start ?? ''}..${params.end ?? ''}`
      return cache(key, marketHours(now()) ? LIVE_TTL : IDLE_TTL, () => load(params))
    },
  }
}
