// SPDX-License-Identifier: AGPL-3.0-only
import { TimeMarks, type TimeZoneMode } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { Settings } from 'lucide-react'
import { iconButtonClass } from '../../../ui/IconButton'
import { intlLocale } from '../../../i18n/intl-locale'
import '../../../styles/equity-curve.css'

// 组件卡 EquityCurve（design/katana-console 的 components/EquityCurve，2026-10-17 读）：净值曲线 + 镜像回撤，上下两个区、不是两个轴。
// 指定本金时，权益线与面积在本金处换色，底部只留一条回撤带。最深回撤的数字和日期放进提示窗。
// 网格 chart-grid，轴文字 chart-axis；没有外边框；十字线 + LCD 式提示窗（序号时刻 / 权益 / 回撤）。
// 横轴是时间（照 TradingView Strategy Tester 的权益曲线，#725）：点按自己的时刻摆，间隔不同间距就不同；刻度用图表包的时间轴刻度（TimeMarks），
// 按调用方给的显示时区写。图表包只有一条价格轴，画不了两个区，所以这里自己画 SVG。
// 基准线（#2170）：points 之外可以再给几条对照曲线（买入持有、沪深 300），每条一个值数组、与 points 一一对应，null 是这一点没有值（起点之前），
// 线在 null 处断开；颜色走 series-2、series-3（--eq-ref-n），提示窗里按名字各写一行。
// 选一段（select）：点一个点选它所在的那段回撤，在图上拖一下框一段时间，Esc 清除；←→ 走点、Enter 选。选中的时间段用一条淡色带标出。
// 类名一律 kc-eq：组件库（@katana-ui/react）也有一套 k-eq，同名会互相改样式（策略报告的净盈亏图曾因此被挤成一条窄带）。
// 纵轴贴着看得见的线（fitRange），不强行带 0；图例里每条对照线是个开关，关掉的不画、不撑大纵轴；baseline 是起始资金那条虚线。
// 组件卡里这几样还没做：多策略、对数轴、首次出现的画线动效。

/** 图上选一段：range 是现在选着的时间段（含两头），null 是没选。点、框、清除都由宿主决定怎么算。 */
export type EquityCurveSelect = {
  range: { from: number; to: number } | null
  label: string
  /** zone：点在上面的权益区还是下面的回撤区。 */
  onPick: (index: number, zone: 'equity' | 'drawdown') => void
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
const TOP = 6
// 权益区与回撤区之间、底下时间刻度各留多少（矮面板里图要一屏放下，不多留空）。
const GAP = 12
const AXIS = 22
const CHAR = 5.6
const DEFAULT_WIDTH = 560

const TICK_GAP = 56
// 刻度候选的取样间隔：整秒到整天，取「每 4px 不多于一个候选」的最小那档。候选每个都要按时区拆一次时间（Intl），
// 按像素封顶，一条曲线最多几百个，回放播放时跟着重画也不卡。整几小时、整天按 UTC 对齐，跨日刻度在非整点时区会偏几个像素。
const SAMPLE_STEPS = [1, 5, 15, 60, 300, 900, 3600, 3 * 3600, 6 * 3600, 12 * 3600, 86_400].map(
  (seconds) => seconds * 1000,
)
const SAMPLE_PX = 4

/** 纵轴范围：只包住这些数，上下各留一成；一条平线上下各留一格。 */
export function fitRange(values: readonly number[]): { low: number; high: number } {
  const lowest = Math.min(...values)
  const highest = Math.max(...values)
  const pad = highest === lowest ? Math.max(Math.abs(highest) * 0.001, 1) : (highest - lowest) * 0.1
  return { low: lowest - pad, high: highest + pad }
}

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

function tradingTicks(points: readonly EquityCurvePoint[], plot: number, zone: TimeZoneMode) {
  const marks = new TimeMarks()
  marks.sync(points, zone, '24', intlLocale())
  return marks.ticks(0, points.length - 1, (TICK_GAP * Math.max(1, points.length - 1)) / plot)
}
export function EquityCurve({
  points,
  title,
  hint,
  name,
  axis,
  label,
  zone,
  tradingTime = false,
  references = [],
  settings,
  onInspectTime,
  readout,
  summary,
  actions,
  select,
  baseline,
  drawdownNote,
  defaultHidden = [],
}: {
  /** 起始资金这类参考值：在纵轴范围里才画一条虚线，不撑大范围。 */
  baseline?: { value: number; label: string }
  /** 最深回撤的数字和起止日期。 */
  drawdownNote?: string
  /** 一开始就关掉的对照线 id。 */
  defaultHidden?: readonly string[]
  tradingTime?: boolean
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
  /** 提供设置时，仅指定的对照开关留在读数行。 */
  settings?: { label: string; primary: string; controls: ReactNode }
  /** 传选区内样本的原始时刻，离开图或卸载时收起来源图的定位。 */
  onInspectTime?: (time: number | null) => void
  readout?: (point: EquityCurvePoint, index: number) => ReactNode
  /** 选区摘要。悬停时原位切换为该时刻的读数。 */
  summary?: ReactNode
  actions?: ReactNode
}) {
  const host = useRef<SVGSVGElement>(null)
  const gradient = useId()
  const { t } = useLingui()
  const [width, setWidth] = useState(DEFAULT_WIDTH)
  const [height, setHeight] = useState(HEIGHT)
  const [hover, setHover] = useState<number | null>(null)
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const [hidden, setHidden] = useState<readonly string[]>(defaultHidden)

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
  const shownReferences = references.filter((reference) => !hidden.includes(reference.id))
  const referenceValues = shownReferences.flatMap((reference) =>
    reference.values.slice(0, count).filter((value): value is number => value !== null && Number.isFinite(value)),
  )
  const { low, high } = fitRange([...points.map((point) => point.equity), ...referenceValues])
  // 两个回撤刻度至少相隔一行字。
  const available = height - TOP - GAP - AXIS
  const drawdownHeight = Math.max(16, Math.round(available * (baseline ? 0.1 : 0.34)))
  const equityHeight = available - drawdownHeight
  const allTicks = valueTicks(low, high)
  const ticks = allTicks.filter((_, i) => i % Math.max(1, Math.ceil(((allTicks.length - 1) * 16) / equityHeight)) === 0)
  const deepest = Math.min(...points.map((point) => point.drawdown))
  const deepestIndex = points.findIndex((point) => point.drawdown === deepest)
  const deepestPoint = points[deepestIndex]!
  const last = points[count - 1]

  const left = Math.max(
    40,
    Math.max(...ticks.map((tick) => axis(tick).length), deepestPoint.drawdownText.length) * CHAR + 12,
  )
  const right = Math.max(56, last.equityText.length * 6.2 + 18)
  const plot = Math.max(40, width - left - right)
  const start = points[0].time
  const end = last.time
  const x = (index: number) =>
    tradingTime ? timeX(index, 0, count - 1, left, plot) : timeX(points[index].time, start, end, left, plot)
  const slots = new Map(points.map((p, i) => [p.time, i]))
  const coordinate = (t: number) => (tradingTime && slots.has(t) ? x(slots.get(t)!) : timeX(t, start, end, left, plot))
  const ticksX = tradingTime ? tradingTicks(points, plot, zone) : timeTicks(start, end, plot, zone)
  const yEquity = (value: number) => TOP + (1 - (value - low) / (high - low)) * equityHeight
  const zero = TOP + equityHeight + GAP
  const yDrawdown = (value: number) => (deepest === 0 ? zero : zero + (value / deepest) * drawdownHeight)
  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index)} ${yEquity(point.equity)}`).join(' ')
  const split = baseline ? Math.max(0, Math.min(1, (high - baseline.value) / (high - low))) : 0
  const baseY = TOP + split * equityHeight
  const ink = baseline ? `url(#${gradient})` : undefined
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
  const timeAt = (at: number) =>
    tradingTime
      ? points[nearestTo(at)].time
      : start + (Math.min(Math.max(at, left), left + plot) - left) * ((end - start) / plot)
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
    const top = host.current?.getBoundingClientRect().top ?? 0
    if (Math.abs(at - drag.from) < BRUSH_PX)
      select.onPick(nearestTo(at), event.clientY - top > zero - 8 ? 'drawdown' : 'equity')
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
      select.onPick(at, 'equity')
    } else if (event.key === 'Escape') select.onClear()
  }
  const band = drag
    ? { x1: Math.min(drag.from, drag.to), x2: Math.max(drag.from, drag.to) }
    : select?.range
      ? {
          x1: coordinate(select.range.from),
          x2: coordinate(select.range.to),
        }
      : null
  const shownX = hover === null ? 0 : x(index)
  const toggle = (reference: EquityReference, index: number) => {
    const shownNow = !hidden.includes(reference.id)
    return (
      <span key={reference.id} data-reference={reference.id} data-hidden={shownNow ? undefined : 'true'}>
        <button
          type="button"
          className="kc-eq-toggle"
          data-reference-toggle={reference.id}
          aria-pressed={shownNow}
          title={shownNow ? t`点一下隐藏这条线` : t`点一下显示这条线`}
          onClick={() => setHidden(shownNow ? [...hidden, reference.id] : hidden.filter((id) => id !== reference.id))}
        >
          <i className={`kc-eq-key-line kc-eq-ref-${(index % 2) + 1}`} />
          {reference.name}
        </button>
      </span>
    )
  }

  return (
    <div className="kc-eq" data-eq-width={width}>
      <div className="kc-eq-legend">
        <h4 className="kc-eq-title" title={hint}>
          {title}
        </h4>
        <span aria-hidden="true">
          <i className="kc-eq-key-line" />
          {name}
        </span>
        {settings ? (
          <>
            {readout && (
              <div className="kc-eq-readout">{!shown && summary ? summary : readout(points[index], index)}</div>
            )}
            {references.map((ref, i) => ref.id === settings.primary && toggle(ref, i))}
            <Popover>
              <PopoverTrigger className={iconButtonClass()} aria-label={settings.label} title={settings.label}>
                <Settings size={14} />
              </PopoverTrigger>
              <PopoverContent
                appearance={{ variant: 'menu' }}
                align="end"
                className="kc-eq-settings"
                aria-label={settings.label}
              >
                {settings.controls}
                {references.map((ref, i) => ref.id !== settings.primary && toggle(ref, i))}
              </PopoverContent>
            </Popover>
          </>
        ) : (
          <>
            <span aria-hidden="true">
              <i className="kc-eq-key-dots" />
              {t`回撤`}
            </span>
            {references.map(toggle)}
          </>
        )}
        {actions}
      </div>
      <svg ref={host} width="100%" height={HEIGHT} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
        <g className="kc-eq-grid">
          {ticks.map((tick) => (
            <line key={tick} x1={left} x2={left + plot} y1={yEquity(tick)} y2={yEquity(tick)} />
          ))}
          <line x1={left} x2={left + plot} y1={zero} y2={zero} />
          {baseline && baseline.value > low && baseline.value < high && (
            <line
              className="kc-eq-base"
              x1={left}
              x2={left + plot}
              y1={yEquity(baseline.value)}
              y2={yEquity(baseline.value)}
            >
              <title>{baseline.label}</title>
            </line>
          )}
          {deepest !== 0 && <line x1={left} x2={left + plot} y1={zero + drawdownHeight} y2={zero + drawdownHeight} />}
        </g>
        <g className="kc-eq-axis">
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
            <text key={tick.time} x={coordinate(tick.time)} y={height - 10} textAnchor="middle">
              {tick.label}
            </text>
          ))}
        </g>
        {band && (
          <rect
            className="kc-eq-range"
            x={band.x1}
            y={TOP}
            width={Math.max(2, band.x2 - band.x1)}
            height={zero + drawdownHeight - TOP}
          />
        )}
        {area && <path className="kc-eq-dd" d={area} />}
        {baseline && (
          <>
            <defs>
              <linearGradient
                id={gradient}
                gradientUnits="userSpaceOnUse"
                x1="0"
                x2="0"
                y1={TOP}
                y2={TOP + equityHeight}
              >
                <stop offset={split} stopColor="var(--pnl-up)" />
                <stop offset={split} stopColor="var(--pnl-down)" />
              </linearGradient>
            </defs>
            <path fill={ink} fillOpacity={0.14} d={`${line} L${x(count - 1)} ${baseY} L${x(0)} ${baseY} Z`} />
          </>
        )}
        {shownReferences.map((reference) => (
          <path
            key={reference.id}
            className={`kc-eq-ref kc-eq-ref-${(references.indexOf(reference) % 2) + 1}`}
            data-reference={reference.id}
            d={referencePath(reference.values)}
          />
        ))}
        {drawdownNote && deepest !== 0 && (
          <circle className="kc-eq-dd-dot" cx={x(deepestIndex)} cy={yDrawdown(deepest)} r={3} />
        )}
        <path className="kc-eq-line" style={{ stroke: ink }} d={line} />
        {shown && (
          <>
            <line className="kc-eq-cross" x1={shownX} x2={shownX} y1={TOP} y2={zero + drawdownHeight} />
            <circle className="kc-eq-dot" cx={shownX} cy={yEquity(shown.equity)} r={4} />
          </>
        )}
        <circle className="kc-eq-end" cx={x(count - 1)} cy={yEquity(last.equity)} r={4} />
        <text className="kc-eq-end-label" x={x(count - 1) + 10} y={yEquity(last.equity) + 3}>
          {last.equityText}
        </text>
        <rect
          className="kc-eq-hit"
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
          className="kc-eq-tip"
          role="status"
          style={shownX > width * 0.6 ? { right: width - shownX + 12 } : { left: shownX + 12 }}
        >
          <div className="kc-eq-tip-title">{shown.title}</div>
          <div>
            {name} <b>{shown.equityText}</b>
          </div>
          <div>
            {t`回撤`} <b className="kc-eq-tip-dd">{shown.drawdownText}</b>
          </div>
          {drawdownNote && deepest !== 0 && <div className="kc-eq-dd-note">{drawdownNote}</div>}
          {shownReferences.map((reference) => (
            <div key={reference.id}>
              {reference.name} <b>{reference.texts[index] ?? '—'}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
