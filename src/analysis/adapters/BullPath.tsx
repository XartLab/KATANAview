// SPDX-License-Identifier: AGPL-3.0-only

// 近一年牛股的窗口路径（#2724）：一行一条逐日累计涨幅的折线，起点（启动价，0%）钉在左端，涨停的那天画一个小点。
// 各行各自归一（纵轴从 min(0, 最低) 到最高）：比的是形状（一字连板、先涨后震、尾段加速），幅度看旁边的「区间涨幅」。
// 所有行同宽同高、同一套边距，起点都在同一个 x 上，一列看下来是对齐的。KatanaUI 的 Sparkline 不画逐点标记与零线，所以在适配层画最小的一份，
// 应搬去 KatanaUI（给 Sparkline 加「标记点」与「基线」），PR 正文列着。颜色走全局涨跌色（--pnl-up / --pnl-down，跟设置里的红涨绿跌走）。
// 不用 preserveAspectRatio none：圆点会被拉扁，所以 viewBox 就是像素尺寸。

export const BULL_PATH_WIDTH = 96
const H = 22
const PAD_X = 2
const PAD_Y = 3

export function BullPath({
  values,
  limits,
  label,
}: {
  values: readonly number[]
  limits: readonly boolean[]
  label: string
}) {
  if (values.length === 0) return <span aria-hidden="true">—</span>
  const points = [0, ...values]
  const max = Math.max(...points)
  const min = Math.min(0, ...points)
  const span = max - min || 1
  const x = (at: number) => PAD_X + (at / (points.length - 1)) * (BULL_PATH_WIDTH - 2 * PAD_X)
  const y = (value: number) => H - PAD_Y - ((value - min) / span) * (H - 2 * PAD_Y)
  const line = points.map((value, at) => `${x(at).toFixed(1)},${y(value).toFixed(1)}`).join(' ')
  const tone = (values.at(-1) ?? 0) >= 0 ? 'is-up' : 'is-down'
  return (
    <svg
      className={`kc-an-bull-path ${tone}`}
      width={BULL_PATH_WIDTH}
      height={H}
      viewBox={`0 0 ${BULL_PATH_WIDTH} ${H}`}
      role="img"
      aria-label={label}
    >
      <line className="kc-an-bull-path-zero" x1={PAD_X} x2={BULL_PATH_WIDTH - PAD_X} y1={y(0)} y2={y(0)} />
      <polyline points={line} />
      {values.map((value, at) =>
        limits[at] ? <circle key={at} className="kc-an-bull-path-limit" cx={x(at + 1)} cy={y(value)} r={1.75} /> : null,
      )}
    </svg>
  )
}
