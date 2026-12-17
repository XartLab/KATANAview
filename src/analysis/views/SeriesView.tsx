// SPDX-License-Identifier: AGPL-3.0-only
import { RegimeStrip, type RegimeSegment, type RegimeState } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useId, useRef, useState, type PointerEvent } from 'react'
import { formatValue, type ValueFormat } from '../format'
import { type Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { pointPosition, stackEvents, EVENT_LANES, type SeriesEvent } from './series-events'
import { pointIndex } from './series-axis'
import { missingSpans, valueRuns } from './series-runs'

const W = 400
const H = 120
/** 最多画几条：再多就看不清了，也用完了系列色。 */
export const MAX_SERIES = 6

export type SeriesLine = { label: string; kind: 'line' | 'bar' | 'area'; values: readonly (number | null)[] }

/** 横轴下的状态带：段的单位是行号（行 i 占 [i − 0.5, i + 0.5)），跟第 i 个点或第 i 根柱对齐。 */
export type SeriesRegimes = { segments: readonly RegimeSegment[]; states: readonly RegimeState[]; label: string }

/**
 * 序列图（#443）：按时间画一条或几条同单位的线或柱，只有一个纵轴（不同单位分开画，不做双纵轴）。
 * 纵轴写最大、最小（跨 0 时画一条 0 线），横轴写头尾两点的字，下面是图例；颜色用系列色 token。
 * 百分比（带正负的涨跌幅）不用系列色：0 线以上用涨色、以下用跌色，跟着「设置 › 外观 › 涨跌颜色」走。
 * 缺档的日子（每条序列都没有值）画浅色竖带；悬停读那一点每条序列的值，缺档的写「这天没有数据」。每条线的最后一个值与前后都缺的单独一点画成带底色描边的点。
 */
export function SeriesView({
  label,
  labels,
  series,
  format = 'number',
  regimes,
  events,
  eventsOutside = 0,
  reason,
}: {
  label?: string
  /** 横轴每一点的字（日子或时刻，已按显示时区写好）。 */
  labels: readonly string[]
  series: readonly SeriesLine[]
  format?: ValueFormat
  /** 横轴下的状态带（KatanaUI 的 RegimeStrip，#2192）：跟序列共用横轴，下面是状态的图例；没有段就不画。 */
  regimes?: SeriesRegimes
  /** 事件旗（#2423）：每个事件落在横轴一点上，图上方立旗、虚线连到那一点的线上；多了叠起来，悬停展开，点一条做它的事。 */
  events?: readonly SeriesEvent[]
  /** 有几个事件落在这张图的时间以外（没画）：写在图下面，不悄悄丢。 */
  eventsOutside?: number
  reason?: string | Problem | null
}) {
  const { t } = useLingui()
  const [hover, setHover] = useState<number | null>(null)
  const plotRef = useRef<SVGSVGElement>(null)
  const clip = useId().replace(/[^\w-]/g, '')
  const numbers = series.flatMap((line) => line.values.filter((value): value is number => value !== null))
  const bars = series.filter((line) => line.kind === 'bar')
  const hasBars = bars.length > 0
  const lo = Math.min(...numbers, ...(hasBars ? [0] : []))
  const hi = Math.max(...numbers, ...(hasBars ? [0] : []))
  const span = hi - lo || 1
  const n = labels.length
  const y = (value: number) => H - ((value - lo) / span) * H
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * W : W / 2)
  const slot = W / Math.max(1, n)
  /** 第 i 点的横坐标：有柱时是那一格的中心，只有线时是折线的点。 */
  const at = (i: number) => pointPosition(i, n, hasBars) * W
  const zero = lo < 0 && hi > 0 ? y(0) : null
  // 带正负的涨跌幅按涨跌上色；0 线（不跨 0 时是离 0 近的那条边）以上涨色、以下跌色。
  const signed = format === 'percent'
  const zeroAt = y(Math.min(hi, Math.max(lo, 0)))
  const sideOf = (value: number) => (value > 0 ? 'is-up' : value < 0 ? 'is-down' : '')
  const flags = events ? stackEvents(events, n, hasBars) : []
  const legend = (
    <ul className="kc-an-series-legend">
      {series.map((line, s) => (
        <li
          key={line.label}
          className={
            signed && line.kind !== 'bar' ? `is-s${(s % MAX_SERIES) + 1} is-signed` : `is-s${(s % MAX_SERIES) + 1}`
          }
        >
          {line.label}
        </li>
      ))}
    </ul>
  )
  if (n === 0 || numbers.length === 0)
    return (
      <figure className="kc-an-chart">
        {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
        <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : '—'}</p>
      </figure>
    )
  /** 虚线连到哪：第一条线或面积在那一点的高度（占纵轴的几分之几）；那一点没有值就连到底。 */
  const anchor = (index: number) => {
    const value = series.find((line) => line.kind !== 'bar')?.values[index]
    return typeof value === 'number' ? (value - lo) / span : 0
  }
  const gaps = missingSpans(
    series.map((line) => line.values),
    n,
  )
  const step = hasBars ? slot : n > 1 ? W / (n - 1) : W
  const hoverGap = hover !== null && gaps.some(([from, to]) => hover >= from && hover <= to)
  const hoverAt = hover === null ? null : pointPosition(hover, n, hasBars)
  const track = (event: PointerEvent<HTMLDivElement>) => {
    const box = plotRef.current?.getBoundingClientRect()
    // 指在旗上时让旗自己的展开列表说话，不再盖一张读数卡。
    if (!box || box.width === 0 || (event.target as Element).closest('.kc-an-series-flag')) return setHover(null)
    setHover(pointIndex((event.clientX - box.left) / box.width, n, hasBars))
  }
  /** 一点（单独的一天、最后一个值）：零长折线配圆头，图按比例拉伸也不会被压扁；先画一圈底色再画点，压在线和别的点上也分得开。 */
  const dot = (key: string, cx: number, cy: number, className: string) => {
    const points = `${cx.toFixed(2)},${cy.toFixed(2)} ${cx.toFixed(2)},${cy.toFixed(2)}`
    return (
      <g key={key}>
        <polyline className="kc-an-series-halo" points={points} />
        <polyline className={`${className} kc-an-series-dot`} points={points} />
      </g>
    )
  }
  return (
    <figure className={flags.length > 0 ? 'kc-an-chart kc-an-series has-events' : 'kc-an-chart kc-an-series'}>
      {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
      <div className="kc-an-series-plot">
        <div className="kc-an-series-axis" aria-hidden="true">
          <span>{formatValue(hi, format, { signed: false }).text}</span>
          <span>{formatValue(lo, format, { signed: false }).text}</span>
        </div>
        <div className="kc-an-series-canvas" onPointerMove={track} onPointerLeave={() => setHover(null)}>
          <svg ref={plotRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
            {signed && (
              <defs>
                <clipPath id={`${clip}-up`}>
                  <rect x={-W} y={-H} width={W * 3} height={H + zeroAt} />
                </clipPath>
                <clipPath id={`${clip}-down`}>
                  <rect x={-W} y={zeroAt} width={W * 3} height={H * 2} />
                </clipPath>
              </defs>
            )}
            {gaps.map(([from, to]) => {
              const left = Math.max(0, at(from) - step / 2)
              const right = Math.min(W, at(to) + step / 2)
              return (
                <g key={from} className="kc-an-series-gap">
                  <rect x={left} y={0} width={right - left} height={H} />
                  <line x1={left} x2={right} y1={H} y2={H} />
                </g>
              )
            })}
            {zero !== null && <line className="kc-an-series-zero" x1={0} x2={W} y1={zero} y2={zero} />}
            {series.map((line, s) => {
              const tone = `is-s${(s % MAX_SERIES) + 1}`
              if (line.kind === 'bar') {
                const index = bars.indexOf(line)
                const width = (slot * 0.7) / bars.length
                const bottom = y(Math.max(lo, 0))
                const boxes = line.values.flatMap((value, i) =>
                  value === null
                    ? []
                    : [
                        {
                          i,
                          side: signed ? sideOf(value) : '',
                          x: i * slot + slot * 0.15 + index * width,
                          top: Math.min(y(value), bottom),
                          height: Math.abs(y(value) - bottom),
                        },
                      ],
                )
                return (
                  <g key={line.label} className={tone}>
                    {boxes.map((box) => (
                      <rect
                        key={box.i}
                        className={box.side || undefined}
                        x={box.x}
                        y={box.top}
                        width={Math.max(0.5, width)}
                        height={box.height}
                      />
                    ))}
                  </g>
                )
              }
              // 缺的点不插值：按连续有值的点分段（valueRuns），每段各画折线与面积，缺口两侧不连、不填色；单独一点画成一个点。
              const runs = valueRuns(line.values).map((run) =>
                run.map((i) => ({ i, x: x(i), y: y(line.values[i] as number) })),
              )
              const pointsOf = (dots: readonly { x: number; y: number }[]) =>
                dots.map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ')
              // 面积填到 0 线（跨 0 时）或图底；涨跌幅填到 0（全在 0 以下时是图顶）。
              const base = signed ? zeroAt : (zero ?? H)
              /** 涨跌幅的线与面积画两遍，各裁到 0 线以上、以下，分别上涨色、跌色。 */
              const sides = signed
                ? [
                    { className: 'is-up', clipPath: `url(#${clip}-up)` },
                    { className: 'is-down', clipPath: `url(#${clip}-down)` },
                  ]
                : [{ className: tone, clipPath: undefined }]
              // 最后一个值（最右端那天）画成点；它前后都缺时已经是单独一点，不重画。
              const lastRun = runs.at(-1)
              const last = lastRun && lastRun.length > 1 ? lastRun.at(-1) : undefined
              return (
                <g key={line.label} className={tone}>
                  {runs.map((points) => {
                    const first = points[0]!
                    const end = points.at(-1)!
                    if (points.length === 1) return null
                    const text = pointsOf(points)
                    return (
                      <g key={first.x}>
                        {sides.map((side) => (
                          <g key={side.className} className={side.className} clipPath={side.clipPath}>
                            {line.kind === 'area' && (
                              <polygon
                                className="kc-an-series-area"
                                points={`${first.x.toFixed(2)},${base.toFixed(2)} ${text} ${end.x.toFixed(2)},${base.toFixed(2)}`}
                              />
                            )}
                            <polyline className={side.className} points={text} />
                          </g>
                        ))}
                      </g>
                    )
                  })}
                  {runs
                    .filter((points) => points.length === 1)
                    .map(([point]) =>
                      dot(
                        `one-${point!.i}`,
                        point!.x,
                        point!.y,
                        signed ? sideOf(line.values[point!.i] as number) || tone : tone,
                      ),
                    )}
                  {last && dot('last', last.x, last.y, signed ? sideOf(line.values[last.i] as number) || tone : tone)}
                  {hover !== null &&
                    typeof line.values[hover] === 'number' &&
                    dot(
                      'hover',
                      x(hover),
                      y(line.values[hover] as number),
                      signed ? sideOf(line.values[hover] as number) || tone : tone,
                    )}
                </g>
              )
            })}
            {hoverAt !== null && (
              <line className="kc-an-series-guide" x1={hoverAt * W} x2={hoverAt * W} y1={0} y2={H} />
            )}
          </svg>
          {flags.length > 0 && (
            <div className="kc-an-series-events">
              {flags.map((flag) => {
                const place = pointPosition(flag.index, n, hasBars)
                const [first] = flag.events
                const more = flag.events.length - 1
                return (
                  <div
                    key={`${flag.index}-${first?.label}`}
                    className={`kc-an-series-flag${place > 0.6 ? ' is-end' : ''}`}
                    style={{ left: `${(place * 100).toFixed(2)}%`, top: `${flag.lane * 18}px` }}
                    role="group"
                    aria-label={t`${labels[flag.index] ?? ''} 共 ${flag.events.length} 条`}
                  >
                    <span
                      className="kc-an-series-stem"
                      style={{
                        top: `${(flag.lane + 1) * 18}px`,
                        bottom: `calc(${(1 - anchor(flag.index)).toFixed(4)} * (100% - ${EVENT_LANES * 18 + 2}px))`,
                      }}
                      aria-hidden="true"
                    />
                    <FlagLabel event={first} at={labels[flag.index] ?? ''} more={more} />
                    <ul className="kc-an-series-stack">
                      {flag.events.map((event, i) => (
                        <li key={i}>
                          <FlagLabel event={event} at={labels[event.index] ?? ''} list />
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              })}
            </div>
          )}
          {hover !== null && hoverAt !== null && (
            <div
              className={`kc-an-series-tip${hoverAt > 0.6 ? ' is-end' : ''}`}
              style={{ left: `${(hoverAt * 100).toFixed(2)}%` }}
              aria-hidden="true"
            >
              <span className="kc-an-series-tip-at">{labels[hover]}</span>
              {hoverGap ? (
                <span className="kc-an-series-tip-gap">{t`这天没有数据`}</span>
              ) : (
                series.map((line, s) => {
                  const value = line.values[hover]
                  const text = formatValue(value, format, {
                    digits: format === 'number' && typeof value === 'number' && Number.isInteger(value) ? 0 : undefined,
                  })
                  return (
                    <span key={line.label} className={`kc-an-series-tip-row is-s${(s % MAX_SERIES) + 1}`}>
                      <span className="kc-an-series-tip-name">{line.label}</span>
                      <span className={`kc-an-series-tip-value${text.tone ? ` is-${text.tone}` : ''}`}>
                        {text.text}
                      </span>
                    </span>
                  )
                })
              )}
            </div>
          )}
        </div>
        <span />
        <div className="kc-an-hist-axis" aria-hidden="true">
          <span>{labels[0]}</span>
          <span>{labels[n - 1]}</span>
        </div>
        {regimes && regimes.segments.length > 0 && (
          <>
            <span />
            <RegimeStrip
              segments={regimes.segments}
              states={regimes.states}
              // 跟上面的图同一套横坐标：有柱时第 i 根柱的中心在 (i + 0.5) / n（行 i 正好占第 i 格）；
              // 只有线时第 i 个点在 i / (n − 1)。只有一个点时它画在正中，那一行占满整条带（按一格算，
              // 不然起止都落在正中、段宽是 0，只剩图例，#2192 独立审查）。
              scale={(time) => (hasBars || n === 1 ? (time + 0.5) / n : time / (n - 1))}
              // 悬停的那一点在带上画同一条竖线，图例里那天所处的状态加重。
              crossAt={hoverAt}
              label={regimes.label}
              describe={(segment, state) => {
                const name = state.name
                const from = labels[Math.max(0, Math.ceil(segment.from))] ?? ''
                const to = labels[Math.min(n - 1, Math.floor(segment.to))] ?? ''
                return t`${name}：${from} 至 ${to}`
              }}
            />
          </>
        )}
      </div>
      {eventsOutside > 0 && (
        <p className="kc-an-series-note">{t`另有 ${eventsOutside} 条事件不在这段时间里，没有画。`}</p>
      )}
      {legend}
    </figure>
  )
}

/** 一面旗的字：时刻、名字、第二行（如领涨股）；有 onPick 就是按钮。list 是展开列表里的一条（带自己的时刻）。 */
function FlagLabel({
  event,
  at,
  more = 0,
  list = false,
}: {
  event: SeriesEvent | undefined
  at: string
  more?: number
  list?: boolean
}) {
  if (!event) return null
  const body = (
    <>
      {list && <span className="kc-an-series-flag-time">{at}</span>}
      <span className="kc-an-series-flag-name">{event.label}</span>
      {more > 0 && <span className="kc-an-series-flag-more">+{more}</span>}
      {event.detail && <span className="kc-an-series-flag-detail">{event.detail}</span>}
    </>
  )
  const className = `kc-an-series-flag-body${event.tone ? ` is-${event.tone}` : ''}${list ? ' is-list' : ''}`
  return event.onPick ? (
    <button type="button" className={className} onClick={event.onPick} aria-label={event.pickLabel ?? event.label}>
      {body}
    </button>
  ) : (
    <span className={className}>{body}</span>
  )
}
