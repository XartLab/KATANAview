// SPDX-License-Identifier: AGPL-3.0-only
// 竖柱图（按小时、按星期的盈亏）：类目在横轴，零线在中间，正的往上绿，负的往下红。图表包只有时间轴，做不了类目轴，所以自己用 SVG 画。
// 每根柱带 <title>（悬停看数），没有成交的类目是一根空位，不画柱。

export type ColumnItem = { id: string; label: string; value: number; text: string; trades: number }

const HEIGHT = 140
const TOP = 10
const BOTTOM = 22

export function ColumnBars({
  items,
  label,
  labelEvery = 1,
}: {
  items: readonly ColumnItem[]
  label: string
  /** 每几根柱标一个类目名（24 小时太密，每 3 个标一次）。 */
  labelEvery?: number
}) {
  const values = items.map((item) => item.value)
  const high = Math.max(0, ...values)
  const low = Math.min(0, ...values)
  const range = high - low || 1
  const plot = HEIGHT - TOP - BOTTOM
  const zero = TOP + (high / range) * plot
  const slot = 100 / items.length
  return (
    <div className="kc-jr-columns">
      <svg viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={label}>
        <line className="kc-jr-zero" x1="0" x2="100" y1={zero} y2={zero} vectorEffect="non-scaling-stroke" />
        {items.map((item, index) => {
          const height = (Math.abs(item.value) / range) * plot
          const x = index * slot + slot * 0.18
          return (
            <g key={item.id}>
              <title>{`${item.label}：${item.trades ? item.text : '没有成交'}`}</title>
              {item.trades > 0 && (
                <rect
                  className={item.value < 0 ? 'is-down' : 'is-up'}
                  x={x}
                  width={slot * 0.64}
                  y={item.value < 0 ? zero : zero - height}
                  height={Math.max(height, item.value === 0 ? 0.6 : 0)}
                />
              )}
            </g>
          )
        })}
      </svg>
      {/* 横轴的类目名用 HTML 摆在图下面（SVG 被拉伸时文字会变形）。 */}
      <div
        className="kc-jr-columns-axis"
        aria-hidden="true"
        style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}
      >
        {items.map((item, index) => (
          <span key={item.id}>{index % labelEvery === 0 ? item.label : ''}</span>
        ))}
      </div>
    </div>
  )
}
