// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// Copyright (c) 2026 Curry。见 LICENSE-katanaui。只给设计白板使用，无运行中的数据源。
// 以下标签及固定样例节选自 XartLab/KatanaUI v0.8.0 的 packages/react/gallery（2026-12-22 读取）。
import type { IntradayPoint } from '@katana-ui/react/cn'
import type { ReturnSample, UnderwaterPoint } from '@katana-ui/react/quant'

export { MARKET, BOOK_BIDS, BOOK_ASKS, BOOK_LABELS, TICKET_LABELS } from './gallery/patterns/order-to-confirmation'

// usage/intraday-demo-data.ts
const pad = (value: number) => String(value).padStart(2, '0')
const clock = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`

/** 一天的分钟时刻：上午 09:31–11:30，下午 13:01–15:00；auction 为真时前面加 09:15–09:25。 */
export function tradingClocks(auction = false): string[] {
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => clock(from + i))
  return [
    ...(auction ? range(9 * 60 + 15, 9 * 60 + 25) : []),
    ...range(9 * 60 + 31, 11 * 60 + 30),
    ...range(13 * 60 + 1, 15 * 60),
  ]
}

/** 一条示例序列：底 + 趋势 + 两个正弦；seed 错开相位；missing 里的时刻留空（整分钟缺失，不是 null）。 */
export function minuteSeries(
  clocks: readonly string[],
  {
    base,
    drift,
    swing,
    seed,
    round = 0,
    missing = [],
  }: {
    base: number
    drift: number
    swing: number
    seed: number
    round?: number
    missing?: readonly string[]
  },
): IntradayPoint[] {
  const skip = new Set(missing)
  return clocks
    .map((time, i): IntradayPoint => {
      const wave = Math.sin(i / 17 + seed) * 0.6 + Math.sin(i / 5.3 + seed * 2.1) * 0.4
      const value = base + drift * (i / clocks.length) + swing * wave
      const scale = 10 ** round
      return { time, value: Math.round(value * scale) / scale }
    })
    .filter((point) => !skip.has(point.time))
}

// research-data.ts
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const DAY = 86_400_000

const SERIES = (() => {
  const rand = seeded(120)
  const returns: ReturnSample[] = []
  let time = Date.UTC(2024, 0, 2, 12)
  for (; returns.length < 720; time += DAY) {
    const weekday = new Date(time).getUTCDay()
    if (weekday === 0 || weekday === 6) continue
    const n = returns.length
    // 基础漂移略正；第 230 到 300 个交易日一段回撤，之后一段修复。
    const drift = n >= 230 && n < 300 ? -0.0032 : n >= 300 && n < 420 ? 0.0021 : 0.0007
    returns.push({ time, value: Number((drift + (rand() - 0.5) * 0.017).toFixed(5)) })
  }
  return returns
})()
const WEEKLY = (() => {
  let equity = 100_000
  let peak = equity
  const rows: { time: number; equity: number; drawdown: number }[] = []
  SERIES.forEach((sample, i) => {
    equity *= 1 + sample.value
    peak = Math.max(peak, equity)
    if (i % 5 === 4) rows.push({ time: sample.time, equity, drawdown: equity / peak - 1 })
  })
  return rows
})()

export const DEMO_UNDERWATER: readonly UnderwaterPoint[] = WEEKLY.map(({ time, drawdown }) => ({ time, drawdown }))

export const duration = (ms: number) => `${Math.round(ms / DAY)} 天`
