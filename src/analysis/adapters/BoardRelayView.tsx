// SPDX-License-Identifier: AGPL-3.0-only
import { Segmented } from '../../ui/Segmented'
import { CN_BOARD_RELAY_WINDOWS } from '@katanaview/market/wire/cn/board-intraday'
import { useLingui } from '@lingui/react/macro'
import { memo, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Slider } from '../../ui/Slider'
import {
  changeAt,
  gainPath,
  HOLD_MAX,
  HOLD_MIN,
  lastMinute,
  relayAnswer,
  relayLegs,
  relayOrder,
  TAPE_H,
  type LimitUpMark,
  type RelayLane,
  type RelayLeg,
  type RideStat,
} from '../board-relay-model'
import { cnAmountText, formatValue } from '../format'
import { clockOfPull, DAY, ROW_H, useSlide } from './day-tape'
import { DayScrub } from './DayScrub'
import '../../styles/board-rotation.css'
import '../../styles/board-relay.css'

// 板块盘中轮动的「轮到谁」画法（#3124）：一个板块一行，灰的面是它近几分钟的涨幅，涂了色的那几段是它在领；竖线把棒子从上一个板块交到下一个。
// 拖「领够几分」、拖时间，棒子、排序和上面的答案一起变。答案直接问交易上要的：接棒时跟进去，下一棒来了走、或拿到现在，几回涨了、平均多少。
// 搬自 XartLab/design-pipeline examples/a-share-board 的「盘中 · 轮到谁」（用户 2026-12-24 点的样板格），数换成 cn.boardRelay。
// 只在用户拖的时候动，每分钟的刷新直接换（行情类的面不加装饰动效，docs/agents/ui-skills.md）。

export type BoardRelayProps = {
  boardType: string
  onBoardType?: (type: string) => void
  onView?: (view: string) => void
  /** 看近几分钟的涨幅（CN_BOARD_RELAY_WINDOWS 里的一档）。 */
  near: number
  /** lanes 是按近几分钟算的：刚换了一档、新的还没到时跟 near 不同，那句话照手里这份写。 */
  drawn?: number
  onNear?: (minutes: number) => void
  asOf: number | null
  lanes: readonly RelayLane[]
  /** 没有数据时的说明。 */
  empty: ReactNode
  incomplete?: string
  /** 领够几分钟算接到棒。 */
  hold: number
  onHold?: (minutes: number) => void
  /** 点中的板块名；空是没点。 */
  picked: string
  onPick?: (name: string) => void
  /** 点中的板块今天的涨停；还没取到是 undefined，取不到是原因。 */
  marks: readonly LimitUpMark[] | undefined
  marksReason?: ReactNode
  onStock?: (symbol: string) => void
}

const pct = (value: number | null, digits = 2) =>
  formatValue(value === null ? null : value / 100, 'percent', { signed: true, digits }).text

const signOf = (value: number | null) => (value === null || value === 0 ? undefined : value > 0 ? 'up' : 'down')

type TapeProps = { lane: RelayLane; legs: readonly RelayLeg[]; peak: number }

/** 拖的时候每一步都重新算一遍棒子，大多数行的棒没变：按内容比，没变的行不重画。 */
const sameTape = (a: TapeProps, b: TapeProps) =>
  a.lane === b.lane &&
  a.peak === b.peak &&
  a.legs.length === b.legs.length &&
  a.legs.every((leg, index) => leg.from === b.legs[index]!.from && leg.to === b.legs[index]!.to)

const Tape = memo(function Tape({ lane, legs, peak }: TapeProps) {
  const all = useMemo(() => gainPath(lane.trail, peak), [lane, peak])
  return (
    <svg className="kc-rl-svg" viewBox={`0 0 ${DAY} ${TAPE_H}`} preserveAspectRatio="none" aria-hidden="true">
      <path className="kc-rl-base" d={`M0 ${TAPE_H - 1}H${lane.trail.at(-1)?.m ?? 0}`} />
      <path className="kc-rl-all" d={all} />
      {legs.map((leg) => (
        <g key={leg.from} className="kc-rl-leg">
          <path d={gainPath(lane.trail, peak, leg.from, leg.to)} />
          <rect x={leg.from} y={TAPE_H - 2} width={leg.to - leg.from + 1} height={2} />
        </g>
      ))}
    </svg>
  )
}, sameTape)

export function BoardRelayView(props: BoardRelayProps) {
  const { t } = useLingui()
  const { lanes, picked, near, drawn = near } = props
  // 拖着的时候先在这里走，松手才写回去存。
  const [draft, setDraft] = useState<number | null>(null)
  const [pulled, setPulled] = useState<number | null>(null)
  const hold = draft ?? props.hold
  const end = useMemo(() => lastMinute(lanes), [lanes])
  const at = pulled !== null && pulled < end ? pulled : null
  const until = at ?? end
  const legs = useMemo(() => relayLegs(lanes, hold, until), [lanes, hold, until])
  const answer = useMemo(() => relayAnswer(lanes, legs, until), [lanes, legs, until])
  const shown = useMemo(() => relayOrder(lanes, legs, until), [lanes, legs, until])
  const peak = useMemo(
    () => Math.max(0, ...lanes.flatMap((lane) => lane.trail.map((point) => point.gain ?? 0))),
    [lanes],
  )
  const order = useMemo(() => shown.map((lane) => lane.code), [shown])
  const cause = `${hold}@${at ?? 'now'}`
  const list = useSlide(order, cause)
  const place = new Map(order.map((code, index) => [code, index]))
  const nameOf = (code: string) => lanes.find((lane) => lane.code === code)?.name ?? code
  const closed = end >= DAY

  /** 拖到的那一刻一个板块都没取到（服务那时没开着）。 */
  const dark = at !== null && lanes.every((lane) => changeAt(lane, until) === null)

  const ride = (tone: 'next' | 'end', what: string, stat: RideStat) => (
    <p className="kc-daytape-rate" data-testid={`relay-${tone}`}>
      <span>{what}</span>
      <span className="kc-daytape-rate-bar" aria-hidden="true">
        <i style={{ transform: `scaleX(${stat.total > 0 ? stat.up / stat.total : 0})` }} />
      </span>
      <span>
        {stat.total > 0 ? t`${stat.total} 回 ${stat.up} 回涨` : dark && tone === 'end' ? t`没取到` : t`还没有`}
      </span>
      <b data-sign={signOf(stat.mean)}>{pct(stat.mean)}</b>
    </p>
  )

  const day = props.asOf === null ? '' : new Date(props.asOf + 8 * 3_600_000).toISOString()
  const bar = (
    <div className="kc-br-bar">
      <Segmented
        size="sm"
        label={t`板块类型`}
        value={props.boardType}
        options={[
          ['industry', t`行业`],
          ['concept', t`概念`],
        ]}
        onValue={(value) => props.onBoardType?.(value)}
      />
      <Segmented
        size="sm"
        label={t`画法`}
        value="relay"
        options={[
          ['lines', t`曲线`],
          ['relay', t`轮到谁`],
        ]}
        onValue={(value) => props.onView?.(value)}
      />
      <Segmented
        size="sm"
        label={t`看近几分钟的涨幅`}
        value={String(near)}
        options={CN_BOARD_RELAY_WINDOWS.map((minutes) => [String(minutes), t`近 ${minutes} 分`] as const)}
        onValue={(value) => props.onNear?.(Number(value))}
      />
      <span className="kc-br-spacer" />
      <span className="kc-br-clock">{day && `${day.slice(5, 10)} ${day.slice(11, 16)}`}</span>
    </div>
  )

  if (lanes.length === 0)
    return (
      <div className="kc-rl-host">
        {bar}
        <p className="kc-daytape-none">{props.empty}</p>
      </div>
    )

  return (
    <div className="kc-rl-host">
      {bar}
      <div
        className="kc-daytape kc-rl"
        data-testid="board-relay"
        style={{ '--dt-at': (at ?? DAY) / DAY, '--rl-rows': shown.length } as CSSProperties}
      >
        <div className="kc-daytape-head">
          <div className="kc-daytape-ask">
            <span>{t`近 ${drawn} 分涨得最多，连着`}</span>
            <span className="kc-daytape-slider">
              <Slider
                label={t`连着领够几分钟算接棒`}
                value={hold}
                min={HOLD_MIN}
                max={HOLD_MAX}
                step={1}
                onValue={setDraft}
                onCommit={(value) => {
                  setDraft(null)
                  props.onHold?.(value)
                }}
              />
            </span>
            <b className="kc-rl-hold">{t`${hold} 分`}</b>
            <span>{t`算接棒`}</span>
          </div>
          <div className="kc-daytape-say">
            <div className="kc-rl-now" data-testid="relay-now">
              {answer.now ? (
                <p>
                  <b title={nameOf(answer.now.code)}>{nameOf(answer.now.code)}</b>
                  <span>{t`领了 ${answer.now.minutes} 分`}</span>
                </p>
              ) : (
                <p>
                  <b data-none="">
                    {at === null ? t`现在没人领` : dark ? t`${clockOfPull(at)} 没取到` : t`${clockOfPull(at)} 没人领`}
                  </b>
                </p>
              )}
              <p>
                <span>{t`传了 ${answer.legs} 棒`}</span>
                {answer.usual !== null && <span>{t`一棒一般 ${answer.usual} 分`}</span>}
              </p>
            </div>
            <div className="kc-daytape-rates">
              {ride('next', t`接棒时跟，下一棒来就走`, answer.toNext)}
              {ride(
                'end',
                at !== null
                  ? t`接棒时跟，拿到 ${clockOfPull(at)}`
                  : closed
                    ? t`接棒时跟，拿到收盘`
                    : t`接棒时跟，拿到现在`,
                answer.toEnd,
              )}
            </div>
          </div>
        </div>
        <div className="kc-daytape-scroll">
          <div className="kc-daytape-axis kc-daytape-cols">
            <DayScrub label={t`看哪一刻领到谁`} end={end} at={at} onAt={setPulled} />
            <span className="kc-daytape-th kc-rl-led">{t`领了`}</span>
            <span className="kc-daytape-th" title={t`最后一次接棒到这一刻`}>
              {t`接棒后`}
            </span>
            <span className="kc-daytape-th">{t`涨跌`}</span>
            <span className="kc-daytape-th kc-rl-flow">{t`净流入`}</span>
          </div>
          <div className="kc-daytape-body">
            <ul className="kc-daytape-list" ref={list}>
              {shown.map((lane) => {
                const own = legs.filter((leg) => leg.code === lane.code)
                const led = own.reduce((sum, leg) => sum + leg.to - leg.from + 1, 0)
                const turns = own.filter((leg) => !leg.again).length
                const change = changeAt(lane, until)
                // 最后一次接棒、认出来那一分钟到此刻，跟答案里「拿到现在」是同一个数。
                const seen = own.at(-1)?.seen
                const start = seen === undefined || seen >= until ? null : changeAt(lane, seen)
                const since = start === null || change === null ? null : change - start
                const on = picked !== '' && lane.name === picked
                return (
                  <li
                    key={lane.code}
                    data-key={lane.code}
                    data-led={own.length > 0 || undefined}
                    data-now={answer.now?.code === lane.code || undefined}
                    data-picked={on || undefined}
                  >
                    <button
                      type="button"
                      className="kc-daytape-row kc-daytape-cols"
                      title={lane.name}
                      aria-pressed={on}
                      onClick={() => props.onPick?.(on ? '' : lane.name)}
                    >
                      <span className="kc-daytape-name">
                        <span>{lane.name}</span>
                        {/* 右边「接棒后」只写最后一次的，接过几次棒写在名字旁，跟上面的回数对得上。 */}
                        {turns > 1 && (
                          <em className="kc-rl-turns" title={t`接了 ${turns} 次棒`}>
                            ×{turns}
                          </em>
                        )}
                      </span>
                      <span className="kc-rl-tape">
                        <Tape lane={lane} legs={own} peak={peak} />
                        {on &&
                          props.marks?.map((mark) => (
                            <i
                              key={mark.symbol}
                              className="kc-rl-dot"
                              data-later={mark.m > until || undefined}
                              style={{ left: `${(mark.m / DAY) * 100}%` }}
                            />
                          ))}
                      </span>
                      <span className="kc-rl-num kc-rl-led">{led > 0 ? t`${led} 分` : ''}</span>
                      <b className="kc-rl-num" data-sign={signOf(since)}>
                        {since === null ? '' : pct(since)}
                      </b>
                      <b className="kc-rl-num" data-sign={signOf(change)}>
                        {pct(change)}
                      </b>
                      {/* 净流入只有最后一次的：往回拖时不写，免得把后来的数当成那时的。 */}
                      <span className="kc-rl-num kc-rl-flow">
                        {at === null && lane.flow !== null ? cnAmountText(lane.flow, true) : ''}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            <div className="kc-daytape-cursor kc-daytape-cols" aria-hidden="true">
              <span />
              <span>
                <svg
                  key={`${hold}|${order.join()}`}
                  className="kc-rl-batons"
                  data-pulled={draft !== null || at !== null || undefined}
                  viewBox={`0 0 ${DAY} ${shown.length * ROW_H}`}
                  preserveAspectRatio="none"
                >
                  {legs.slice(1).map((leg, index) => {
                    const before = legs[index]!
                    // 上一棒早停了、中间空着的，不画交接。
                    if (before.code === leg.code || leg.from - before.to > HOLD_MIN) return null
                    const from = (place.get(before.code) ?? 0) * ROW_H + ROW_H - 3
                    const to = (place.get(leg.code) ?? 0) * ROW_H + ROW_H - 3
                    return <path key={leg.from} d={`M${leg.from} ${from}V${to}`} />
                  })}
                </svg>
                {at !== null && <i style={{ left: `${(at / DAY) * 100}%` }} />}
              </span>
            </div>
          </div>
        </div>
        <div className="kc-rl-foot" data-testid="relay-limit-up">
          {picked === '' ? (
            <span>{t`点一行，看这个板块今天谁涨停`}</span>
          ) : props.marksReason ? (
            <span>{props.marksReason}</span>
          ) : props.marks === undefined ? (
            <span>{t`${picked}：正在读取`}</span>
          ) : props.marks.length === 0 ? (
            <span>{t`${picked}：今天没有涨停`}</span>
          ) : (
            <>
              <span>{t`${picked} 涨停 ${props.marks.length} 只`}</span>
              <span className="kc-rl-stocks">
                {props.marks.map((mark) => (
                  <button key={mark.symbol} type="button" onClick={() => props.onStock?.(mark.symbol)}>
                    <time>{mark.clock}</time>
                    {mark.name}
                    {mark.streak !== null && mark.streak > 1 && <em>{t`${mark.streak}板`}</em>}
                  </button>
                ))}
              </span>
            </>
          )}
        </div>
        {props.incomplete ? <p className="kc-rl-gap">{t`有缺的分钟（照实断开，不补）：${props.incomplete}`}</p> : null}
      </div>
    </div>
  )
}
