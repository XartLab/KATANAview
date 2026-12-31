// SPDX-License-Identifier: AGPL-3.0-only
// 每期恢复固定权重。按期初净值归因，贡献合计等于复合收益，现金收益视为零。
export function exposurePath(series: number[][], weights: number[]) {
  let nav = 1
  let peak = 1
  let duration = 0
  const gains = weights.map(() => 0)
  const points = series[0].map((_, k) => {
    const change = weights.reduce((sum, w, i) => {
      const part = w * series[i][k]
      gains[i] += nav * part
      return sum + part
    }, 0)
    nav *= 1 + change
    peak = Math.max(nav, peak)
    duration = nav < peak ? duration + 1 : 0
    return { change, duration, drawdown: nav / peak - 1 }
  })
  return { gains, points, total: nav - 1 }
}
