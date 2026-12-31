// SPDX-License-Identifier: AGPL-3.0-only
import {
  blockKind,
  latestAt,
  readingAt,
  type BlockKind,
  type HistoryReading,
} from '@katanaview/market/wire/engine-history'
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { historicalSize } from '../held-size'
import { Fragment, useContext, useEffect, useState, type PointerEvent, type ReactNode } from 'react'
import { symbolRef } from '../../kit/engine-symbol'
import type { EngineStore } from '../../../connections/service/engine'
import { formatDate, formatHourMinute, formatMonthDayMinute, formatTimeOrDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { PanelHostContext } from '../../kit/host'
import type { ActionResult } from '../../kit/types'
import { decisionText, sideName } from '../run-center-model'
import type { ActivityEvent } from '../strategy/activity'
import {
  receiptRange,
  bandsOf,
  blockName,
  durationText,
  readingName,
  summaryOf,
  ticksOf,
  type Band,
} from './timeline-model'
import { SignalReview } from './SignalReview'
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import { useEngineHistory } from './use-engine-history'
import './timeline.css'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** 拖出来的一段至少这么长（占整条的几分之几），更短的当成点一下。 */
const MIN_DRAG = 0.01

export type RunTimelineProps = {
  store: EngineStore
  /** 眼下快照里的实例，按列表的次序。 */
  instances: readonly string[]
  strategies?: EngineSnapshot['strategies']
  selected: string | null
  onSelect: (id: string) => void
  /** 在联动的图上看这一段；没联动图表是 undefined。 */
  /** 联动组开了「同步十字线」时是面板号：竖线和同组图表的十字线对着同一刻。 */
  linkId: string | null
  locate: ((symbol: string, from: number, to: number) => ActionResult) | undefined
}

/** 选中实例的订单、成交、拒单，标在它那条带上（原来「事件」页签的内容）。 */
export type TimelineEvents = {
  events: readonly ActivityEvent[]
  missing: number
  picked: string | null
  pick: (id: string) => void
  inspect: (event: ActivityEvent) => void
}

const toneOf = (reading: HistoryReading): string => {
  if (typeof reading !== 'object') return reading
  if (reading.state === 'running') return reading.canOpen === false ? 'blocked' : 'running'
  if (reading.state === 'error' || reading.state === 'risk_paused') return 'danger'
  return reading.state === 'stopped' || reading.state === 'engine_stopped' ? 'stopped' : 'paused'
}

/** 引擎给的金额显示到分；小于一分的留原样。 */
const amount = (value: string) => (Math.abs(Number(value)) < 0.01 ? value : Number(value).toFixed(2))

/** 状态、为什么不能开仓，一句话。 */
function readingText(reading: HistoryReading): string {
  const name = readingName(reading)
  if (typeof reading !== 'object') return name
  if (reading.state === 'running' && reading.canOpen === true) return t`${name}，能开仓`
  if (reading.state === 'running' && reading.canOpen === null) return t`${name}，引擎没说能不能开仓`
  // 「实例 paused」只是把状态又说了一遍。
  return reading.reason && !reading.reason.endsWith(` ${reading.state}`)
    ? t`${name}，不能开仓：${reading.reason.replace(/^[A-Z][A-Z_]+:\s*/, '')}`
    : name
}

/** 每个实例一条带：什么时候在跑、停着、断线，什么时候被哪条规则拦着。 */
export function RunTimeline({ store, ...props }: RunTimelineProps & { timeline?: TimelineEvents }) {
  const { t } = useLingui()
  // 没挑过时长：取一天，但只从有记录的那一刻画起，刚开始记的时候不是一条空带。
  const [picked, setSpan] = useState<number | null>(null)
  const [end, setEnd] = useState<number | null>(null)
  const zone = useDisplayZone()
  const { loaded: raw, error } = useEngineHistory(store, picked ?? DAY, end)
  const span = picked ?? (raw && end === null ? fitSpan(raw) : DAY)
  const loaded = raw && picked === null ? { ...raw, from: Math.max(raw.from, raw.to - span) } : raw
  if (!loaded)
    return (
      <p className="kc-tl-note" role="status">
        {error ? t`读不到运行记录：${error}` : t`正在读运行记录…`}
      </p>
    )
  return (
    <TimelineView
      key={JSON.stringify([props.selected, zone, formatDate(loaded.to, zone)])}
      {...props}
      {...{ loaded, error, span, setSpan, end, setEnd }}
    />
  )
}

/** 从有记录的那一刻看起，最短 5 分钟、最长一天。 */
const fitSpan = ({ history, to }: Pick<Loaded, 'history' | 'to'>) =>
  Math.min(DAY, Math.max(5 * MINUTE, to - Math.min(to, ...history.engine.map((row) => row.since))))

type Loaded = NonNullable<ReturnType<typeof useEngineHistory>['loaded']>

export function TimelineView({
  loaded,
  error,
  span,
  setSpan,
  end,
  setEnd,
  instances,
  strategies,
  selected,
  onSelect,
  linkId,
  locate,
  timeline,
}: Omit<RunTimelineProps, 'store'> & {
  timeline?: TimelineEvents
  loaded: Pick<Loaded, 'history' | 'from' | 'to'>
  /** 最近一次没问到的原因；上一次的数还留着。 */
  error: string | null
  span: number
  setSpan: (span: number) => void
  /** 看到哪一刻为止；null 是一直跟着现在。 */
  end: number | null
  setEnd: (end: number | null) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [zoom, setZoom] = useState<[number, number] | null>(null)
  const [at, setAt] = useState<number | null>(null)
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const [showEvents, setShowEvents] = useState(false)
  const [study, setStudy] = useState(false)
  const [focus, setFocus] = useState<BlockKind | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const link = useContext(PanelHostContext)?.link
  const point = (time: number | null) => {
    if (link && linkId)
      link.publish(linkId, { type: 'crosshair', at: time === null ? null : { time, symbol: null, price: null } })
  }
  useEffect(() => {
    if (!link || !linkId) return
    return link.subscribe(linkId, (message) => {
      if (message.type === 'crosshair') setAt(message.at?.time ?? null)
    })
  }, [link, linkId])
  const { history } = loaded
  const [from, to] = zoom ?? [loaded.from, loaded.to]
  const bands = bandsOf(history, instances, from, to)
  const summary = summaryOf(bands)
  const cursor = Math.min(to, Math.max(from, at ?? to))
  const place = (time: number) => `${((Math.min(to, Math.max(from, time)) - from) / (to - from)) * 100}%`
  const box = (since: number, until: number) => ({
    insetInlineStart: place(since),
    width: `max(1px, ${((Math.min(to, until) - Math.max(from, since)) / (to - from)) * 100}%)`,
  })
  const timeAt = (event: PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return from + Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) * (to - from)
  }
  const reset = () => {
    setZoom(null)
    setEnd(null)
    setAt(null)
    setFocus(null)
  }
  /** 整个窗口往前或往后挪半窗。 */
  const shift = (sign: number) => {
    const next = to + sign * ((to - from) / 2)
    setZoom(null)
    setAt(null)
    setEnd(next >= history.at ? null : next)
  }
  const show = (band: Band, since: number, until: number) => {
    const symbol = latestAt(band.history?.positions ?? [], until)?.legs[0]?.instrumentId ?? band.history?.symbols[0]
    if (!symbol || !locate) return
    const result = locate(symbolRef(symbol), Math.round(since), Math.round(until))
    setRefusal(result.ok ? null : result.message)
  }
  const pickEvent = (event: ActivityEvent) => {
    timeline?.pick(event.id)
    setAt(event.at)
    point(event.at)
  }
  const top = summary.blocks[0]
  const percent = (ms: number) => `${Math.round((ms / Math.max(1, summary.told)) * 100)}%`
  const untold = summary.known - summary.told
  const current = bands.find((band) => band.id === selected) ?? bands[0]
  const inView = timeline?.events.filter((event) => event.at >= from && event.at <= to) ?? []
  const picked = inView.find((event) => event.id === timeline?.picked) ?? inView[0]
  const index = picked ? inView.indexOf(picked) : -1

  return (
    <div className="kc-tl">
      <p className="kc-tl-title">
        <strong>
          {summary.known === 0
            ? t`这段时间没有记录`
            : summary.canOpen === null
              ? t`引擎没说能不能开仓`
              : untold > 0
                ? t`引擎说得出的时间里 ${percent(summary.canOpen)} 能开仓`
                : t`有记录的时间里 ${percent(summary.canOpen)} 能开仓`}
        </strong>
        <span>
          {top
            ? t`拦得最久：${blockName(top.kind)} ${durationText(top.ms)}`
            : summary.known > 0 && untold === 0 && t`在跑的时候没被拦过`}
        </span>
      </p>
      <div className="kc-tl-tools">
        <Segmented
          size="sm"
          label={t`看多长时间`}
          value={zoom ? null : String(span)}
          options={[
            [String(HOUR), t`1 小时`],
            [String(6 * HOUR), t`6 小时`],
            [String(DAY), t`24 小时`],
            [String(7 * DAY), t`7 天`],
          ]}
          onValue={(value) => {
            setZoom(null)
            setSpan(Number(value))
          }}
        />
        <Button size="sm" onClick={() => shift(-1)}>{t`往前`}</Button>
        <Button size="sm" disabled={end === null && !zoom} onClick={() => shift(1)}>{t`往后`}</Button>
        <Button
          size="sm"
          disabled={end === null && !zoom && at === null && !focus}
          onClick={reset}
        >{t`回到现在`}</Button>
        {zoom && (
          <Button
            size="sm"
            onClick={() => {
              setZoom(null)
              setAt(null)
            }}
          >{t`还原时段`}</Button>
        )}
        {current && <Button size="sm" aria-expanded={study} onClick={() => setStudy(!study)}>{t`信号验证`}</Button>}
        {timeline && (
          <Button size="sm" aria-expanded={showEvents} onClick={() => setShowEvents(!showEvents)}>
            {t`事件`} · {inView.length}
          </Button>
        )}
        <span>
          {formatTimeOrDateTime(from, history.at, zone)} – {formatTimeOrDateTime(to, history.at, zone)}
        </span>
      </div>
      {error && <p className="kc-tl-note is-warn">{t`读不到新的记录：${error}`}</p>}
      {history.broken !== null && (
        <p className="kc-tl-note is-warn" role="status">
          {t`记录没存上（不影响引擎和下单）：${history.broken}`}
        </p>
      )}
      <div className="kc-tl-chart">
        <div className="kc-tl-names">
          {bands.map((band) => (
            <Button
              key={band.id}
              size="sm"
              variant="ghost"
              disabled={!instances.includes(band.id)}
              aria-pressed={band.id === current?.id}
              title={instances.includes(band.id) ? band.id : t`${band.id}（引擎里已经没有了）`}
              onClick={() => onSelect(band.id)}
            >
              {band.id}
            </Button>
          ))}
        </div>
        <div
          className="kc-tl-plot"
          role="slider"
          tabIndex={0}
          aria-label={t`看哪一刻`}
          aria-valuemin={Math.round(from)}
          aria-valuemax={Math.round(to)}
          aria-valuenow={Math.round(cursor)}
          aria-valuetext={formatTimeOrDateTime(cursor, history.at, zone)}
          onKeyDown={(event) => {
            const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
            if (!step) return
            event.preventDefault()
            setAt(Math.min(to, Math.max(from, cursor + (step * (to - from)) / (event.shiftKey ? 20 : 200))))
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return
            event.currentTarget.setPointerCapture(event.pointerId)
            const time = timeAt(event)
            setDrag({ from: time, to: time })
          }}
          onPointerMove={(event) => {
            const time = timeAt(event)
            setAt(time)
            point(time)
            if (drag && event.isPrimary) setDrag({ ...drag, to: time })
          }}
          onPointerUp={(event) => {
            if (!drag || !event.isPrimary) return
            setDrag(null)
            const time = timeAt(event)
            setAt(time)
            const [a, b] = [Math.min(drag.from, time), Math.max(drag.from, time)]
            if ((b - a) / (to - from) >= MIN_DRAG) {
              setZoom(timeline ? receiptRange(a, b, from, to) : [a, b])
              return
            }
            const rect = event.currentTarget.getBoundingClientRect()
            const band = bands[Math.floor(((event.clientY - rect.top) / rect.height) * bands.length)]
            const segment = band?.segments.find((row) => row.since <= time && time <= row.until)
            if (!band || !segment) return
            if (instances.includes(band.id)) onSelect(band.id)
            show(band, segment.since, segment.until)
          }}
          onPointerLeave={() => point(null)}
          onLostPointerCapture={() => setDrag(null)}
          onPointerCancel={() => setDrag(null)}
        >
          {bands.map((band) => (
            <div key={band.id} className={`kc-tl-band${band.id === current?.id ? ' is-current' : ''}`}>
              <div className="kc-tl-state">
                {band.segments.map((row) => (
                  <i
                    key={row.since}
                    data-tone={toneOf(row.reading)}
                    style={box(row.since, row.until)}
                    title={`${readingText(row.reading)} · ${durationText(row.until - row.since)}`}
                  />
                ))}
              </div>
              <div className="kc-tl-block">
                {band.segments.map((row) => {
                  const kind = blockKind(row.reading)
                  return (
                    kind && (
                      <i
                        key={row.since}
                        data-block={kind}
                        data-dim={(focus !== null && focus !== kind) || undefined}
                        style={box(row.since, row.until)}
                      />
                    )
                  )
                })}
              </div>
              <div className="kc-tl-hold">
                {band.holdings.map((row) => (
                  <i
                    key={row.since}
                    data-side={row.size === null ? 'mixed' : row.size < 0 ? 'short' : 'long'}
                    style={{ ...box(row.since, row.until), height: `${Math.max(8, Math.abs(row.size ?? 1) * 50)}%` }}
                  />
                ))}
                {band.id === current?.id &&
                  inView.map((event) => (
                    <b
                      key={event.id}
                      data-kind={event.kind}
                      data-side={event.side}
                      data-picked={event.id === picked?.id || undefined}
                      style={{ insetInlineStart: place(event.at) }}
                      title={`${event.label} · ${event.detail}`}
                    />
                  ))}
              </div>
            </div>
          ))}
          {drag && <i className="kc-tl-drag" style={box(Math.min(drag.from, drag.to), Math.max(drag.from, drag.to))} />}
          <i className="kc-tl-cursor" style={{ insetInlineStart: place(cursor) }} />
        </div>
        <div className="kc-tl-axis" aria-hidden>
          {ticksOf(from, to, zone).map((time) => (
            <span key={time} style={{ insetInlineStart: place(time) }}>
              {to - from > DAY ? formatMonthDayMinute(time, zone) : formatHourMinute(time, zone)}
            </span>
          ))}
        </div>
      </div>
      {(summary.blocks.length > 0 || summary.unknown > 0 || untold > 0) && (
        <div className="kc-tl-chips">
          {summary.blocks.map(({ kind, ms, count }) => (
            <Button
              key={kind}
              size="sm"
              aria-pressed={focus === kind}
              onClick={() => setFocus(focus === kind ? null : kind)}
            >
              <i data-block={kind} />
              {t`${blockName(kind)} ${count} 段 ${durationText(ms)}`}
            </Button>
          ))}
          {untold > 0 && <span>{t`引擎没说能不能开仓 ${durationText(untold)}`}</span>}
          {summary.unknown > 0 && <span>{t`各实例合计不知道 ${durationText(summary.unknown)}`}</span>}
        </div>
      )}
      {current && <Readout band={current} at={cursor} loaded={loaded} />}
      {current && study && (
        <SignalReview
          key={current.id}
          row={current.history}
          from={from}
          to={Math.min(to, history.at)}
          strategy={strategies?.find((s) => s.strategyId === current.id)}
          pick={(time) => {
            setAt(time)
            point(time)
          }}
        />
      )}
      {bands.length > 1 && (
        <ul className="kc-tl-others">
          {bands
            .filter((band) => band !== current)
            .map((band) => (
              <li key={band.id}>{t`${band.id}：${readingText(readingAt(history, band.history, cursor))}`}</li>
            ))}
        </ul>
      )}
      {!locate && <p className="kc-tl-note">{t`把运行中心和一张图表联动后，点一段就能在图上看那段 K 线。`}</p>}
      {refusal && (
        <p className="kc-tl-note is-warn" role="alert">
          {refusal}
        </p>
      )}
      {timeline && showEvents && inView.length > 0 && (
        <div className="kc-tl-receipts">
          <table aria-label={t`事件`}>
            <thead>
              <tr>
                <th>{t`时间`}</th>
                <th>{t`事件`}</th>
                <th>{t`品种`}</th>
              </tr>
            </thead>
            <tbody>
              {inView.map((entry) => (
                <tr key={entry.id} aria-current={entry.id === picked?.id || undefined}>
                  <td>
                    <Button size="sm" onClick={() => pickEvent(entry)}>
                      {formatTimeOrDateTime(entry.at, history.at, zone)}
                    </Button>
                  </td>
                  <td>
                    {entry.label} · {entry.detail}
                  </td>
                  <td>{[entry.symbol, entry.ref].filter(Boolean).join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {timeline &&
        (picked ? (
          <div className="kc-tl-event">
            <span>
              {formatTimeOrDateTime(picked.at, history.at, zone)} · {picked.label} · {picked.detail}
              <small>{[picked.symbol, picked.ref].filter(Boolean).join(' · ')}</small>
            </span>
            <Button
              size="sm"
              disabled={index >= inView.length - 1}
              onClick={() => pickEvent(inView[index + 1])}
            >{t`更早`}</Button>
            <Button size="sm" disabled={index <= 0} onClick={() => pickEvent(inView[index - 1])}>{t`更晚`}</Button>
            {locate && picked.fill && (
              <Button
                size="sm"
                onClick={() => {
                  const result = locate(
                    symbolRef(picked.fill!.instrumentId),
                    Math.max(from, picked.at - MINUTE),
                    Math.min(to, picked.at + MINUTE),
                  )
                  setRefusal(result.ok ? null : result.message)
                  if (result.ok) pickEvent(picked)
                }}
              >{t`在图表中查看`}</Button>
            )}
            <Button size="sm" onClick={() => timeline.inspect(picked)}>
              {picked.fill ? t`查看成交` : picked.order ? t`查看订单` : t`查看审计`}
            </Button>
          </div>
        ) : (
          <p className="kc-tl-note" role="status">
            {zoom ? t`这段时间没有事件` : timeline.missing ? t`暂无带有效时间的事件` : t`暂无订单、成交或拒单`}
          </p>
        ))}
      {current && <BlockList band={current} show={locate && ((a, b) => show(current, a, b))} pick={setAt} />}
    </div>
  )
}

/** 竖线那一刻：状态、仓位、权益、最近一次为什么没下单。每个数都写是几点的。 */
function Readout({ band, at, loaded: { history } }: { band: Band; at: number; loaded: Pick<Loaded, 'history'> }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const row = band.history
  const reading = readingAt(history, row, at)
  const known = typeof reading === 'object'
  const clock = (time: number) => formatTimeOrDateTime(time, history.at, zone)
  // 断开、实例重建以后，之前的数不能当成这一刻的：只取这一段连着的记录里的。
  const since = connectedSince(row?.spans ?? [], at)
  const within = <Row extends { at: number }>(rows: readonly Row[] | undefined, since: number) => {
    const hit = known ? latestAt(rows ?? [], at) : undefined
    return hit && hit.at >= since ? hit : undefined
  }
  const legs = within(row?.positions, since)?.legs
  const equity = within(history.equity, connectedSince(history.engine, at))
  const pnl = within(row?.pnl, since)
  const decision = within(row?.decisions, since)
  const failure = within(row?.errors, since)
  const unknown = t`不知道`
  const items: [string, ReactNode][] = [
    [t`状态`, readingText(reading)],
    [
      t`仓位`,
      legs === undefined
        ? unknown
        : legs.length === 0
          ? t`空仓`
          : legs.map((leg, index) => {
              const { text, hint } = historicalSize(leg)
              return (
                <Fragment key={`${leg.instrumentId} ${leg.side}`}>
                  {index > 0 && t`、`}
                  {`${leg.instrumentId} ${sideName(leg.side)} `}
                  <span title={hint}>{text}</span>
                </Fragment>
              )
            }),
    ],
    [
      t`账户权益`,
      equity === undefined
        ? unknown
        : equity.equity === null
          ? t`引擎没给`
          : t`${amount(equity.equity)} ${equity.currency ?? ''}（${clock(equity.at)}）`,
    ],
    [
      t`浮盈`,
      pnl === undefined
        ? unknown
        : pnl.unrealized === null
          ? t`没有价格`
          : t`${amount(pnl.unrealized)}（${clock(pnl.at)}）`,
    ],
    [
      t`策略最近的决定`,
      decision ? t`${decisionText(decision.decision)}（${clock(decision.at)} 起）` : known ? t`引擎没给` : unknown,
    ],
  ]
  if (failure) items.push([t`策略报错`, t`${failure.text}（${clock(failure.at)}）`])
  return (
    <dl className="kc-tl-read" aria-live="off">
      <dt>{band.id}</dt>
      <dd>{clock(at)}</dd>
      {items.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** 盖住 at 的那段往前，首尾相接地连到哪一刻；换了状态另起的一段算连着。 */
function connectedSince(spans: readonly { since: number; until: number }[], at: number): number {
  let since = at
  for (let hit: (typeof spans)[number] | undefined = { since: at, until: at }; hit;) {
    since = hit.since
    hit = spans.find((row) => row.since < since && since <= row.until)
  }
  return since
}

/** 选中实例没在正常跑的每一段，最近的在前：一条一条数得清。 */
function BlockList({
  band,
  show,
  pick,
}: {
  band: Band
  show: ((since: number, until: number) => void) | undefined
  pick: (at: number) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const rows = band.segments.filter(({ reading }) => toneOf(reading) !== 'running').reverse()
  if (rows.length === 0) return null
  const now = band.segments[band.segments.length - 1].until
  return (
    <details className="kc-tl-list">
      <summary>{t`${band.id} 没在正常跑的 ${rows.length} 段`}</summary>
      <ol>
        {rows.map((row) => (
          <li key={row.since}>
            <Button size="sm" variant="ghost" onClick={() => pick((row.since + row.until) / 2)}>
              {formatTimeOrDateTime(row.since, now, zone)}
            </Button>
            <span>{durationText(row.until - row.since)}</span>
            <span>{readingText(row.reading)}</span>
            {show && <Button size="sm" onClick={() => show(row.since, row.until)}>{t`图上查看`}</Button>}
          </li>
        ))}
      </ol>
    </details>
  )
}
