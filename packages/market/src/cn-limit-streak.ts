// SPDX-License-Identifier: AGPL-3.0-only
import { limitPrices } from './rules'

// 连板数（口径照 TSP backend/app/indicators/pipeline.py:927-990，2026-12-05 读；只参考口径，代码按本包的涨跌停价函数写）。
// 容差取半个最小变动价位：TSP 用 0.005 元，就是 0.01 元价位的一半。

/**
 * 逐根算连续涨停、连续跌停的根数。closes[i] 是第 i 根的收盘价；percents[i] 是第 i 根适用的涨跌幅（百分数），
 * null 是当天不设涨跌幅（新股窗口）。
 *
 * 第 i 根的前收盘价：prevCloses[i] 给了且大于 0 就用它（数据源的当天前收参考价，除权除息日是除权参考价）；
 * 没给这个数组、或这一项是 null，才退回用 closes[i − 1]。除权除息日必须传参考价，否则结果不准：
 * 前一天的收盘价不等于当天的涨跌停参考价（例：前收 20、除权参考价 10，次日涨停是 11，用 20 算会判成跌停）。
 * 依据：rules.ts 里 limitPrices 注释的契约（前收盘价由数据源给，除权除息日是除权参考价，深 5.2.3）；
 * TSP pipeline.py 遇到复权因子变化时同样用除权参考价。
 *
 * 前收缺失或不大于 0、当天没有涨跌幅、当天收盘缺失或不大于 0 时，这一根既不算涨停也不算跌停，连板数清零。
 */
export function limitStreaks(
  closes: readonly (number | null)[],
  percents: readonly (number | null)[],
  tickSize: number,
  prevCloses?: readonly (number | null)[],
): { up: number[]; down: number[] } {
  const up: number[] = []
  const down: number[] = []
  const tolerance = tickSize / 2
  let streakUp = 0
  let streakDown = 0
  for (let i = 0; i < closes.length; i += 1) {
    const close = closes[i]
    const given = prevCloses?.[i] ?? null
    const prev = given !== null && given > 0 ? given : i > 0 ? closes[i - 1] : null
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
