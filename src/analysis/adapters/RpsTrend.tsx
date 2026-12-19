// SPDX-License-Identifier: AGPL-3.0-only

// RPS 情绪表上面的小趋势线（#2674）：一天一个点，从早到晚；没有数的日子断开（不连过去、不当 0），点画在有数的每一天上。
// KatanaUI 的 Sparkline 收一列数、不收缺口，所以在适配层画最小的一份；应搬去 KatanaUI（给 Sparkline 加 null 断线），PR 正文列着。
// 颜色只用中性墨色（这是家数，不是涨跌）。横向按格子拉伸（preserveAspectRatio none），所以不画圆点（会被拉成椭圆）：
// 前后都缺数、孤零零的一天画一小段横线；最后一天缺数时在右端画一条虚的竖线，说明线不是到那天为止都有数。

const W = 300
const H = 40
const PAD = 3

export function RpsTrend({ values, label }: { values: readonly (number | null)[]; label: string }) {
  const known = values.filter((value): value is number => value !== null)
  if (known.length === 0) return null
  const max = Math.max(...known)
  const min = Math.min(...known)
  const span = max - min || 1
  const x = (at: number) => (values.length === 1 ? W / 2 : PAD + (at / (values.length - 1)) * (W - 2 * PAD))
  const y = (value: number) => H - PAD - ((value - min) / span) * (H - 2 * PAD)
  // 连续有数的一段一条线；只有一天的段画成 ±2 的一小段横线。
  const runs: string[] = []
  let run: [number, number][] = []
  const flush = () => {
    if (run.length === 1)
      run = [
        [run[0]![0] - 2, run[0]![1]],
        [run[0]![0] + 2, run[0]![1]],
      ]
    if (run.length > 1) runs.push(run.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' '))
    run = []
  }
  values.forEach((value, at) => {
    if (value === null) flush()
    else run.push([x(at), y(value)])
  })
  flush()
  const lastAt = values.length - 1
  const last = values[lastAt]
  return (
    <svg className="kc-an-rps-trend" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
      {runs.map((points) => (
        <polyline key={points} points={points} />
      ))}
      {last === null && <line className="is-gap" x1={x(lastAt)} x2={x(lastAt)} y1={PAD} y2={H - PAD} />}
    </svg>
  )
}
