// SPDX-License-Identifier: AGPL-3.0-only
import { limitPrices } from './rules'

// 连板数（口径照 TSP backend/app/indicators/pipeline.py:927-990，2026-12-05 读；只参考口径，代码按本包的涨跌停价函数写）。
// 容差取半个最小变动价位：TSP 用 0.005 元，就是 0.01 元价位的一半。

/**
 * 逐根算连续涨停、连续跌停的根数。closes[i] 是第 i 根的收盘价，第 i 根的前收盘价是 closes[i−1]；
 * percents[i] 是第 i 根适用的涨跌幅（百分数），null 是当天不设涨跌幅（新股窗口）。
 * 前收缺失或不大于 0、当天没有涨跌幅、当天收盘缺失或不大于 0 时，这一根既不算涨停也不算跌停，连板数清零。
 */
export function limitStreaks(
  closes: readonly (number | null)[],
  percents: readonly (number | null)[],
  tickSize: number,
): { up: number[]; down: number[] } {
  const up: number[] = []
  const down: number[] = []
  const tolerance = tickSize / 2
  let streakUp = 0
  let streakDown = 0
  for (let i = 0; i < closes.length; i += 1) {
    const close = closes[i]
    const prev = i > 0 ? closes[i - 1] : null
    const limits =
      close !== null && close > 0 && prev !== null && prev > 0
        ? limitPrices({ priceLimitPercent: percents[i] ?? null }, prev, tickSize)
        : null
    const isUp = limits !== null && close !== null && close >= limits.up - tolerance
    const isDown = limits !== null && close !== null && close <= limits.down + tolerance
    streakUp = isUp ? streakUp + 1 : 0
    streakDown = isDown ? streakDown + 1 : 0
    up.push(streakUp)
    down.push(streakDown)
  }
  return { up, down }
}
