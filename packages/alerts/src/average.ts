// SPDX-License-Identifier: AGPL-3.0-only
import { MINUTE, conditionKind } from './rules.ts'
import type { AlertHit, PriceAlert } from './types.ts'

// 分时价穿越均价。口径照 tick-stock-panel（MIT，2fcd397）backend/app/strategy/intraday_signals.py 与 intraday_features.py：
// 只用当天已经走完的一分钟 K，上升沿触发，当天第一根只定在哪一边。两处不同：
// - 均价是 Σ(典型价 × 量) ÷ Σ量，跟分时图上画的那条（图表包 vwap-twap）一样；TSP 用成交额，我们的分钟 K 没有成交额。
// - 正好等于均价不换边（TSP 按「不高于」算下方）：一字板全天价等于均价，不该一碰就报。

/** 走完的一分钟 K；time 是开盘时刻。 */
export type MinuteBar = { time: number; high: number; low: number; close: number; volume: number }

/** 一次穿越：at 是那一分钟走完的时刻，last 是它的收盘，average 是走完那一刻的均价。 */
export type AverageCross = { at: number; last: number; average: number; up: boolean }

/** 价等于均价的容差（相对值）：同一个价累加除回来有末位误差，约 1e-13；最细的价位也有 1e-6 上下，取中间。 */
const EPSILON = 1e-9

/** 当天到现在的均价；还没有量是 null。 */
export function dayAverage(bars: readonly MinuteBar[]): number | null {
  const volume = bars.reduce((sum, bar) => sum + bar.volume, 0)
  const turnover = bars.reduce((sum, bar) => sum + ((bar.high + bar.low + bar.close) / 3) * bar.volume, 0)
  return volume > 0 ? turnover / volume : null
}

/** 一天里走完的一分钟 K（按时间先后）→ 每一次收盘换到均价另一边的那一根。 */
export function averageCrosses(bars: readonly MinuteBar[]): AverageCross[] {
  const crosses: AverageCross[] = []
  let turnover = 0
  let volume = 0
  let above: boolean | null = null
  for (const bar of bars) {
    turnover += ((bar.high + bar.low + bar.close) / 3) * bar.volume
    volume += bar.volume
    if (!(volume > 0)) continue
    const average = turnover / volume
    if (Math.abs(bar.close - average) <= average * EPSILON) continue
    const now = bar.close > average
    if (above !== null && above !== now) crosses.push({ at: bar.time + MINUTE, last: bar.close, average, up: now })
    above = now
  }
  return crosses
}

/**
 * 分时均价类告警里哪些命中了，按时间先后。不记「上次看到哪」：生效之后、上次触发之后的穿越都算，
 * 所以服务停过一阵再起来，当天漏掉的会补上，已经报过的不会再报。
 */
export function findAverageTriggers(
  alerts: readonly PriceAlert[],
  symbol: string,
  crosses: readonly AverageCross[],
): AlertHit[] {
  const mine = alerts.filter(
    (alert) => alert.status === 'active' && alert.symbol === symbol && conditionKind(alert.condition) === 'average',
  )
  return crosses.flatMap(({ at, last, average, up }) =>
    mine
      .filter(
        (alert) =>
          up === (alert.condition === 'avgAbove') &&
          at >= alert.armedAt &&
          (alert.triggeredAt === null || at > alert.triggeredAt) &&
          (alert.expiresAt === null || at < alert.expiresAt),
      )
      .map(({ id }) => ({ id, at, last, reading: average })),
  )
}
