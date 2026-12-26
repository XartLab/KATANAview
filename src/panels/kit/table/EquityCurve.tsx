// SPDX-License-Identifier: AGPL-3.0-only
import { TimeMarks, type TimeZoneMode } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { intlLocale } from '../../../i18n/intl-locale'
import { DotMatrix } from '../../../ui/DotMatrix'
import '../../../styles/equity-curve.css'

// 组件卡 EquityCurve（design/katana-console 的 components/EquityCurve，2026-10-17 读）：净值曲线 + 镜像回撤，上下两个区、不是两个轴。
// 上区：权益线 2px series-1；下区：0 线以下的回撤面，点阵纹理填充（DotMatrix，不用实色）；末点 signal-orange + 发光，旁边只标最终值；
// 网格 chart-grid，轴文字 chart-axis；没有外边框；十字线 + LCD 式提示窗（序号时刻 / 权益 / 回撤）。
// 横轴是时间（照 TradingView Strategy Tester 的权益曲线，#725）：点按自己的时刻摆，间隔不同间距就不同；刻度用图表包的时间轴刻度（TimeMarks），
// 按调用方给的显示时区写。图表包只有一条价格轴，画不了两个区，所以这里自己画 SVG。
// 基准线（#2170）：points 之外可以再给几条对照曲线（买入持有、沪深 300），每条一个值数组、与 points 一一对应，null 是这一点没有值（起点之前），
// 线在 null 处断开；颜色走 series-2、series-3（--eq-ref-n），提示窗里按名字各写一行。
// 选一段（select）：点一个点选它所在的那段回撤，在图上拖一下框一段时间，Esc 清除；←→ 走点、Enter 选。选中的时间段用一条淡色带标出。
// 组件卡里这几样还没做：多策略、对数轴、首次出现的画线动效。

/** 图上选一段：range 是现在选着的时间段（含两头），null 是没选。点、框、清除都由宿主决定怎么算。 */
export type EquityCurveSelect = {
  range: { from: number; to: number } | null
  label: string
  onPick: (index: number) => void
  onBrush: (from: number, to: number) => void
  onClear: () => void
}

export type EquityCurvePoint = {
  /** 这一点的时刻（毫秒）：横轴按它摆。 */
  time: number
  equity: number
  /** 离此前高点的距离，≤ 0。 */
  drawdown: number
  /** 提示窗第一行（序号与时刻）。 */
  title: string
  /** 已按币种位数格式化的文字；组件不格式化数值。 */
  equityText: string
  drawdownText: string
}

/** 一条对照曲线：values 与 points 对齐（权益的单位）；texts 是提示窗里的写法。 */
export type EquityReference = {
  id: string
  name: string
  values: readonly (number | null)[]
  texts: readonly string[]
}

const HEIGHT = 208
const TOP = 10
const CHAR = 5.6
const DEFAULT_WIDTH = 560

const TICK_GAP = 56
// 刻度候选的取样间隔：整秒到整天，取「每 4px 不多于一个候选」的最小那档。候选每个都要按时区拆一次时间（Intl），
// 按像素封顶，一条曲线最多几百个，回放播放时跟着重画也不卡。整几小时、整天按 UTC 对齐，跨日刻度在非整点时区会偏几个像素。
const SAMPLE_STEPS = [1, 5, 15, 60, 300, 900, 3600, 3 * 3600, 6 * 3600, 12 * 3600, 86_400].map(
  (seconds) => seconds * 1000,
)
const SAMPLE_PX = 4

/** 第 time 时刻在横轴上的 x：起点到终点线性铺满 [left, left + plot]；只有一个时刻时放中间。 */
export function timeX(time: number, start: number, end: number, left: number, plot: number): number {
  return left + (end === start ? plot / 2 : ((time - start) / (end - start)) * plot)
}

/**
 * 横轴刻度：start..end 按整秒 / 整分 / 整点取样，交给图表包的 TimeMarks 挑（年 > 月 > 日 > 整点 > 分 > 秒，相邻至少隔 56px），
 * 写法跟图表的时间轴一样（跨日写日期，其余写 时:分）。
 */
export function timeTicks(
  start: number,
  end: number,
  plot: number,
  zone: TimeZoneMode,
): { time: number; label: string }[] {
  if (end <= start) return []
  const span = end - start
  const step = SAMPLE_STEPS.find((candidate) => span / candidate <= plot / SAMPLE_PX) ?? SAMPLE_STEPS.at(-1)!
  const samples: { time: number }[] = []
  for (let time = Math.ceil(start / step) * step; time <= end; time += step) samples.push({ time })
  if (samples.length === 0) return []
  const marks = new TimeMarks()
  marks.sync(samples, zone, '24', intlLocale())
  const pixelsPerSample = (plot * step) / span
  return marks.ticks(0, samples.length - 1, TICK_GAP / pixelsPerSample).map(({ time, label }) => ({ time, label }))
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
  zone,
  references = [],
  drawdownLegend,
  onInspectTime,
  readout,
  summary,
  actions,
  select,
}: {
  select?: EquityCurveSelect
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
  /** 横轴刻度按哪个时区写（显示时区，决策记录 0023）。 */
  zone: TimeZoneMode
  /** 对照曲线（买入持有、沪深 300）。 */
  references?: readonly EquityReference[]
  /** 宿主可在原图例位置切换回撤口径。 */
  drawdownLegend?: ReactNode
  /** 传选区内样本的原始时刻，离开图或卸载时收起来源图的定位。 */
  onInspectTime?: (time: number | null) => void
  readout?: (point: EquityCurvePoint, index: number) => ReactNode
  /** 选区摘要。悬停时原位切换为该时刻的读数。 */
  summary?: ReactNode
  actions?: ReactNode
}) {
  const host = useRef<SVGSVGElement>(null)
  const { t } = useLingui()
  const [width, setWidth] = useState(DEFAULT_WIDTH)
  const [height, setHeight] = useState(HEIGHT)
  const [hover, setHover] = useState<number | null>(null)
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const patternId = `eq-dots-${useId().replaceAll(':', '')}`

  const count = points.length
  const empty = count === 0
  const index = Math.min(hover ?? count - 1, count - 1)
  const shown = hover === null ? null : points[index]
  const time = shown?.time
  const inspecting = time !== undefined
  useEffect(() => {
    if (time !== undefined) onInspectTime?.(time)
  }, [onInspectTime, time])
  useEffect(() => {
    if (inspecting && onInspectTime) return () => onInspectTime(null)
  }, [inspecting, onInspectTime])

  useEffect(() => {
    const element = host.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width || !entry.contentRect.height) return
      setWidth(Math.floor(entry.contentRect.width))
      setHeight(Math.floor(entry.contentRect.height))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [empty])

  if (empty) return null
  const referenceValues = references.flatMap((reference) =>
    reference.values.filter((value): value is number => value !== null),
  )
  const equities = [...points.map((point) => point.equity), ...referenceValues]
  const lowest = Math.min(...equities)
  const highest = Math.max(...equities)
  // 一条平线（还没有盈亏）：上下各留一格，线画在中间
  const pad = highest === lowest ? Math.max(Math.abs(highest) * 0.001, 1) : (highest - lowest) * 0.1
  const low = lowest - pad
  const high = highest + pad
  // 小窗留出顶部标签、两区间隔和时间刻度，按原图 112:40 分给权益和回撤，不压扁刻度文字。
  const available = height - TOP - 16 - 30
  const drawdownHeight = Math.max(16, Math.round((available * 40) / (112 + 40)))
  const equityHeight = available - drawdownHeight
  const allTicks = valueTicks(low, high)
  const ticks = allTicks.filter((_, i) => i % Math.max(1, Math.ceil(((allTicks.length - 1) * 16) / equityHeight)) === 0)
  const deepest = Math.min(...points.map((point) => point.drawdown))
  const deepestPoint = points.find((point) => point.drawdown === deepest)!
  const last = points[count - 1]

  const left = Math.max(
    40,
    Math.max(...ticks.map((tick) => axis(tick).length), deepestPoint.drawdownText.length) * CHAR + 12,
  )
  const right = Math.max(56, last.equityText.length * 6.2 + 18)
  const plot = Math.max(40, width - left - right)
  const start = points[0].time
  const end = last.time
  const x = (index: number) => timeX(points[index].time, start, end, left, plot)
  const ticksX = timeTicks(start, end, plot, zone)
  const yEquity = (value: number) => TOP + (1 - (value - low) / (high - low)) * equityHeight
  const zero = TOP + equityHeight + 16
  const yDrawdown = (value: number) => (deepest === 0 ? zero : zero + (value / deepest) * drawdownHeight)
  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index)} ${yEquity(point.equity)}`).join(' ')
  // 对照线在 null 处断开：每一段从 M 起笔。
  const referencePath = (values: readonly (number | null)[]) => {
    let pen = 'M'
    return values
      .map((value, index) => {
        if (value === null || index >= count) {
          pen = 'M'
          return ''
        }
        const segment = `${pen}${x(index)} ${yEquity(value)}`
        pen = 'L'
        return segment
      })
      .join(' ')
  }
  const area =
    deepest === 0
      ? ''
      : `M${x(0)} ${zero} ${points.map((point, index) => `L${x(index)} ${yDrawdown(point.drawdown)}`).join(' ')} L${x(count - 1)} ${zero} Z`

  // 悬停取横向最近的点；同一时刻的几笔取最后那笔（它的权益是那一刻之后的）
  const plotX = (event: React.PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return left + ((event.clientX - box.left) / box.width) * plot
  }
  const nearestTo = (at: number) => {
    let nearest = 0
    for (let index = 1; index < count; index++)
      if (Math.abs(x(index) - at) <= Math.abs(x(nearest) - at)) nearest = index
    return nearest
  }
  const timeAt = (at: number) => start + (Math.min(Math.max(at, left), left + plot) - left) * ((end - start) / plot)
  const move = (event: React.PointerEvent<SVGRectElement>) => {
    const at = plotX(event)
    setHover(nearestTo(at))
    if (drag) setDrag({ ...drag, to: at })
  }
  // 拖过 BRUSH_PX 才算框选，没拖就是点
  const BRUSH_PX = 6
  const release = (event: React.PointerEvent<SVGRectElement>) => {
    if (!drag || !select) return
    const at = plotX(event)
    setDrag(null)
    if (Math.abs(at - drag.from) < BRUSH_PX) select.onPick(nearestTo(at))
    else select.onBrush(timeAt(Math.min(drag.from, at)), timeAt(Math.max(drag.from, at)))
  }
  const key = (event: React.KeyboardEvent<SVGRectElement>) => {
    if (!select) return
    const at = hover ?? count - 1
    const to = (next: number) => {
      event.preventDefault()
      setHover(Math.min(count - 1, Math.max(0, next)))
    }
    if (event.key === 'ArrowLeft') to(at - 1)
    else if (event.key === 'ArrowRight') to(at + 1)
    else if (event.key === 'Home') to(0)
    else if (event.key === 'End') to(count - 1)
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      select.onPick(at)
    } else if (event.key === 'Escape') select.onClear()
  }
  const band = drag
    ? { x1: Math.min(drag.from, drag.to), x2: Math.max(drag.from, drag.to) }
    : select?.range
      ? {
          x1: timeX(select.range.from, start, end, left, plot),
          x2: timeX(select.range.to, start, end, left, plot),
        }
      : null
  const shownX = hover === null ? 0 : x(index)

  return (
    <div className="k-eq" data-eq-width={width}>
      <div className="k-eq-legend">
        <h4 className="k-eq-title" title={hint}>
          {title}
        </h4>
        <span aria-hidden="true">
          <i className="k-eq-key-line" />
          {name}
        </span>
        {drawdownLegend ?? (
          <span aria-hidden="true">
            <i className="k-eq-key-dots" />
            {t`回撤`}
          </span>
        )}
        {references.map((reference, index) => (
          <span key={reference.id} data-reference={reference.id}>
            <i className={`k-eq-key-line k-eq-ref-${(index % 2) + 1}`} />
            {reference.name}
          </span>
        ))}
        {actions}
      </div>
      {readout && <div className="k-eq-readout">{!shown && summary ? summary : readout(points[index], index)}</div>}
      <svg ref={host} width="100%" height={HEIGHT} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
        <defs>
          <DotMatrix id={patternId} />
        </defs>
        <g className="k-eq-grid">
          {ticks.map((tick) => (
            <line key={tick} x1={left} x2={left + plot} y1={yEquity(tick)} y2={yEquity(tick)} />
          ))}
          <line x1={left} x2={left + plot} y1={zero} y2={zero} />
          {deepest !== 0 && <line x1={left} x2={left + plot} y1={zero + drawdownHeight} y2={zero + drawdownHeight} />}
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
            <text x={left - 6} y={zero + drawdownHeight + 3} textAnchor="end">
              {deepestPoint.drawdownText}
            </text>
          )}
          {ticksX.map((tick) => (
            <text key={tick.time} x={timeX(tick.time, start, end, left, plot)} y={height - 10} textAnchor="middle">
              {tick.label}
            </text>
          ))}
        </g>
        {band && (
          <rect
            className="k-eq-range"
            x={band.x1}
            y={TOP}
            width={Math.max(2, band.x2 - band.x1)}
            height={zero + drawdownHeight - TOP}
          />
        )}
        {area && <path className="k-eq-dd" d={area} fill={`url(#${patternId})`} />}
        {references.map((reference, index) => (
          <path
            key={reference.id}
            className={`k-eq-ref k-eq-ref-${(index % 2) + 1}`}
            data-reference={reference.id}
            d={referencePath(reference.values)}
          />
        ))}
        <path className="k-eq-line" d={line} />
        {shown && (
          <>
            <line className="k-eq-cross" x1={shownX} x2={shownX} y1={TOP} y2={zero + drawdownHeight} />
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
          height={zero + drawdownHeight - TOP}
          onPointerMove={move}
          onPointerLeave={() => {
            if (!drag) setHover(null)
          }}
          onPointerCancel={() => {
            setHover(null)
            setDrag(null)
          }}
          {...(select
            ? {
                tabIndex: 0,
                role: 'slider',
                'aria-label': select.label,
                'aria-valuemin': 1,
                'aria-valuemax': count,
                'aria-valuenow': index + 1,
                'aria-valuetext': `${points[index].title} ${points[index].equityText}`,
                onKeyDown: key,
                onFocus: () => setHover((current) => current ?? count - 1),
                onBlur: () => setHover(null),
                onPointerDown: (event: React.PointerEvent<SVGRectElement>) => {
                  event.currentTarget.setPointerCapture(event.pointerId)
                  const at = plotX(event)
                  setDrag({ from: at, to: at })
                },
                onPointerUp: release,
              }
            : {})}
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
            {t`回撤`} <b className="k-eq-tip-dd">{shown.drawdownText}</b>
          </div>
          {references.map((reference) => (
            <div key={reference.id}>
              {reference.name} <b>{reference.texts[index] ?? '—'}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
