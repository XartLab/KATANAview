// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import { frameMs, parseFrame } from '@katanaview/market/frames'
import { MAX_COMMISSION_PERCENT, MAX_SLIPPAGE_TICKS } from '../../../analysis/script/definition'
import type { Settings } from '../types'
import { ASHARE_VENUES } from '../market/ashare-constraints'

// 图上策略的回测设置，存在图表的隐藏设置项 backtest 里（JSON）：图表照它跑，回测面板改它。跟着图存档，所以刷新、
// 关掉回测面板再打开，跑的还是同一段。区间按品种加周期各记一份，写成绝对时刻：平移、来新 K 线都不动它。
// 普通脚本按图表品种共享成本；Pine 的覆盖值只随该品种的策略图层生效。

/** 含两端，按开盘时刻算；都是已收盘的 K 线。days 是选的「最近几天」，自己填日期的是 null。 */
export type BacktestSpan = { from: number; to: number; days: number | null }
/** 未设置 mode 时佣金是百分比，按张或按单则是固定金额。 */
export type BacktestCosts = {
  capital?: number
  commission?: number
  mode?: 'cash_per_contract' | 'cash_per_order'
  slippage?: number
  funding?: false
}
export const pineCostKey = (symbol: string, layerId: string) => `${symbol}|${layerId}`
export type BacktestSetup = {
  spans: Readonly<Record<string, BacktestSpan>>
  costs: Readonly<Record<string, BacktestCosts>>
}

/** 图表设置里的键。 */
export const BACKTEST_SETTING = 'backtest'
/** 图表设置的长度上限，图层键和固定佣金可能使 24 份记录超限。 */
export const BACKTEST_SETTING_LENGTH = 5000
const SPANS = 24

const DAY = 86_400_000
/** 一次回测最多几根，同本机服务 research/route.ts 的 MAX_BACKTEST_BARS。 */
export const MAX_SPAN_BARS = 20_000
/** 头一次用多长（起步值，待定）：OKX 一页一百根，这么多根几秒取完；1 小时线正好三个月，跟 OKX 给的资金费历史一样长。 */
const DEFAULT_SPAN_BARS = 5000
export const SPAN_DAYS = [1, 3, 7, 30, 90, 365, 1095, 3650] as const
/** 头一次最多看几年：再早的行情离现在太远；周线、月线根数少，看满。 */
const DEFAULT_DAYS = 1095

const inRange = (value: unknown, max: number): value is number =>
  typeof value === 'number' && value >= 0 && value <= max
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

export function backtestSetup(settings: Settings): BacktestSetup {
  const raw = settings[BACKTEST_SETTING]
  const spans: Record<string, BacktestSpan> = {}
  const costs: Record<string, BacktestCosts> = {}
  try {
    const value = (typeof raw === 'string' && raw ? JSON.parse(raw) : null) as {
      spans?: unknown
      costs?: unknown
    } | null
    for (const [key, span] of Object.entries((value?.spans ?? {}) as Record<string, Partial<BacktestSpan> | null>))
      if (isTime(span?.from) && isTime(span.to) && span.from <= span.to)
        spans[key] = { from: span.from, to: span.to, days: isTime(span.days) ? span.days : null }
    for (const [symbol, saved] of Object.entries((value?.costs ?? {}) as Record<string, BacktestCosts | null>)) {
      const { capital, mode, commission, slippage, funding } = saved ?? {}
      const fixed = mode === 'cash_per_contract' || mode === 'cash_per_order'
      costs[symbol] = {
        ...(typeof capital === 'number' && Number.isFinite(capital) && capital > 0 ? { capital } : {}),
        ...(inRange(commission, fixed ? Number.MAX_VALUE : MAX_COMMISSION_PERCENT)
          ? { commission, ...(fixed ? { mode } : {}) }
          : {}),
        ...(inRange(slippage, MAX_SLIPPAGE_TICKS) && Number.isInteger(slippage) ? { slippage } : {}),
        ...(funding === false ? { funding } : {}),
      }
    }
  } catch {
    // 写坏的当没设过，回到默认区间。
  }
  return { spans, costs }
}

export const spanKey = (symbol: string, timeframe: string) => `${symbol}|${timeframe}`

function serialize(spans: BacktestSetup['spans'], costs: BacktestSetup['costs']) {
  const kept = { ...costs }
  let text = JSON.stringify({ spans, costs: kept })
  for (const key of Object.keys(kept)) {
    if (text.length <= BACKTEST_SETTING_LENGTH) break
    delete kept[key]
    text = JSON.stringify({ spans, costs: kept })
  }
  return text
}

/** 改一段区间后存回图表设置的字；最近改的排最后，太多时丢最早的。 */
export function withSpan(settings: Settings, key: string, span: BacktestSpan): string {
  const { spans: before, costs } = backtestSetup(settings)
  const { [key]: _old, ...rest } = before
  const spans = Object.fromEntries([...Object.entries(rest), [key, span] as const].slice(-SPANS))
  return serialize(spans, costs)
}

/** 改一个品种的成本后存回图表设置的字；change 里是 undefined 的那项退回默认。 */
export function withCosts(
  settings: Settings,
  symbol: string,
  change: { [K in keyof BacktestCosts]: BacktestCosts[K] | undefined },
): string {
  const { spans, costs: before } = backtestSetup(settings)
  const { [symbol]: old, ...rest } = before
  const next = { ...old, ...change }
  if (Object.values(next).every((value) => value === undefined)) return serialize(spans, rest)
  const costs = Object.fromEntries([...Object.entries(rest), [symbol, next] as const].slice(-SPANS))
  return serialize(spans, costs)
}

/** 一根多长；月线按 31 天，只用来避开没收盘的那根和估根数。 */
export const barMs = (timeframe: string) => frameMs(timeframe) ?? 31 * DAY * (parseFrame(timeframe)?.n ?? 1)

export const isAshare = (symbol: string) => ASHARE_VENUES.includes(parseSymbolRef(symbol).venue?.id ?? '')

/** 这么多天大约几根：A 股一天只有 4 小时、一周 5 天，别的按全天算。 */
export function spanBars(symbol: string, timeframe: string, days: number): number {
  const ms = barMs(timeframe)
  if (!isAshare(symbol)) return Math.round((days * DAY) / ms)
  const openDays = (days * 5) / 7
  return Math.round(ms >= DAY ? (openDays * DAY) / ms : (openDays * 4 * 3_600_000) / ms)
}

/** 到现在为止最近几天：右端是最后一根已收盘的，没收盘的那根还在变，不放进来。 */
export function recentSpan(timeframe: string, days: number, now: number): BacktestSpan {
  const ms = barMs(timeframe)
  const to = now - ms
  return { from: Math.max(0, to - days * DAY + 1), to, days }
}

/** 头一次用哪一段：不超过 DEFAULT_SPAN_BARS 根里最长的。 */
export function defaultSpan(symbol: string, timeframe: string, now: number): BacktestSpan {
  const longest = barMs(timeframe) > DAY ? Number.POSITIVE_INFINITY : DEFAULT_DAYS
  const days = SPAN_DAYS.filter((item) => item <= longest && spanBars(symbol, timeframe, item) <= DEFAULT_SPAN_BARS).at(
    -1,
  )
  return recentSpan(timeframe, days ?? SPAN_DAYS[0], now)
}

/** 同样长，右端挪到现在。 */
export function latestSpan(timeframe: string, span: BacktestSpan, now: number): BacktestSpan {
  const next = recentSpan(timeframe, 1, now)
  return { ...span, from: Math.max(0, next.to - (span.to - span.from)), to: next.to }
}
