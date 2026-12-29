// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { parseSymbolRef, refOfDisplayCode } from '@katanaview/market/catalog'
import { canonicalFrame, frameId } from '@katanaview/market/frames'
import type { PineSeries, PineSeriesBar } from '@katanaview/pine-wasm'
import type { PineRunResult } from './client'

// `request.security` 读其他品种（#2151）：引擎跑一遍交回脚本要的（品种, 周期），这里取来再跑。
// 本品种的高周期引擎从图上的 K 线自己合，不经这里。只交已收盘的 K 线，不让脚本看到还没走完的那根。

/** 一份脚本最多读几串：TradingView 一份脚本最多 40 个不同的 request.*() 调用（Pine 用户手册 Limitations）。 */
export const MAX_SERIES = 40
/** 一串最多取几根：跟数据源一次最多给的根数一致（packages/service 各交易所的 MAX_BARS_PER_CALL）。 */
export const MAX_SERIES_BARS = 20_000

type PineSpan = { from: number; until: number; bars: number; complete?: boolean }

/** 取满了上限还够不到图上第一根。 */
export class SeriesTruncated extends Error {
  readonly symbol: string
  constructor(symbol: string) {
    super(`series truncated: ${symbol}`)
    this.symbol = symbol
  }
}

/** 脚本要其他品种时，去哪取。 */
export type PineMarket = {
  /** 图上的品种与面板：不同的是不同的指标定义。 */
  key: string
  /**
   * 脚本里的品种、一根的秒数、图上这段的起点与收到哪一刻、图上的根数；取不到是 null。
   * complete：图上这段缺一截就抛 SeriesTruncated（回测不能拿缺了前段的数据出报告）。
   */
  load(symbol: string, seconds: number, chart: PineSpan): Promise<PineSeriesBar[] | null>
}

/** 按品种 id 找它现在能取数的数据源。 */
export type PineSource = {
  id: string
  now(): number
  getBars(request: { symbol: string; interval: string; end: number; limit: number }): Promise<Bar[]>
}

/**
 * 脚本里的品种写法换成品种 id：`BINANCE:ETHUSDT`（TradingView 写法）、本应用的 `ETHUSDT.BINANCE`，
 * 或只写代码（跟图上的品种同一个场所）。图上的品种没有场所时只写代码的认不出，是 null。
 */
export function pineSymbolRef(name: string, chart: string): string | null {
  const colon = name.indexOf(':')
  if (colon >= 0) return refOfDisplayCode(name.slice(colon + 1), name.slice(0, colon).toUpperCase())
  if (parseSymbolRef(name).venue) return name
  if (!parseSymbolRef(chart).venue) return null
  return refOfDisplayCode(name, chart.slice(chart.lastIndexOf('.') + 1))
}

/** 引擎把一个月记作 30 天。 */
const MONTH_SECONDS = 30 * 86_400

/** 引擎的秒数换成数据源的周期 id。凑不出周期是 null。 */
export function pineInterval(seconds: number): string | null {
  const frame =
    seconds % MONTH_SECONDS === 0 ? canonicalFrame('MN', seconds / MONTH_SECONDS) : canonicalFrame('S', seconds)
  return frame ? frameId(frame) : null
}

/**
 * 开盘时间为 time 的一根什么时候收盘。月线按月历：开盘时间可能是交易所当地零点（UTC 的前一天下午）或当月第一个交易日，
 * 先加一天定出是哪个月，收盘记作之后那个月的 UTC 月初；东八区的月线因此晚 8 小时可见，不会提前。
 */
export function barCloseTime(time: number, seconds: number): number {
  if (seconds % MONTH_SECONDS !== 0) return time + seconds * 1000
  const opened = new Date(time + 86_400_000)
  return Date.UTC(opened.getUTCFullYear(), opened.getUTCMonth() + seconds / MONTH_SECONDS, 1)
}

export function pineMarket(key: string, chart: string, sourceOf: (ref: string) => PineSource | null): PineMarket {
  // 每串只留最近一次。请求周期还没到下一根收盘时重算不再取；到了还没取到（停盘、数据源慢）每分钟至多再取一次。
  const cache = new Map<
    string,
    { stamp: string; tick: number; nextClose: number; bars: PineSeriesBar[]; truncated: boolean }
  >()
  return {
    key,
    async load(symbol, seconds, { from, until, bars, complete }) {
      const ref = pineSymbolRef(symbol, chart)
      const interval = pineInterval(seconds)
      const source = ref === null ? null : sourceOf(ref)
      if (ref === null || interval === null || source === null) return null
      const step = seconds * 1000
      const cutoff = Math.min(until, source.now())
      const id = `${ref}|${interval}`
      const stamp = `${source.id}|${from}|${until}`
      // 比一分钟细的周期按它自己的一根走，不然同一分钟里不刷新。
      const tick = Math.floor(cutoff / Math.min(60_000, step))
      const known = cache.get(id)
      // 不能按「取不到」交给引擎：脚本写了 ignore_invalid_symbol 的话会悄悄跳过，报告看不出缺数据。
      const give = (entry: { bars: PineSeriesBar[]; truncated: boolean }) => {
        if (complete && entry.truncated) throw new SeriesTruncated(symbol)
        return entry.bars
      }
      if (known?.stamp === stamp && (known.tick === tick || cutoff < known.nextClose)) return give(known)
      // 图上这段之外，再往前要跟图上一样多根给均线之类起步。
      const limit = Math.min(MAX_SERIES_BARS, Math.ceil(Math.max(0, cutoff - from) / step) + bars)
      let got: Bar[]
      try {
        got = await source.getBars({ symbol: ref, interval, end: cutoff, limit })
      } catch {
        return null
      }
      if (got.length === 0) return null
      const closed = got.flatMap((bar): PineSeriesBar[] => {
        const close = barCloseTime(bar.time, seconds)
        return close <= cutoff ? [[bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume, close]] : []
      })
      const last = closed.at(-1)
      const nextClose = last ? barCloseTime(last[6], seconds) : cutoff
      // 取满了上限还没够到图上第一根：前面那段缺着。
      const truncated = got.length >= MAX_SERIES_BARS && got[0]!.time > from
      const entry = { stamp, tick, nextClose, bars: closed, truncated }
      cache.set(id, entry)
      return give(entry)
    },
  }
}

export type SecurityRun = { outcome: PineRunResult; missing: boolean }

/**
 * 跑脚本，缺哪串取哪串再跑，直到不缺。missing：有的串没取到（网络、数据源没连上、没这个品种），下一根柱值得再试。
 * 没给 market 时就跑一遍，其他品种按没有数据算。
 */
export async function runWithSeries(
  run: (series: PineSeries[]) => Promise<PineRunResult>,
  market: PineMarket | undefined,
  chart: PineSpan,
): Promise<SecurityRun> {
  const series: PineSeries[] = []
  let outcome = await run(series)
  while (market && outcome.ok) {
    const wanted = (outcome.result.requests ?? []).slice(0, MAX_SERIES - series.length)
    if (wanted.length === 0) break
    try {
      series.push(
        ...(await Promise.all(
          wanted.map(async ({ symbol, interval }) => ({
            symbol,
            interval,
            bars: await market.load(symbol, interval, chart),
          })),
        )),
      )
    } catch (error) {
      if (!(error instanceof SeriesTruncated)) throw error
      const message = t`脚本读的 ${error.symbol} 超过一次能取的 ${MAX_SERIES_BARS} 根，图上这段缺前面一截，这次没有算。换短一点的区间或大一点的周期。`
      return { outcome: { ok: false, error: message }, missing: true }
    }
    outcome = await run(series)
  }
  // 还有没取的：超过了上限。那些当没数据算出来的结果是错的，明说算不了。
  if (market && outcome.ok && (outcome.result.requests?.length ?? 0) > 0)
    outcome = { ok: false, error: t`脚本读的其他品种和周期超过 ${MAX_SERIES} 个，这次没有算。` }
  return { outcome, missing: series.some((item) => item.bars === null) }
}
