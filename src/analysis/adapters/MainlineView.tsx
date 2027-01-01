// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Pause, Play } from 'lucide-react'
import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { now as clockNow } from '../../connections/clock'
import { useNow } from '../../ui/use-now'
import { cnMoment } from '../cn-phase'
import { cnAmountText } from '../format'
import { cellAt, ladderAt, ladderCurve, type LadderCell, type ReplayStock } from '../ladder-replay-model'
import { HEAD, OPEN, ROW, stageAt, stageLanes, trailOf } from '../mainline-model'
import { useBoardFocus, useBoardStock } from './board-focus'
import { clockOfMinute, clockOfPull, DAY } from './day-tape'
import { MainlineNoon } from './MainlineNoon'
import { MainlineStock, type StockSource } from './MainlineStock'
import { StockMark, ThemeIcon } from './ThemeIcon'
import { useReplay } from './use-replay'
import { useSize } from './use-size'
import '../../styles/mainline.css'

// 「主线」：盘中页的主角，图和表是同一个东西。一行一只票，行里就是它的一天：封住的那一刻亮起来，炸板就灭。
// 拖时间，整个台面回到那一刻，题材按当时的强弱自己换位。点一只票，那一行原地长高，分时接在同一条时间轴上。

export type MainlineProps = {
  stocks: readonly ReplayStock[]
  empty: ReactNode
  day: string | null
  end: number
  source: StockSource
  onStock?: (code: string) => void
}

/** 左边放名字、右边放封单的宽（含两侧 20 的边）；中间全给时间。 */
/** 名字一栏、封单一栏各多宽：格子窄了先收这两栏，时间留给中间；还没量到宽（0）按正常宽画，不闪一下窄的。 */
const sidesOf = (width: number): [number, number] =>
  width === 0 || width >= 720 ? [240, 216] : width >= 440 ? [160, 136] : [128, 64]
const RIVER = 72
const HOURS = [0, 60, 120, 180, 240]

export function MainlineView({ stocks, empty, day, end, source, onStock }: MainlineProps) {
  const { t } = useLingui()
  const focus = useBoardFocus()
  const picked = useBoardStock()
  const [at, setAt] = useState<number | null>(null)
  const here = cnMoment(useNow(10_000, clockNow))
  const [own, setOwn] = useState('')
  // 键盘走时间一天按上百次，不加动画；拖完松手、重放时才滑。
  const [hand, setHand] = useState(false)
  const [closed, setClosed] = useState<string | null>(null)
  const [stageRef, { width }] = useSize<HTMLDivElement>()
  const scroller = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useReplay((ratio) => {
    setAt(ratio >= 1 ? null : Math.round(ratio * end))
    return ratio >= 1
  })
  const m = Math.min(at ?? end, end)
  const lanes = useMemo(() => stageLanes(stocks), [stocks])
  const curve = useMemo(() => ladderCurve(stocks, end).sealed, [stocks, end])
  const moment = useMemo(() => ladderAt(stocks, m, end), [stocks, m, end])
  const named = focus ? focus.name : own
  const theme = lanes.some((lane) => lane.name === named) ? named : ''
  // 没点过票就先打开领涨那条线里最硬的一只；点过又合上的不再自己打开。
  const chosen = picked ?? lanes[0]?.stocks[0]?.code ?? null
  const open = chosen === closed ? null : chosen
  const stage = useMemo(() => stageAt(lanes, m, end, { open, theme }), [lanes, m, end, open, theme])

  if (stocks.length === 0) return <div className="kc-ml-empty">{empty}</div>

  const pick = (name: string) => {
    ;(focus ? focus.pick : setOwn)(name === theme ? '' : name)
    scroller.current?.scrollTo({ top: 0 })
  }
  const toggle = (code: string) => {
    setHand(false)
    setClosed(code === open ? code : null)
    if (code !== open) onStock?.(code)
  }
  const [left, right] = sidesOf(width)
  const span = Math.max(1, width - left - right)
  const noon = at === null && here.phase === 'noon' && here.date === day
  // 下半天那半边：让开时间线右边的涨幅。
  const listed = noon && span / 2 - 120 >= 280
  const x = (minute: number): number => (minute / DAY) * span
  const [lead] = [...stage.heads].filter(([name]) => name !== '')
  const most = Math.max(1, ...curve)
  const peak = (minute: number): number => RIVER - 6 - ((curve[minute] ?? 0) / most) * (RIVER - 22)
  const river = curve.slice(0, m + 1).map((_, minute) => `${x(minute).toFixed(1)} ${peak(minute).toFixed(1)}`)

  const moveTo = (minute: number) => {
    setPlaying(false)
    setAt(minute >= end ? null : Math.max(0, Math.round(minute)))
  }
  const drag = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.closest('.kc-ml')?.getBoundingClientRect()
    if (box) moveTo(((event.clientX - box.left - left) / span) * DAY)
  }
  const scrub = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId)
      setHand(false)
      drag(event)
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) drag(event)
    },
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -30, PageDown: 30 }[event.key]
    if (step !== undefined) moveTo(m + step)
    else if (event.key === 'Home') moveTo(0)
    else if (event.key === 'End') moveTo(end)
    else return
    setHand(true)
    event.preventDefault()
  }

  return (
    <div
      className="kc-ml"
      data-testid="mainline"
      data-hand={(hand && !playing) || undefined}
      data-size={width === 0 || width >= 720 ? undefined : width >= 440 ? 'mid' : 'small'}
      ref={stageRef}
      style={{ '--left': `${left}px`, '--right': `${right}px`, '--now': `${x(m)}px` } as CSSProperties}
    >
      <header className="kc-ml-head">
        <h2 key={theme || lead?.[0]} title={theme || lead?.[0]}>
          {theme || lead?.[0] || t`还没有主线`}
        </h2>
        <p>
          {noon && <span className="is-noon">{t`上午收盘，${here.left} 分后开盘`}</span>}
          <span>
            <b>{moment.sealed}</b> {t`只封住`}
          </span>
          {moment.open > 0 && <span>{t`${moment.open} 只炸开`}</span>}
          {moment.rate !== null && <span>{t`封板率 ${Math.round(moment.rate * 100)}%`}</span>}
          {moment.again.from > 0 && (
            <span className="is-more">{t`昨天的 ${moment.again.from} 只晋级 ${moment.again.done}`}</span>
          )}
        </p>
        <div className="kc-ml-time">
          <button type="button" onClick={() => setPlaying(!playing)} aria-label={playing ? t`停下` : t`重放当天`}>
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <output>{m >= end ? clockOfMinute(end) : clockOfPull(m)}</output>
        </div>
      </header>

      <div
        className="kc-ml-river"
        role="slider"
        tabIndex={0}
        aria-label={t`选择时刻`}
        aria-valuemin={0}
        aria-valuemax={end}
        aria-valuenow={m}
        aria-valuetext={clockOfPull(m)}
        onKeyDown={onKeyDown}
        onDoubleClick={() => moveTo(end)}
        {...scrub}
      >
        {width > 0 && (
          <svg width={span} height={RIVER} aria-hidden="true">
            <defs>
              <linearGradient id="kc-ml-river" x2="0" y2="1">
                <stop offset="0" className="kc-ml-lit" />
                <stop offset="1" className="kc-ml-dark" />
              </linearGradient>
            </defs>
            <path className="is-area" fill="url(#kc-ml-river)" d={`M0 ${RIVER}L${river.join('L')}L${x(m)} ${RIVER}Z`} />
            <path className="is-line" d={`M${river.join('L')}`} />
            <circle cx={x(m)} cy={peak(m)} r={4} />
          </svg>
        )}
        {HOURS.filter((minute) => (listed ? minute <= 120 : span >= 260 || minute === 0 || minute === DAY)).map(
          (minute) => (
            <i
              key={minute}
              style={{ left: x(minute) }}
              data-edge={minute === 0 ? 'start' : minute === DAY ? 'end' : undefined}
            >
              {minute === 120 ? '11:30' : clockOfMinute(minute)}
            </i>
          ),
        )}
      </div>

      <div className="kc-ml-stage" ref={scroller}>
        <div className="kc-ml-sheet" style={{ height: stage.height }}>
          {lanes.map((lane) => {
            const head = stage.heads.get(lane.name)
            return (
              <button
                key={lane.name}
                type="button"
                className="kc-ml-theme"
                hidden={!head}
                disabled={lane.name === ''}
                aria-pressed={theme === lane.name}
                style={{ height: HEAD, transform: `translateY(${head?.top ?? 0}px)` }}
                onClick={() => pick(lane.name)}
              >
                {lane.name !== '' && <ThemeIcon name={lane.name} size={16} />}
                <b>{lane.name || t`没成线的`}</b>
                <span>{head?.sealed}</span>
                {theme !== '' && <em>{t`看全部`}</em>}
              </button>
            )
          })}
          {lanes
            .flatMap((lane) => lane.stocks)
            .map((stock) => {
              const top = stage.rows.get(stock.code)
              if (top === undefined) return null
              const cell = cellAt(stock, m, end)
              const on = stock.code === open
              return (
                <div
                  key={stock.code}
                  className="kc-ml-row"
                  data-code={stock.code}
                  data-state={cell.state}
                  data-high={stock.tier > 1 || undefined}
                  data-on={on || undefined}
                  style={{ height: on ? OPEN : ROW, transform: `translateY(${top}px)` }}
                >
                  <button type="button" className="kc-ml-who" aria-expanded={on} onClick={() => toggle(stock.code)}>
                    <StockMark symbol={stock.code} size={18} />
                    <b>{stock.name}</b>
                    {stock.tier > 1 && <em>{t`${stock.tier} 板`}</em>}
                  </button>
                  <div className="kc-ml-trail">
                    {trailOf(stock, m).map((part, piece) => (
                      <i
                        key={piece}
                        data-sealed={part.sealed || undefined}
                        style={{
                          left: x(part.from),
                          width: Math.max(2, x(part.to) - x(part.from)),
                          backgroundPositionX: -x(part.from),
                        }}
                      />
                    ))}
                  </div>
                  <Seal cell={cell} latest={m === end} />
                  {on && <MainlineStock stock={stock} day={day} m={m} width={span} source={source(stock.code)} />}
                </div>
              )
            })}
        </div>
      </div>
      {listed && <MainlineNoon stocks={stocks} left={left + span / 2 + 120} right={right} onPick={toggle} />}
      {/* 时间线贯穿整个台面，抓哪一段都能拖。 */}
      <div className="kc-ml-now" aria-hidden="true" {...scrub} />
    </div>
  )
}

function Seal({ cell, latest }: { cell: LadderCell; latest: boolean }) {
  const { t } = useLingui()
  const { stock, state, since, opens } = cell
  const when =
    state !== 'sealed' || since === null ? t`没封住` : since === 0 && stock.auction ? t`竞价` : clockOfMinute(since)
  const said = opens > 0 ? t`${when} 炸过 ${opens} 次` : when
  return (
    <div className="kc-ml-seal" data-opens={opens || undefined} title={said}>
      <span>
        {when}
        {opens > 0 && <i>{t`炸过 ${opens} 次`}</i>}
      </span>
      {latest && state === 'sealed' && stock.sealAmount !== null && <b>{cnAmountText(stock.sealAmount)}</b>}
    </div>
  )
}
