// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { Segmented } from '../../ui/Segmented'
import {
  NEAR_WINDOW,
  nearAt,
  nearCurve,
  nearPicked,
  snapWithin,
  TAIL,
  WITHIN,
  type NearPick,
  type NearRow,
  type NearStock,
  type NearTier,
} from '../near-limit-model'
import { useRelated } from './board-focus'
import { DayScrub } from './DayScrub'
import { clockOfMinute, clockOfPull, DAY, useSlide } from './day-tape'
import { PulledNumber } from './PulledNumber'
import { ReplayButton } from './ReplayButton'
import { useReplay } from './use-replay'
import '../../styles/board-rotation.css'
import '../../styles/day-tape.css'
import '../../styles/near-limit.css'

// 「快要封板的票」（#2453「冲板监控」，进 #3124 的看板）：一只票一条跑道，右边那条线是涨停价，点越靠右离得越近，后面的尾巴是最近几分钟走过的路。
// 能拖两样：竖着的门槛（离涨停多近才算）和下面的时间；往回拖，每行写它后来碰没碰到板。只在拖和重放时动，数据刷新直接换。

export type NearLimitProps = {
  stocks: readonly NearStock[]
  empty: ReactNode
  /** 哪一天（YYYY-MM-DD）与数据到哪一分钟。 */
  day: string
  end: number
  pick: NearPick
  /** 有几只没取到时写哪些。 */
  incomplete?: string
  onPick?: (pick: NearPick) => void
  onStock?: (code: string) => void
}

const CURVE_H = 100
const TICKS = [3, 2, 1]
/** 离涨停差多少 → 跑道上从左数百分之几。 */
const spot = (gap: number) => (1 - Math.min(gap, NEAR_WINDOW) / NEAR_WINDOW) * 100

export function NearLimitView(props: NearLimitProps) {
  const { t } = useLingui()
  const { end } = props
  const related = useRelated()
  const [at, setAt] = useState<number | null>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const pulling = useRef(false)
  const lane = useRef<HTMLDivElement>(null)
  const within = drag ?? props.pick.within
  const m = Math.min(at ?? end, end)
  const mine = useMemo(() => props.stocks.filter((stock) => nearPicked(stock, props.pick)), [props.stocks, props.pick])
  const moment = useMemo(() => nearAt(mine, m, within), [mine, m, within])
  const rows = related.first(moment.rows, (row) => row.stock.code)
  const curve = useMemo(() => nearCurve(mine, end, within), [mine, end, within])
  // 跟着最新一分钟走时 at 一直是 null：每分钟刷新直接换位置，不滑。
  const list = useSlide(
    rows.map((row) => row.stock.code),
    String(at),
  )
  const [playing, setPlaying] = useReplay((ratio) => {
    setAt(ratio >= 1 ? null : Math.round(end * ratio))
    return ratio >= 1
  })

  if (props.stocks.length === 0) return <p className="kc-nl-empty">{props.empty}</p>

  const back = m < end
  const pulled = at !== null || drag !== null
  const { came, just } = moment
  const withinText = `${within.toFixed(1)}%`

  const aim = (event: PointerEvent<HTMLElement>) => {
    const box = lane.current?.getBoundingClientRect()
    if (!box || !pulling.current) return
    setDrag(snapWithin((1 - (event.clientX - box.left) / Math.max(1, box.width)) * NEAR_WINDOW))
  }
  const settle = () => {
    if (!pulling.current) return
    pulling.current = false
    if (drag !== null) props.onPick?.({ ...props.pick, within: drag })
    setDrag(null)
  }
  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    // 往右是更靠近涨停，门槛变小。
    const step = { ArrowRight: -WITHIN.step, ArrowDown: -WITHIN.step, ArrowLeft: WITHIN.step, ArrowUp: WITHIN.step }[
      event.key
    ]
    const next =
      step !== undefined ? within + step : event.key === 'Home' ? WITHIN.min : event.key === 'End' ? WITHIN.max : null
    if (next === null) return
    event.preventDefault()
    props.onPick?.({ ...props.pick, within: snapWithin(next) })
  }

  // 午休时最后一分钟是 11:30，还没到 13:00。
  const clock = (minute: number) => (minute === end ? clockOfMinute(minute) : clockOfPull(minute))
  const laterText = ({ later, stock }: NearRow) =>
    later.sealed !== null
      ? t`${clockOfMinute(later.sealed)} 封住`
      : later.hit !== null
        ? t`${clockOfMinute(later.hit)} 碰过`
        : stock.flash
          ? t`今天碰过`
          : t`没碰到`

  const row = (item: NearRow) => {
    const { stock, gap, from, burst, touched, on } = item
    const start = from === null || from > NEAR_WINDOW ? 0 : spot(from)
    const here = spot(gap)
    const away = from !== null && from < gap
    const tier = stock.tier === null ? null : stock.tier === 1 ? t`首板` : t`${stock.tier} 板`
    const burstText = burst === null ? '—' : t`${burst.toFixed(1)} 倍`
    const title = [
      stock.name,
      tier !== null && t`封住就是${tier}`,
      t`离涨停 ${gap.toFixed(2)}%`,
      burst !== null && t`近 3 分钟成交是今天平均的 ${burstText}`,
      touched && t`碰过板又开了`,
      back &&
        item.later.sealed !== null &&
        item.later.hit !== item.later.sealed &&
        t`${clockOfMinute(item.later.hit!)} 先碰过板，中间打开过`,
    ]
    return (
      <li key={stock.code} data-key={stock.code} {...related.mark(stock.code)}>
        <button
          type="button"
          className="kc-nl-row kc-nl-cols"
          data-on={on || undefined}
          title={title.filter(Boolean).join(' · ')}
          onClick={() => props.onStock?.(stock.code)}
        >
          <span className="kc-nl-who">
            <b>{stock.name}</b>
            {stock.tier !== null && stock.tier > 1 && <i data-tier>{tier}</i>}
            {touched && <i data-again>{t`炸过`}</i>}
          </span>
          <span className="kc-nl-lane">
            <i
              className="kc-nl-tail"
              data-away={away || undefined}
              style={{ left: `${Math.min(start, here)}%`, width: `${Math.abs(here - start)}%` }}
            />
            <i className="kc-nl-dot" data-away={away || undefined} style={{ left: `${here}%` }} />
          </span>
          <span>{gap.toFixed(2)}%</span>
          {back ? (
            <span className="kc-nl-later" data-hit={item.later.sealed !== null || undefined}>
              {laterText(item)}
            </span>
          ) : (
            <span data-hot={(burst !== null && burst >= 2) || undefined}>{burstText}</span>
          )}
        </button>
      </li>
    )
  }

  const peak = Math.max(1, ...curve)
  const line = curve
    .map((n, x) => {
      const y = CURVE_H - (n / peak) * CURVE_H
      return x === 0 ? `M0 ${y}` : `H${x}V${y}`
    })
    .join('')

  return (
    <div className="kc-nl" data-testid="near-limit">
      <div className="kc-br-bar">
        <Segmented
          label={t`封住是几板`}
          value={String(props.pick.tier)}
          options={[
            ['0', t`全部`],
            ['1', t`首板`],
            ['2', t`2 板`],
            ['3', t`3 板以上`],
          ]}
          onValue={(value) => props.onPick?.({ ...props.pick, tier: Number(value) as NearTier })}
        />
        <button
          type="button"
          className="kc-nl-chip"
          aria-pressed={props.pick.wide}
          title={t`算上创业板、科创板、北交所：涨 20% 或 30% 才停`}
          onClick={() => props.onPick?.({ ...props.pick, wide: !props.pick.wide })}
        >
          20%
        </button>
        <button
          type="button"
          className="kc-nl-chip"
          aria-pressed={props.pick.st}
          title={t`算上 ST 股`}
          onClick={() => props.onPick?.({ ...props.pick, st: !props.pick.st })}
        >
          ST
        </button>
        <span className="kc-br-spacer" />
        <ReplayButton
          playing={playing}
          disabled={end === 0}
          onClick={() => {
            if (!playing) setAt(0)
            setPlaying(!playing)
          }}
        />
        <span className="kc-br-clock">{`${props.day.slice(5)} ${clock(end)}`}</span>
      </div>

      <div className="kc-nl-say" data-testid="near-limit-say">
        <p>
          <b>{clock(m)}</b>
          <span>
            {t`离涨停 ${withinText} 以内`}{' '}
            <strong>
              <PulledNumber text={String(moment.on)} value={moment.on} pulled={pulled} />
            </strong>{' '}
            {t`只`}
          </span>
          {moment.again > 0 && <span className="kc-nl-again">{t`其中炸过板的 ${moment.again} 只`}</span>}
        </p>
        <p>
          {came.count === 0 ? (
            <span>{t`今天还没有票到过这么近`}</span>
          ) : (
            <>
              <span title={t`开盘就在涨停价上的，打开以后才算`}>{t`到过这么近的 ${came.count} 只`}</span>
              <span title={t`一分钟之内碰一下又打开的，不知道是哪一分钟，往回拖时不算`}>
                {t`碰到板`}{' '}
                <strong>
                  <PulledNumber text={String(came.hit)} value={came.hit} pulled={pulled} />
                </strong>
              </span>
              <span>
                {back ? t`这时封着` : end >= DAY ? t`封到收盘` : t`现在封着`}{' '}
                <strong data-hot>
                  <PulledNumber text={String(came.held)} value={came.held} pulled={pulled} />
                </strong>
              </span>
            </>
          )}
        </p>
      </div>

      {props.incomplete !== undefined && <p className="kc-nl-gap">{t`有票没取到，数会偏少：${props.incomplete}`}</p>}

      <div className="kc-dt-scroll kc-nl-scroll">
        <div className="kc-nl-sheet">
          <div className="kc-nl-axis kc-nl-cols">
            <span>{t`离涨停还差`}</span>
            <div className="kc-nl-lane" ref={lane}>
              {TICKS.map((gap) => (
                <span
                  key={gap}
                  data-edge={gap === NEAR_WINDOW || undefined}
                  data-under={Math.abs(gap - within) < 0.7 || undefined}
                  style={{ left: `${spot(gap)}%` }}
                >
                  {gap}%
                </span>
              ))}
              <span data-end>{t`涨停`}</span>
            </div>
            <span />
            <span>{back ? t`后来` : t`量能`}</span>
          </div>
          <ul ref={list}>{rows.map(row)}</ul>
          {moment.rows.length === 0 && <p className="kc-nl-empty">{t`这一分钟没有离涨停 3% 以内的`}</p>}
          <div className="kc-nl-over kc-nl-cols">
            <div className="kc-nl-lane">
              <i className="kc-nl-zone" style={{ left: `${spot(within)}%` }} />
              <span
                className="kc-nl-grip"
                role="slider"
                tabIndex={0}
                aria-label={t`离涨停多近才算`}
                aria-valuemin={WITHIN.min}
                aria-valuemax={WITHIN.max}
                aria-valuenow={within}
                aria-valuetext={withinText}
                style={{ left: `${spot(within)}%` }}
                onKeyDown={onKey}
                onPointerDown={(event) => {
                  if (event.button !== 0) return
                  pulling.current = true
                  event.currentTarget.setPointerCapture?.(event.pointerId)
                }}
                onPointerMove={aim}
                onPointerUp={settle}
                onPointerCancel={settle}
              >
                <b>{withinText}</b>
              </span>
            </div>
          </div>
        </div>
      </div>

      <p className="kc-nl-just" data-testid="near-limit-just">
        <span>{just.length > 1 ? t`刚封上 ${just.length} 只` : t`刚封上`}</span>
        {just.length === 0 && <span>—</span>}
        {just.map(({ stock, minute }) => (
          <button
            key={stock.code}
            {...related.mark(stock.code)}
            type="button"
            onClick={() => props.onStock?.(stock.code)}
          >
            {stock.name} <i>{clockOfMinute(minute)}</i>
          </button>
        ))}
      </p>

      <div className="kc-nl-time">
        <DayScrub
          label={t`看哪一分钟`}
          end={end}
          at={at}
          onAt={(next) => {
            setPlaying(false)
            setAt(next)
          }}
        />
        <svg viewBox={`0 0 ${DAY} ${CURVE_H}`} preserveAspectRatio="none" aria-hidden="true">
          <path d={`${line}V${CURVE_H}H0Z`} />
        </svg>
      </div>
      <p className="kc-nl-key">
        <span>{t`尾巴是最近 ${TAIL} 分钟走过的路`}</span>
        <span>{t`量能：近 3 分钟成交是今天平均的几倍`}</span>
      </p>
    </div>
  )
}
