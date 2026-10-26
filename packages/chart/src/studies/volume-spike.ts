// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { emptyOutput, type MarkShape, type Series, type StudyInputs, type StudyOutput } from './types'

// 成交量异动（#591，照 OpenMarket wrun 示例库的 Volume spike detector：成交量远超滚动均值的 K 线按 z-score 标出，
// https://openmarket.xyz/wrun/cookbook/overview ，2026-10-23 读，只照功能，不看代码）。
// 每根的 z = (这根的量 − 前 N 根的均量) ÷ 前 N 根量的标准差：窗口只取这根之前的 N 根、不含这根自己（跟示例一样拿这根比之前的滚动均值，
// 含了自己的话放量那根会把均值和标准差一起抬高，z 被压低）；标准差按总体算（除以 N，跟 Pine 的 ta.stdev 一样）。
// 前面不够 N 根、或者前 N 根的量全一样（标准差是 0）时这一根没有值（null）。
// z ≥ 阈值的根在主图 K 线的上方或下方打一个圆点，旁边写 z（几个标准差，如 3.2σ）；副图画 z 柱，过阈值的柱换颜色，阈值画一条虚线。
// 本文件只放算法，指标的名字与参数表（界面文案）在 registry.ts。

/** 配色由注册表给（系列色板）：过阈值的柱与标记、没过的柱、阈值线。 */
export type VolumeSpikeColors = { spike: string; normal: string; level: string }

/** 每根成交量对前 length 根的 z-score，按 K 线下标对齐。每根直接按窗口算均值与方差（两遍），不用滚动平方和，免得大数相减丢精度。 */
export function volumeZScores(volumes: readonly number[], length: number): Series {
  const out: Series = new Array(volumes.length).fill(null)
  if (length < 1) return out
  for (let index = length; index < volumes.length; index++) {
    let sum = 0
    for (let k = index - length; k < index; k++) sum += volumes[k]
    const mean = sum / length
    let squares = 0
    for (let k = index - length; k < index; k++) squares += (volumes[k] - mean) ** 2
    const std = Math.sqrt(squares / length)
    // 前 N 根量全一样时，均值的舍入误差会留下一个极小的标准差：比均量小九个数量级以下的都当作 0。
    out[index] = std > Math.abs(mean) * 1e-9 ? (volumes[index] - mean) / std : null
  }
  return out
}

export function volumeSpike(bars: readonly Bar[], inputs: StudyInputs, colors: VolumeSpikeColors): StudyOutput {
  const length = Math.max(1, Number(inputs.length) || 1)
  const threshold = Number(inputs.threshold)
  const position = inputs.position === 'below' ? 'below' : 'above'
  const z = volumeZScores(
    bars.map((bar) => bar.volume),
    length,
  )
  const shapes: MarkShape[] = []
  const barColors: (string | null)[] = z.map((value, index) => {
    if (value === null) return null
    if (value < threshold) return colors.normal
    shapes.push({ index, position, shape: 'circle', color: colors.spike, text: `${value.toFixed(1)}σ` })
    return colors.spike
  })
  const output = { ...emptyOutput(), marks: { shapes } }
  if (inputs.histogram === false) return output
  return {
    ...output,
    plots: [{ key: 'z', title: 'z', kind: 'histogram', values: z, color: colors.normal, colors: barColors }],
    levels: [{ value: threshold, color: colors.level, dashed: true }],
  }
}
