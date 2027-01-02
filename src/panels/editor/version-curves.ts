// SPDX-License-Identifier: AGPL-3.0-only
import type { SweepCell } from '../../analysis/pine/protocol'

export type VersionResult = { cell: SweepCell; equity: readonly (number | null)[]; capital: number }

const POINTS = 160

/** 每一版的盈亏曲线抽成同样多的点，纵轴共用一把尺；0 是保本，一定在画面里。 */
export function versionCurves(results: readonly (VersionResult | null)[]): {
  curves: (number[] | null)[]
  low: number
  high: number
} {
  const curves = results.map((result) => {
    if (!result || result.equity.length < 2) return null
    const last = result.equity.length - 1
    let value = 0
    return Array.from({ length: Math.min(POINTS, last + 1) }, (_, i, count = Math.min(POINTS, last + 1)) => {
      const equity = result.equity[Math.round((i * last) / (count - 1))]
      if (equity !== null && equity !== undefined) value = equity - result.capital
      return value
    })
  })
  const all = curves.flatMap((curve) => curve ?? [])
  return { curves, low: Math.min(0, ...all), high: Math.max(0, ...all) }
}

/** 离鼠标最近的那条线；x、y 是 0 到 1，y 朝上。 */
export function nearestCurve({ curves, low, high }: ReturnType<typeof versionCurves>, x: number, y: number) {
  let best: number | null = null
  let gap = Infinity
  curves.forEach((curve, index) => {
    if (!curve) return
    const value = curve[Math.round(Math.max(0, Math.min(1, x)) * (curve.length - 1))]!
    const away = Math.abs((value - low) / (high - low || 1) - y)
    if (away <= gap) [best, gap] = [index, away]
  })
  return best
}
