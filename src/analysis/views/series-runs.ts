// SPDX-License-Identifier: AGPL-3.0-only
// 序列图（SeriesView）的分段：缺的点（null，或不是有限数）把一条线断成几段，每段各画各的折线与面积，不跨过缺口连起来、不插值（#2430 审查 P2）。

/** 连续有值的点的下标，一段一个数组，按先后排；没有有值的点是空数组。 */
export function valueRuns(values: readonly (number | null)[]): number[][] {
  const runs: number[][] = []
  let current: number[] | null = null
  values.forEach((value, index) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      if (!current) {
        current = []
        runs.push(current)
      }
      current.push(index)
    } else current = null
  })
  return runs
}
