// SPDX-License-Identifier: AGPL-3.0-only
import { movingAverage, type FormulaBar } from '../formula-model'

// 迷你日 K（#2733 选股公式的表格列与卡片）：蜡烛（实体加影线，等宽等距）、可选的 MA5 / 10 / 20 与量柱、最后一根（命中那天）的标记。
// 照复盘吧选股卡片（近 90 根日 K、MA5/10/20、量柱、起止日期，84x.cn/xg 2026-12-06 看）与 tick-stock-panel 表格行内的日 K 小图（screenshots/策略.png）；
// 画法是我们的：纯 SVG、viewBox 拉伸（线宽不随拉伸变，vector-effect），颜色只读 token（涨跌跟 data-updown，均线用 --series-*）。
// KatanaUI 的 MiniKCardGrid 只有蜡烛，没有均线、量柱与命中标记，所以这里自己画（列在 PR 的「应搬到 KatanaUI 的件」）。

const MA = [
  { n: 5, className: 'is-ma5' },
  { n: 10, className: 'is-ma10' },
  { n: 20, className: 'is-ma20' },
] as const
/** 量柱占整高的比例。依据：配置——复盘吧卡片的量柱约占图高的五分之一。 */
const VOLUME_SHARE = 0.22

export function MiniKline({
  bars,
  width,
  height,
  label,
  ma = false,
  volume = false,
  mark = true,
  className,
}: {
  bars: readonly FormulaBar[]
  /** viewBox 的宽高（像素）；外面用 CSS 定实际大小时按比例拉伸。 */
  width: number
  height: number
  /** 读屏名（整句，调用方按界面语言写）。 */
  label: string
  ma?: boolean
  volume?: boolean
  /** 标出最后一根（命中那天）。 */
  mark?: boolean
  className?: string
}) {
  if (bars.length < 2) return <span className={`kc-mk is-empty ${className ?? ''}`}>—</span>
  const priceHeight = volume ? height * (1 - VOLUME_SHARE) - 2 : height
  const lines = ma
    ? MA.map((item) => ({
        ...item,
        values: movingAverage(
          bars.map((bar) => bar.close),
          item.n,
        ),
      }))
    : []
  let lo = Infinity
  let hi = -Infinity
  for (const bar of bars) {
    lo = Math.min(lo, bar.low)
    hi = Math.max(hi, bar.high)
  }
  const span = hi - lo || hi || 1
  const y = (price: number) => 1 + ((hi - price) / span) * (priceHeight - 2)
  const step = width / bars.length
  const body = Math.max(1, step * 0.64)
  const maxVolume = Math.max(...bars.map((bar) => bar.volume)) || 1
  const last = bars.length - 1
  return (
    <svg
      className={`kc-mk ${className ?? ''}`}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      {mark && <rect className="kc-mk-mark" x={last * step} y={0} width={step} height={height} />}
      {bars.map((bar, at) => {
        const x = at * step + step / 2
        const tone = bar.close > bar.open ? 'up' : bar.close < bar.open ? 'down' : 'flat'
        const top = y(Math.max(bar.open, bar.close))
        return (
          <g key={at} className="kc-mk-candle" data-tone={tone}>
            <line x1={x} x2={x} y1={y(bar.high)} y2={y(bar.low)} vectorEffect="non-scaling-stroke" />
            <rect
              x={x - body / 2}
              y={top}
              width={body}
              height={Math.max(0.8, y(Math.min(bar.open, bar.close)) - top)}
            />
            {volume && (
              <rect
                className="kc-mk-volume"
                x={x - body / 2}
                y={height - (bar.volume / maxVolume) * height * VOLUME_SHARE}
                width={body}
                height={(bar.volume / maxVolume) * height * VOLUME_SHARE}
              />
            )}
          </g>
        )
      })}
      {lines.map((line) => {
        const points = line.values.flatMap((value, at) =>
          value === null ? [] : [`${(at * step + step / 2).toFixed(2)},${y(value).toFixed(2)}`],
        )
        return points.length > 1 ? (
          <polyline
            key={line.n}
            className={`kc-mk-ma ${line.className}`}
            points={points.join(' ')}
            vectorEffect="non-scaling-stroke"
          />
        ) : null
      })}
    </svg>
  )
}
