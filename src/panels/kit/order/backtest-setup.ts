// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import { frameMs, parseFrame } from '@katanaview/market/frames'
import type { Settings } from '../types'
import { ASHARE_VENUES } from '../market/ashare-constraints'

// 图上策略的回测设置，存在图表的隐藏设置项 backtest 里（JSON）：图表照它跑，回测面板改它。跟着图存档，所以刷新、
// 关掉回测面板再打开，跑的还是同一段。区间按品种加周期各记一份，写成绝对时刻：平移、来新 K 线都不动它。

/** 含两端，按开盘时刻算；都是已收盘的 K 线。days 是选的「最近几天」，自己填日期的是 null。 */
export type BacktestSpan = { from: number; to: number; days: number | null }
export type BacktestSetup = { spans: Readonly<Record<string, BacktestSpan>> }

/** 图表设置里的键。 */
export const BACKTEST_SETTING = 'backtest'
/** 存成 JSON 最多多长；留最近用过的 SPANS 段，一段不到 100 字。 */
export const BACKTEST_SETTING_LENGTH = 4000
const SPANS = 24

const DAY = 86_400_000
/** 一次回测最多几根，同本机服务 research/route.ts 的 MAX_BACKTEST_BARS。 */
export const MAX_SPAN_BARS = 20_000
/** 头一次用多长（起步值，待定）：OKX 一页一百根，这么多根几秒取完；1 小时线正好三个月，跟 OKX 给的资金费历史一样长。 */
const DEFAULT_SPAN_BARS = 5000
export const SPAN_DAYS = [1, 3, 7, 30, 90, 365, 1095, 3650] as const
/** 头一次最多看几年：再早的行情离现在太远；周线、月线根数少，看满。 */
const DEFAULT_DAYS = 1095

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

export function backtestSetup(settings: Settings): BacktestSetup {
  const raw = settings[BACKTEST_SETTING]
  const spans: Record<string, BacktestSpan> = {}
  try {
    const value = (typeof raw === 'string' && raw ? JSON.parse(raw) : null) as { spans?: unknown } | null
    for (const [key, span] of Object.entries((value?.spans ?? {}) as Record<string, Partial<BacktestSpan> | null>))
      if (isTime(span?.from) && isTime(span.to) && span.from <= span.to)
        spans[key] = { from: span.from, to: span.to, days: isTime(span.days) ? span.days : null }
  } catch {
    // 写坏的当没设过，回到默认区间。
  }
  return { spans }
}

export const spanKey = (symbol: string, timeframe: string) => `${symbol}|${timeframe}`

/** 改一段区间后存回图表设置的字；最近改的排最后，太多时丢最早的。 */
export function withSpan(settings: Settings, key: string, span: BacktestSpan): string {
  const { [key]: _old, ...rest } = backtestSetup(settings).spans
  const spans = Object.fromEntries([...Object.entries(rest), [key, span] as const].slice(-SPANS))
  return JSON.stringify({ spans } satisfies BacktestSetup)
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
