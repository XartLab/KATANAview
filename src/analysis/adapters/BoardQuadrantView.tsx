// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { Segmented } from '../../ui/Segmented'
import {
  excessOf,
  firstDay,
  LABEL_H,
  LOOKS,
  orderReadingOrder,
  placeLabels,
  quadOf,
  QUADS,
  reachOf,
  spotsOf,
  spread,
  tallyOf,
  TURN_DAYS,
  type Look,
  type Quad,
  type QuadBoard,
  type QuadSpot,
} from '../board-quadrant-model'
import { formatValue } from '../format'
import { ReplayButton } from './ReplayButton'
import { useReplay } from './use-replay'
import { useSize } from './use-size'
import { BoardMemberList, type BoardMember } from './BoardMemberList'
import { labelWidth } from './label-width'
import '../../styles/board-rotation.css'
import '../../styles/day-tape.css'
import '../../styles/board-quadrant.css'
import { hoverProps } from '../../ui/hover-props'

// 「板块强弱图」（#3124）：往右是比大盘强，往上是还在变强；拖日期看板块怎么转，点一个看它走过的路和里面的票。
// 搬自 XartLab/design-pipeline examples/a-share-board 的「盘后 · 板块轮动」，数换成每日板块涨幅。
// 拖的时候点在两天之间按比例走，松手停在整天；数据刷新直接换，不加装饰动效。

export type BoardQuadrantProps = {
  boards: readonly QuadBoard[]
  /** 每天的日期（YYYY-MM-DD），跟 boards 的 days 一一对应。 */
  dates: readonly string[]
  empty: ReactNode
  kind: 'concept' | 'industry'
  onKind?: (kind: 'concept' | 'industry') => void
  look: Look
  onLook?: (look: Look) => void
  /** 藏了几个不是题材的板块；null 是这一类板块没有这个开关。 */
  hidden: number | null
  labels: boolean
  onLabels?: (labels: boolean) => void
  picked: string
  onPick?: (name: string) => void
  /** 点中的板块里的票；undefined 是在读。 */
  members: readonly BoardMember[] | undefined
  /** 成分一共几只（members 只带前几只）。 */
  total: number
  membersReason?: ReactNode
  onStock?: (symbol: string) => void
}

/** 格子到多宽才摆右边那一列名单。 */
const WIDE_MIN = 720
/** 名单里一行多高，跟 board-quadrant.css 的 .kc-bq-item 一致；标题那行 22。 */
const ITEM_H = 20
const HEAD_H = 22
/** 点离边多远（px）。 */
const PAD = 14
/** 走过的路画几天。 */
const TRAIL_DAYS = 10
const signOf = (value: number) => (value > 0 ? 'up' : value < 0 ? 'down' : undefined)
const percent = (value: number, digits: 1 | 2 = 1) => formatValue(value, 'percent', { digits, signed: true }).text

/** 两天之间按比例走；有一头没有就停在有的那头。 */
function between(row: readonly (QuadSpot | null)[], when: number): QuadSpot | null {
  const from = row[Math.floor(when)]
  const to = row[Math.ceil(when)]
  if (!from || !to) return from ?? to ?? null
  const part = when - Math.floor(when)
  return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }
}

export function BoardQuadrantView(props: BoardQuadrantProps) {
  const { t } = useLingui()
  const { boards, dates, look, picked } = props
  const [chart, size] = useSize<HTMLDivElement>()
  const [body, bodySize] = useSize<HTMLDivElement>()
  const [at, setAt] = useState<number | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  /** 只看哪一角；再点一下看全部。 */
  const [pickedCorner, setCorner] = useState<Quad | null>(null)
  const dragging = useRef(false)
  const last = dates.length - 1
  const first = Math.min(firstDay(look), Math.max(0, last))
  const place = Math.min(last, Math.max(first, at ?? last))
  const day = Math.round(place)
  const excess = useMemo(() => excessOf(boards, dates.length), [boards, dates.length])
  const spots = useMemo(() => spotsOf(excess, look), [excess, look])
  const reach = useMemo(() => reachOf(spots), [spots])
  const tally = useMemo(() => tallyOf(spots, excess, day), [spots, excess, day])
  const strips = useMemo(
    () => dates.map((_, index) => (index < first ? null : tallyOf(spots, excess, index))),
    [dates, spots, excess, first],
  )
  const [playing, setPlaying] = useReplay((ratio) => {
    setAt(ratio >= 1 ? null : first + (last - first) * ratio)
    return ratio >= 1
  })

  if (boards.length === 0 || last < firstDay(look) || spots.every((row) => row[last] === null))
    return <p className="kc-bq-empty">{props.empty}</p>

  const names: Record<Quad, string> = { lead: t`领涨`, fade: t`走弱`, lag: t`落后`, turn: t`转强` }
  const signals: Record<string, string> = {
    persistent: t`主线`,
    rising: t`新晋`,
    fading: t`退潮`,
    institutional: t`稳定`,
    hot_money: t`波动`,
  }

  const xy = (spot: QuadSpot) => ({
    x: size.width / 2 + spread(spot.x, reach.x) * (size.width / 2 - PAD),
    y: size.height / 2 - spread(spot.y, reach.y) * (size.height / 2 - PAD),
  })
  const scored = boards
    .flatMap((board, index) => {
      const spot = spots[index]![day]
      return spot ? [{ board, index, spot, score: Math.hypot(spot.x / reach.x, spot.y / reach.y) }] : []
    })
    .sort((a, b) => b.score - a.score)
  const dots = scored.map((item) => ({ ...item, ...xy(between(spots[item.index]!, place) ?? item.spot) }))
  // 画点按固定的次序：按强弱排的话，拖一天就要搬几百个节点，只动坐标才跟得上手。
  const drawn = [...dots].sort((a, b) => a.index - b.index)
  const show = hover ?? (picked || null)
  // 指着的、点中的先挂名字，再按离中心多远挂，地方大多挂几个。
  const room = Math.min(28, Math.max(6, Math.floor((size.width * size.height) / 9000)))
  const wide = bodySize.width >= WIDE_MIN
  // 宽屏右边有四张名单，没有角上的按钮：不筛，免得筛着又没处取消。
  const corner = wide ? null : pickedCorner
  // 窄的时候四角写着只数，名字让开它们。
  const corners = wide
    ? []
    : QUADS.map((quad) => {
        const width = labelWidth(`${names[quad]} ${tally[quad].count}`) + 4
        return {
          left: quad === 'lead' || quad === 'fade' ? size.width - 4 - width : 4,
          top: quad === 'lead' || quad === 'turn' ? 2 : size.height - 18,
          width,
        }
      })
  const labels = placeLabels(
    [
      ...dots.filter((dot) => dot.board.name === show),
      ...dots
        .filter((dot) => dot.board.name !== show && (corner === null || quadOf(dot.spot) === corner))
        .slice(0, room),
    ].map((dot) => ({ index: dot.index, x: dot.x, y: dot.y, width: labelWidth(dot.board.name) + 2 })),
    size,
    undefined,
    corners,
    dots,
  )
  const withName = new Set(labels.map((label) => label.index))
  const trail = (index: number, days: number) =>
    Array.from({ length: days + 1 }, (_, back) => between(spots[index]!, Math.max(first, place - days + back)))
      .flatMap((spot) => (spot ? [xy(spot)] : []))
      .map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`)
      .join(' ')

  const pick = (name: string) => props.onPick?.(name === picked ? '' : name)
  const point = (name: string) => ({
    ...hoverProps<Element>(
      () => setHover(name),
      () => setHover(null),
    ),
    onClick: () => pick(name),
  })
  const rows = Math.max(1, Math.floor((bodySize.height / QUADS.length - HEAD_H) / ITEM_H))
  const inQuad = (quad: Quad) => scored.filter((item) => quadOf(item.spot) === quad)
  const strongest = inQuad('lead').sort((a, b) => b.spot.x - a.spot.x)[0]
  const fastest = inQuad('turn').sort((a, b) => b.spot.y - a.spot.y)[0]

  const pull = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    // 头几天算不出位置，没画格：画出来的格从 first 起铺满整条。
    const spot = first + ((event.clientX - box.left) / Math.max(1, box.width)) * (dates.length - first) - 0.5
    setAt(Math.min(last, Math.max(first, spot)))
  }
  const settle = () => {
    if (!dragging.current) return
    dragging.current = false
    setAt((value) => (value === null || Math.round(value) >= last ? null : Math.round(value)))
  }
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key]
    const next =
      step !== undefined
        ? day + step
        : event.key === 'Home'
          ? first
          : event.key === 'End' || event.key === 'Escape'
            ? last
            : null
    if (next === null) return
    event.preventDefault()
    setPlaying(false)
    setAt(next >= last ? null : Math.max(first, next))
  }

  return (
    <div className="kc-bq" data-testid="board-quadrant">
      <div className="kc-br-bar">
        <Segmented
          label={t`哪类板块`}
          value={props.kind}
          options={[
            ['concept', t`概念`],
            ['industry', t`行业`],
          ]}
          onValue={(value) => props.onKind?.(value === 'industry' ? value : 'concept')}
        />
        <Segmented
          label={t`看几天的累计`}
          value={String(look)}
          options={LOOKS.map((days) => [String(days), t`近 ${days} 天`] as const)}
          onValue={(value) => props.onLook?.(value === '5' ? 5 : 10)}
        />
        {props.hidden !== null && props.hidden > 0 && (
          <button
            type="button"
            className="kc-bq-chip"
            aria-pressed={!props.labels}
            title={t`融资融券、专精特新、股权激励这类不是题材，一只票会带好几个`}
            onClick={() => props.onLabels?.(!props.labels)}
          >
            {props.labels ? t`只看题材` : t`只看题材，藏了 ${props.hidden} 个`}
          </button>
        )}
        <span className="kc-br-spacer" />
        {at !== null && !playing && (
          <button type="button" className="kc-daytape-now" onClick={() => setAt(null)}>{t`回到最新`}</button>
        )}
        <ReplayButton
          playing={playing}
          what={t`用 12 秒重放这些天`}
          disabled={last <= first}
          onClick={() => {
            // 停在整天上：点的位置跟写的日期对得上。
            if (!playing) setAt(first)
            else setAt(day >= last ? null : day)
            setPlaying(!playing)
          }}
        />
      </div>
      <p className="kc-bq-say" data-testid="quadrant-say">
        <b>{dates[day]!.slice(5)}</b>
        <span>
          {t`领涨 ${tally.lead.count} 个`}
          {strongest && (
            <>
              {' '}
              {t`最强`} <strong>{strongest.board.name}</strong>
            </>
          )}
        </span>
        <span>
          {t`转强 ${tally.turn.count} 个`}
          {fastest && (
            <>
              {' '}
              {t`最快`} <strong>{fastest.board.name}</strong>
            </>
          )}
        </span>
      </p>
      <div className="kc-bq-body" ref={body}>
        <div
          className="kc-bq-chart"
          ref={chart}
          data-picked={dots.some((dot) => dot.board.name === picked) || undefined}
        >
          {size.width > 0 && size.height > 0 && (
            <svg width={size.width} height={size.height}>
              <rect data-quad="lead" x={size.width / 2} y={0} width={size.width / 2} height={size.height / 2} />
              <rect data-quad="lag" x={0} y={size.height / 2} width={size.width / 2} height={size.height / 2} />
              <path
                className="kc-bq-axis"
                d={`M${size.width / 2} 0V${size.height}M0 ${size.height / 2}H${size.width}`}
              />
              {/* 走过的路只画指着的、点中的那一个：全画出来几条线交叉，看不出是谁的。 */}
              {dots
                .filter((dot) => dot.board.name === show)
                .map((dot) => (
                  <polyline
                    key={dot.index}
                    data-quad={quadOf(dot.spot)}
                    data-on
                    points={trail(dot.index, TRAIL_DAYS)}
                  />
                ))}
              {drawn.map((dot) => (
                <circle
                  key={dot.index}
                  data-on={dot.board.name === show || undefined}
                  data-named={withName.has(dot.index) || undefined}
                  data-off={(corner !== null && quadOf(dot.spot) !== corner) || undefined}
                  cx={dot.x}
                  cy={dot.y}
                  r={dot.board.name === show ? 5 : withName.has(dot.index) ? 4 : 2}
                  data-quad={quadOf(dot.spot)}
                  {...point(dot.board.name)}
                />
              ))}
            </svg>
          )}
          {orderReadingOrder([
            ...labels.map((label) => ({ kind: 'label' as const, label, left: label.left, top: label.top })),
            ...(wide
              ? []
              : (['turn', 'lead', 'lag', 'fade'] as const).map((quad) => {
                  const width = labelWidth(`${names[quad]} ${tally[quad].count}`) + 4
                  const right = quad === 'lead' || quad === 'fade'
                  const topRow = quad === 'lead' || quad === 'turn'
                  return {
                    kind: 'corner' as const,
                    quad,
                    left: size.width > 0 ? (right ? Math.max(4, size.width - 4 - width) : 4) : right ? 1 : 0,
                    top: size.height > 0 ? (topRow ? 2 : Math.max(2, size.height - 18)) : topRow ? 0 : LABEL_H,
                  }
                })),
          ]).map((item) => {
            if (item.kind === 'label') {
              const { label } = item
              const { name } = boards[label.index]!
              return (
                <button
                  key={`label-${label.index}`}
                  type="button"
                  className="kc-bq-name"
                  aria-pressed={name === picked}
                  style={{ left: label.left, top: label.top }}
                  {...point(name)}
                >
                  {name}
                </button>
              )
            }
            const { quad } = item
            return (
              <button
                key={`corner-${quad}`}
                type="button"
                className="kc-bq-corner"
                data-quad={quad}
                aria-pressed={corner === quad}
                title={corner === quad ? t`再点一下看全部` : t`只看${names[quad]}`}
                onClick={() => setCorner(corner === quad ? null : quad)}
              >
                {names[quad]} {tally[quad].count}
              </button>
            )
          })}
        </div>
        {wide && (
          <div className="kc-bq-list">
            {QUADS.map((quad) => {
              const { count, next } = tally[quad]
              return (
                <section key={quad} data-quad={quad}>
                  <h4>
                    <i aria-hidden="true" />
                    {names[quad]} <b>{count}</b>
                    {next !== null && (
                      <span title={t`这些天里落在这一角的板块，第二天平均比全部板块多涨多少`}>
                        {t`第二天平均`} <em data-sign={signOf(next)}>{percent(next, 2)}</em>
                      </span>
                    )}
                  </h4>
                  {inQuad(quad)
                    .slice(0, rows)
                    .map(({ board, spot, index }) => {
                      const signal = day === last ? board.signals.flatMap((id) => signals[id] ?? [])[0] : undefined
                      const now = board.days[day] ?? null
                      return (
                        <button
                          key={index}
                          type="button"
                          className="kc-bq-item"
                          aria-pressed={board.name === picked}
                          title={board.name}
                          {...point(board.name)}
                        >
                          <b>{board.name}</b>
                          <u>{signal}</u>
                          <span data-sign={signOf(spot.x)}>{percent(spot.x)}</span>
                          <span data-sign={now === null ? undefined : signOf(now)}>
                            {now === null ? '—' : percent(now)}
                          </span>
                        </button>
                      )
                    })}
                </section>
              )
            })}
          </div>
        )}
      </div>
      <p className="kc-bq-key">
        <span>{t`→ 近 ${look} 天比大盘强`}</span>
        <span>{t`↑ 比 ${TURN_DAYS} 天前更强`}</span>
        <span>{t`空心是在掉头`}</span>
        {wide && <span>{t`名单两列：近 ${look} 天比大盘、当天涨跌`}</span>}
      </p>
      <div
        className="kc-bq-days"
        role="slider"
        tabIndex={0}
        aria-label={t`看哪一天`}
        aria-valuemin={first}
        aria-valuemax={last}
        aria-valuenow={day}
        aria-valuetext={dates[day]}
        onKeyDown={onKey}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          setPlaying(false)
          dragging.current = true
          event.currentTarget.setPointerCapture?.(event.pointerId)
          pull(event)
        }}
        onPointerMove={(event) => {
          if (dragging.current) pull(event)
        }}
        onPointerUp={settle}
        onPointerCancel={settle}
        onDoubleClick={() => setAt(null)}
      >
        {strips.map((strip, index) =>
          strip ? (
            <span key={dates[index]} data-on={index === day || undefined}>
              <span className="kc-bq-stack">
                {QUADS.map((quad) => (
                  <i key={quad} data-quad={quad} style={{ flexGrow: strip[quad].count }} />
                ))}
              </span>
              <em>{index === last || index === day || (last - index) % 4 === 0 ? dates[index]!.slice(5) : ''}</em>
            </span>
          ) : null,
        )}
      </div>
      <div className="kc-bq-members" data-testid="quadrant-members">
        {picked === '' ? (
          <span>{t`点一个板块，看它走过的路和里面的票`}</span>
        ) : (
          <>
            <b>{picked}</b>
            {day !== last && <span>{t`里面的票是 ${dates[last]!.slice(5)} 的`}</span>}
            <BoardMemberList
              members={props.members}
              total={props.total}
              reason={props.membersReason}
              onStock={props.onStock}
            />
          </>
        )}
      </div>
    </div>
  )
}
