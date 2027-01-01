// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { flowPath, SPAN_MIN, spanFrom, type FlowBoard, type Span } from '../money-shift-model'
import { clockOfMinute, clockOfPull, DAY } from './day-tape'

// 全天的时间条，上面框一段：拖两头改长短，拖中间整段挪，点别处框跳过去；两头各是一个滑块，方向键一次 1 分钟（Shift 10 分钟）。
// 底下画着几个板块当天的累计净流入，框哪一段有底可看。

const HEIGHT = 40
const TICKS: readonly (readonly [number, string])[] = [
  [0, '09:30'],
  [60, '10:30'],
  [120, '11:30/13:00'],
  [180, '14:00'],
  [DAY, '15:00'],
]

export type SpanScrubProps = {
  from: number
  to: number
  /** 数据到哪一分钟。 */
  end: number
  /** 没有快照的几段。 */
  gaps: readonly (readonly [number, number])[]
  lines: readonly { board: FlowBoard; tone: 'up' | 'down' | 'picked' }[]
  onSpan: (span: Span) => void
  testId?: string
}

type Grab = { how: 'from' | 'to' | 'all'; at: number; from: number; to: number }

export function SpanScrub({ from, to, end, gaps, lines, onSpan, testId = 'money-span' }: SpanScrubProps) {
  const { t } = useLingui()
  const grab = useRef<Grab | null>(null)
  const put = (a: number, b: number) => onSpan(spanFrom(a, b, end))
  const minuteAt = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return ((event.clientX - box.left) / Math.max(1, box.width)) * DAY
  }
  /** 整段挪：碰到头就停，不缩短。 */
  const slide = (start: Grab, by: number) => {
    const step = Math.max(-start.from, Math.min(end - start.to, Math.round(by)))
    put(start.from + step, start.to + step)
  }
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || end < SPAN_MIN) return
    const at = minuteAt(event)
    // 两头各留一截能抓的：至少 4 分钟宽，段长时按段长的五分之一。
    const near = Math.max(4, (to - from) * 0.2)
    const how = Math.abs(at - from) <= near && at < (from + to) / 2 ? 'from' : Math.abs(at - to) <= near ? 'to' : 'all'
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const start: Grab = { how, at, from, to }
    if (how === 'all' && (at < from || at > to)) {
      // 点在框外：框的中间跳到那儿，接着拖。
      const by = Math.max(-from, Math.min(end - to, Math.round(at - (from + to) / 2)))
      start.from += by
      start.to += by
      put(start.from, start.to)
    }
    grab.current = start
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = grab.current
    if (!start) return
    const by = minuteAt(event) - start.at
    if (start.how === 'from') put(Math.min(start.from + by, start.to - SPAN_MIN), start.to)
    else if (start.how === 'to') put(start.from, Math.max(start.to + by, start.from + SPAN_MIN))
    else slide(start, by)
  }
  const drop = () => {
    grab.current = null
  }
  const onKey = (which: 'from' | 'to') => (event: KeyboardEvent<HTMLElement>) => {
    const step = event.shiftKey ? 10 : 1
    const by =
      event.key === 'ArrowLeft' || event.key === 'ArrowDown'
        ? -step
        : event.key === 'ArrowRight' || event.key === 'ArrowUp'
          ? step
          : event.key === 'Home'
            ? -DAY
            : event.key === 'End'
              ? DAY
              : null
    if (by === null) return
    event.preventDefault()
    if (which === 'from') put(Math.min(from + by, to - SPAN_MIN), to)
    else put(from, Math.max(to + by, from + SPAN_MIN))
  }
  const nets = lines.flatMap((line) => line.board.trail.map((point) => point.net))
  const top = Math.max(0, ...nets)
  const low = Math.min(0, ...nets)
  const y = (net: number) => 2 + ((top - net) / Math.max(1, top - low)) * (HEIGHT - 4)
  const at = (m: number) => `${(m / DAY) * 100}%`
  const handle = (which: 'from' | 'to', m: number, label: string) => (
    <b
      className="kc-ms-grip"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={which === 'from' ? 0 : from + SPAN_MIN}
      aria-valuemax={which === 'from' ? to - SPAN_MIN : end}
      aria-valuenow={m}
      aria-valuetext={which === 'from' ? clockOfMinute(m) : clockOfPull(m)}
      style={{ left: at(m) }}
      onKeyDown={onKey(which)}
    />
  )
  return (
    <div className="kc-ms-day">
      <div
        className="kc-ms-track"
        data-testid={testId}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={drop}
      >
        <svg viewBox={`0 0 ${DAY} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
          <path className="kc-ms-zero" d={`M0 ${y(0).toFixed(1)}H${DAY}`} />
          {lines.map(({ board, tone }) => (
            <path key={board.code} className="kc-ms-line" data-tone={tone} d={flowPath(board.trail, y)} />
          ))}
        </svg>
        {gaps.map(([a, b]) => (
          <i key={a} className="kc-ms-gap" title={t`这几分钟没取到`} style={{ left: at(a), width: at(b - a) }} />
        ))}
        <i className="kc-ms-gap" data-rest="" style={{ left: at(end), right: 0 }} />
        <i className="kc-ms-box" style={{ left: at(from), width: at(to - from) }} />
        {handle('from', from, t`从几点`)}
        {handle('to', to, t`到几点`)}
      </div>
      <div className="kc-ms-ticks" aria-hidden="true">
        {TICKS.map(([m, text]) => (
          <span
            key={m}
            className="kc-daytape-tick"
            data-edge={m === 0 ? 'start' : m === DAY ? 'end' : undefined}
            style={{ left: at(m) }}
          >
            {text}
          </span>
        ))}
      </div>
    </div>
  )
}
