// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useRef, useState } from 'react'
import { DotMatrix } from '../../ui/DotMatrix'
import '../../styles/equity-curve.css'

// 组件卡 EquityCurve（design/katana-console 的 components/EquityCurve，2026-10-17 读）：净值曲线 + 镜像回撤，上下两个区、不是两个轴。
// 上区：权益线 2px series-1；下区：0 线以下的回撤面，点阵纹理填充（DotMatrix，不用实色）；末点 signal-orange + 发光，旁边只标最终值；
// 网格 chart-grid，轴文字 chart-axis；没有外边框；十字线 + LCD 式提示窗（序号时刻 / 权益 / 回撤）。
// 横轴是点的序号（回放交易：第几笔平仓），调用方给的点是等间隔排的，组件不做重采样。图表包只有一条价格轴，画不了两个区，所以这里自己画 SVG。
// 组件卡里这几样还没做：基准线（没有基准数据）、多策略、刷选、对数轴、首次出现的画线动效。

export type EquityCurvePoint = {
  equity: number
  /** 离此前高点的距离，≤ 0。 */
  drawdown: number
  /** 提示窗第一行（序号与时刻）。 */
  title: string
  /** 已按币种位数格式化的文字；组件不格式化数值。 */
  equityText: string
  drawdownText: string
}

const HEIGHT = 208
const TOP = 10
const EQUITY_HEIGHT = 112
const DRAWDOWN_TOP = TOP + EQUITY_HEIGHT + 16
const DRAWDOWN_HEIGHT = 40
const AXIS_BASELINE = DRAWDOWN_TOP + DRAWDOWN_HEIGHT + 20
const CHAR = 5.6
const DEFAULT_WIDTH = 560

/** 横轴刻度：序号 0..last，间隔取 1、2、5、10、20、50…，相邻刻度至少隔 56px。 */
export function indexTicks(count: number, plotWidth: number): number[] {
  if (count < 2) return [0]
  const gap = plotWidth / (count - 1)
  const need = Math.max(1, Math.ceil(56 / gap))
  const magnitude = 10 ** Math.floor(Math.log10(need))
  const step = [1, 2, 5, 10].map((unit) => unit * magnitude).find((candidate) => candidate >= need) ?? need
  const ticks: number[] = []
  for (let index = 0; index < count; index += step) ticks.push(index)
  return ticks
}

/** 纵轴刻度：落在 [low, high] 里的整齐数（1、2、5 × 10^k），最多 5 条。 */
export function valueTicks(low: number, high: number): number[] {
  const raw = (high - low) / 4
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((unit) => unit * magnitude).find((candidate) => candidate >= raw) ?? raw
  const ticks: number[] = []
  for (let value = Math.ceil(low / step) * step; value <= high + step * 1e-9; value += step)
    ticks.push(Number(value.toPrecision(12)))
  return ticks
}

export function EquityCurve({
  points,
  title,
  hint,
  name,
  axis,
  label,
}: {
  points: readonly EquityCurvePoint[]
  /** 标题：一行只写名字，后面跟图例（组件卡 EquityCurve）。 */
  title: string
  /** 口径与读法，放在标题的悬停提示里，不占一行。 */
  hint?: string
  /** 上区那条线叫什么（提示窗里写：权益 / 净盈亏）。 */
  name: string
  /** 纵轴刻度的写法（按币种位数）。 */
  axis: (value: number) => string
  label: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(DEFAULT_WIDTH)
  const [hover, setHover] = useState<number | null>(null)
  const patternId = `eq-dots-${useId().replaceAll(':', '')}`

  useEffect(() => {
    const element = host.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.floor(entry.contentRect.width))))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const count = points.length
  if (count === 0) return null
  const equities = points.map((point) => point.equity)
  const lowest = Math.min(...equities)
  const highest = Math.max(...equities)
  // 一条平线（还没有盈亏）：上下各留一格，线画在中间
  const pad = highest === lowest ? Math.max(Math.abs(highest) * 0.001, 1) : (highest - lowest) * 0.1
  const low = lowest - pad
  const high = highest + pad
  const ticks = valueTicks(low, high)
  const deepest = Math.min(...points.map((point) => point.drawdown))
  const deepestPoint = points.find((point) => point.drawdown === deepest)!
  const last = points[count - 1]

  const left = Math.max(
    40,
    Math.max(...ticks.map((tick) => axis(tick).length), deepestPoint.drawdownText.length) * CHAR + 12,
  )
  const right = Math.max(56, last.equityText.length * 6.2 + 18)
  const plot = Math.max(40, width - left - right)
  const x = (index: number) => left + (count === 1 ? plot / 2 : (index / (count - 1)) * plot)
  const yEquity = (value: number) => TOP + (1 - (value - low) / (high - low)) * EQUITY_HEIGHT
  const zero = DRAWDOWN_TOP
  const yDrawdown = (value: number) => (deepest === 0 ? zero : zero + (value / deepest) * DRAWDOWN_HEIGHT)
  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index)} ${yEquity(point.equity)}`).join(' ')
  const area =
    deepest === 0
      ? ''
      : `M${x(0)} ${zero} ${points.map((point, index) => `L${x(index)} ${yDrawdown(point.drawdown)}`).join(' ')} L${x(count - 1)} ${zero} Z`

  const move = (event: React.PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientX - box.left) / box.width
    setHover(Math.min(count - 1, Math.max(0, Math.round(ratio * (count - 1)))))
  }
  const shown = hover === null ? null : points[Math.min(hover, count - 1)]
  const shownX = hover === null ? 0 : x(Math.min(hover, count - 1))

  return (
    <div ref={host} className="k-eq" data-eq-width={width}>
      <div className="k-eq-legend">
        <h4 className="k-eq-title" title={hint}>
          {title}
        </h4>
        <span aria-hidden="true">
          <i className="k-eq-key-line" />
          {name}
        </span>
        <span aria-hidden="true">
          <i className="k-eq-key-dots" />
          回撤
        </span>
      </div>
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={label}>
        <defs>
          <DotMatrix id={patternId} />
        </defs>
        <g className="k-eq-grid">
          {ticks.map((tick) => (
            <line key={tick} x1={left} x2={left + plot} y1={yEquity(tick)} y2={yEquity(tick)} />
          ))}
          <line x1={left} x2={left + plot} y1={zero} y2={zero} />
          {deepest !== 0 && <line x1={left} x2={left + plot} y1={zero + DRAWDOWN_HEIGHT} y2={zero + DRAWDOWN_HEIGHT} />}
        </g>
        <g className="k-eq-axis">
          {ticks.map((tick) => (
            <text key={tick} x={left - 6} y={yEquity(tick) + 3} textAnchor="end">
              {axis(tick)}
            </text>
          ))}
          <text x={left - 6} y={zero + 3} textAnchor="end">
            0
          </text>
          {deepest !== 0 && (
            <text x={left - 6} y={zero + DRAWDOWN_HEIGHT + 3} textAnchor="end">
              {deepestPoint.drawdownText}
            </text>
          )}
          {indexTicks(count, plot).map((index) => (
            <text key={index} x={x(index)} y={AXIS_BASELINE} textAnchor="middle">
              {index}
            </text>
          ))}
        </g>
        {area && <path className="k-eq-dd" d={area} fill={`url(#${patternId})`} />}
        <path className="k-eq-line" d={line} />
        {shown && (
          <>
            <line className="k-eq-cross" x1={shownX} x2={shownX} y1={TOP} y2={zero + DRAWDOWN_HEIGHT} />
            <circle className="k-eq-dot" cx={shownX} cy={yEquity(shown.equity)} r={4} />
          </>
        )}
        <circle className="k-eq-end" cx={x(count - 1)} cy={yEquity(last.equity)} r={4} />
        <text className="k-eq-end-label" x={x(count - 1) + 10} y={yEquity(last.equity) + 3}>
          {last.equityText}
        </text>
        <rect
          className="k-eq-hit"
          x={left}
          y={TOP}
          width={plot}
          height={zero + DRAWDOWN_HEIGHT - TOP}
          onPointerMove={move}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      {shown && (
        <div
          className="k-eq-tip"
          role="status"
          style={shownX > width * 0.6 ? { right: width - shownX + 12 } : { left: shownX + 12 }}
        >
          <div className="k-eq-tip-title">{shown.title}</div>
          <div>
            {name} <b>{shown.equityText}</b>
          </div>
          <div>
            回撤 <b className="k-eq-tip-dd">{shown.drawdownText}</b>
          </div>
        </div>
      )}
    </div>
  )
}
