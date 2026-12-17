// SPDX-License-Identifier: AGPL-3.0-only
// 序列图（SeriesView）的分段：缺的点（null，或不是有限数）把一条线断成几段，每段各画各的折线与面积，不跨过缺口连起来、不插值（#2430 审查 P2）。

const has = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value)

/** 连续有值的点的下标，一段一个数组，按先后排；没有有值的点是空数组。 */
export function valueRuns(values: readonly (number | null)[]): number[][] {
  const runs: number[][] = []
  let current: number[] | null = null
  values.forEach((value, index) => {
    if (has(value)) {
      if (!current) {
        current = []
        runs.push(current)
      }
      current.push(index)
    } else current = null
  })
  return runs
}

/**
 * 缺档的日子：横轴上每一条序列都没有值的点，连着的并成一段 [起, 止]（含两端）。图上给这些段画浅色竖带、悬停写「这天没有数据」，
 * 只缺某一条序列的点不算（别的序列那天有值）。
 */
export function missingSpans(series: readonly (readonly (number | null)[])[], n: number): [number, number][] {
  const spans: [number, number][] = []
  for (let i = 0; i < n; i++) {
    if (series.some((values) => has(values[i]))) continue
    const last = spans.at(-1)
    if (last && last[1] === i - 1) last[1] = i
    else spans.push([i, i])
  }
  return spans
}
