// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Segmented } from '../../ui/Segmented'
import { hoverProps } from '../../ui/hover-props'
import { isLabelBoard } from '@katanaview/market/cn-label-boards'
import { cnAmountText, formatValue } from '../format'
import {
  flowLinks,
  flowMoves,
  flowSides,
  flowSlots,
  gapsIn,
  measured,
  minutesSeen,
  SPAN_PRESETS,
  spanMinutes,
  spanOf,
  type FlowBoard,
  type FlowNode,
  type FlowStock,
  type Slot,
  type Span,
} from '../money-shift-model'
import { clockOfMinute, clockOfPull, DAY } from './day-tape'
import { SpanScrub } from './SpanScrub'
import { PulledNumber } from './PulledNumber'
import { ReplayButton } from './ReplayButton'
import { useReplay } from './use-replay'
import { useSize } from './use-size'
import '../../styles/board-rotation.css'
import '../../styles/day-tape.css'
import '../../styles/money-shift.css'

// 「资金轮动」（#3124）：左边是这一段流出的板块，右边是流进的，带子的粗细按钱数来；下面的时间条框哪一段，两边和标题里的答案一起变。
// 搬自 XartLab/design-pipeline examples/a-share-board 的「盘中 · 钱往哪走」，数换成 cn.boardFlowTrail；并进来的复盘吧与 TSP 的能力见 money-shift-model.ts。
// 只在用户拖、点、重放的时候动，每分钟的刷新直接换（行情类的面不加装饰动效，docs/agents/ui-skills.md）。

const ROW_MIN = 18
/** 一边最多几行。依据：复盘吧 Z103 流入、流出各看前 10；再多一行「其他」、一行差额。 */
const ROWS_MAX = 12
/** 中间连线两头各占多少宽（px）给名字和数，窄格少一列。 */
const SIDE = { wide: 240, narrow: 132 }
const WIDE_MIN = 620
/** 连线最细画多细（px）。 */
const LINK_MIN = 0.6

export type MoneyShiftProps = {
  boardType: 'industry' | 'concept'
  onBoardType?: (type: string) => void
  boards: readonly FlowBoard[]
  asOf: number | null
  /** 没有数据时的说明。 */
  empty: ReactNode
  incomplete?: string
  /** 起始看近几分钟（SPAN_PRESETS 里的一档）。 */
  minutes: number
  onMinutes?: (minutes: number) => void
  /** 概念里属性类的板块（融资融券、专精特新这种）看不看。 */
  labels: boolean
  onLabels?: (show: boolean) => void
  /** 点中的板块名；空是没点。 */
  picked: string
  onPick?: (name: string, side: 'inflow' | 'outflow') => void
  /** 点中的板块里谁在吸钱（放钱）；还没取到是 undefined，取不到是原因。 */
  stocks: readonly FlowStock[] | undefined
  stocksReason?: ReactNode
  onStock?: (symbol: string) => void
}

const signOf = (value: number | null) => (value === null || value === 0 ? undefined : value > 0 ? 'up' : 'down')
const points = (value: number | null) =>
  formatValue(value === null ? null : value / 100, 'percent', { signed: true, digits: 2 }).text

export function MoneyShiftView(props: MoneyShiftProps) {
  const { t } = useLingui()
  const { picked, boardType, minutes } = props
  const whole = boardType === 'industry'
  const [root, rootSize] = useSize<HTMLDivElement>()
  const [stage, size] = useSize<HTMLDivElement>()
  /** 拖出来的一段；没拖是近 minutes 分钟。 */
  const [pulled, setPulled] = useState<Span | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const shade = useId()

  const boards = useMemo(
    () => (whole || props.labels ? props.boards : props.boards.filter((board) => !isLabelBoard(board.name))),
    [props.boards, props.labels, whole],
  )
  const hidden = props.boards.length - boards.length
  const seen = useMemo(() => minutesSeen(boards), [boards])
  const gaps = useMemo(() => gapsIn(seen), [seen])
  const end = seen.at(-1) ?? 0
  const span = pulled ?? { len: minutes, to: null }
  const [from, to] = spanOf(span, end)
  const real = useMemo(() => measured(seen, [from, to]), [seen, from, to])
  const moves = useMemo(() => (real ? flowMoves(boards, seen, real) : []), [boards, seen, real])

  const wide = rootSize.width >= WIDE_MIN
  const side = wide ? SIDE.wide : SIDE.narrow
  const room = Math.max(3, Math.min(ROWS_MAX, Math.floor(size.height / ROW_MIN)))
  const sides = useMemo(() => flowSides(moves, room, whole), [moves, room, whole])
  const slots = useMemo(() => flowSlots(sides, size.height, ROW_MIN), [sides, size.height])
  // 细到半个像素的不画：看不清是哪一条，叠多了只剩一片灰。
  const links = useMemo(
    () => (whole ? flowLinks(sides, slots).filter((link) => Math.max(link.h0, link.h1) >= LINK_MIN) : []),
    [sides, slots, whole],
  )

  // 重放：框一样长，从开盘走到最后一份快照。
  const [playing, setPlaying] = useReplay((ratio) => {
    const next = Math.round(span.len + (end - span.len) * ratio)
    if (next >= end) setPulled(span.len === minutes ? null : { len: span.len, to: null })
    else if (next !== span.to) setPulled({ len: span.len, to: next })
    return next >= end
  })
  const pull = (next: Span | null) => {
    setPlaying(false)
    setPulled(next)
  }

  const name = (node: FlowNode, left: boolean) =>
    node.kind === 'board'
      ? node.name
      : node.kind === 'rest'
        ? t`其他 ${node.count} 个`
        : left
          ? t`其他来源`
          : t`其他去向`
  const lost = moves.at(-1)
  const won = moves[0]
  const topOut = lost && lost.value < 0 ? lost : null
  const topIn = won && won.value > 0 ? won : null
  const net = moves.reduce((total, row) => total + row.value, 0)
  const cold = moves.filter((row) => row.value > 0 && row.change !== null && row.change < 0)
  const day = props.asOf === null ? '' : new Date(props.asOf + 8 * 3_600_000).toISOString()
  const focus = hover ?? boards.find((board) => board.name === picked)?.code ?? null
  const pickedMove = moves.find((row) => row.name === picked)

  const bar = (
    <div className="kc-br-bar">
      <Segmented
        size="sm"
        label={t`板块类型`}
        value={boardType}
        options={[
          ['industry', t`行业`],
          ['concept', t`概念`],
        ]}
        onValue={(value) => props.onBoardType?.(value)}
      />
      <Segmented
        size="sm"
        label={t`时间跨度`}
        value={pulled === null || (pulled.len === minutes && !playing) ? String(minutes) : ''}
        options={SPAN_PRESETS.map((value) => [String(value), value === DAY ? t`全天` : t`${value} 分`] as const)}
        onValue={(value) => {
          pull(null)
          props.onMinutes?.(spanMinutes(value))
        }}
      />
      {!whole && (props.labels || hidden > 0) && (
        <button
          type="button"
          className="kc-ms-chip"
          aria-pressed={!props.labels}
          title={t`融资融券、专精特新、股权激励这类不算题材，同一只个股往往带好几个`}
          onClick={() => props.onLabels?.(!props.labels)}
        >
          {props.labels ? t`只看题材` : t`只看题材，已隐藏 ${hidden} 个`}
        </button>
      )}
      <span className="kc-br-spacer" />
      {span.to !== null && !playing && (
        <button type="button" className="kc-dt-now" onClick={() => pull(null)}>{t`回到现在`}</button>
      )}
      <ReplayButton
        playing={playing}
        disabled={end <= span.len}
        onClick={() => {
          if (!playing) setPulled({ len: span.len, to: span.len })
          setPlaying(!playing)
        }}
      />
      <span className="kc-br-clock">{day && `${day.slice(5, 10)} ${day.slice(11, 16)}`}</span>
    </div>
  )

  const amount = (value: number) => <PulledNumber text={cnAmountText(value)} value={value} pulled={pulled !== null} />
  const row = (node: FlowNode, slot: Slot, left: boolean) => {
    const label = name(node, left)
    const tone = left ? 'down' : 'up'
    const body = (
      <>
        <span className="kc-ms-name">{label}</span>
        {wide && (
          <span className="kc-ms-climb" data-dir={signOf(node.climb)}>
            {node.climb ? `${node.climb > 0 ? '↑' : '↓'}${Math.abs(node.climb)}` : ''}
          </span>
        )}
        {wide && (
          <span
            className="kc-ms-change"
            data-sign={signOf(node.change)}
            data-odd={(node.change !== null && (left ? node.change > 0 : node.change < 0)) || undefined}
          >
            {node.change === null ? '' : points(node.change)}
          </span>
        )}
        <b data-sign={tone}>{cnAmountText(node.value)}</b>
      </>
    )
    const shared = {
      className: 'kc-ms-row',
      'data-side': left ? 'out' : 'into',
      'data-kind': node.kind,
      style: { transform: `translateY(${slot.top}px)`, height: slot.height, width: side } as CSSProperties,
    }
    return node.kind === 'board' ? (
      <button
        key={`${tone}${node.id}`}
        type="button"
        {...shared}
        title={label}
        aria-pressed={node.name === picked}
        {...hoverProps(
          () => setHover(node.id),
          () => setHover(null),
        )}
        onClick={() => props.onPick?.(node.name === picked ? '' : node.name, left ? 'outflow' : 'inflow')}
      >
        {body}
      </button>
    ) : (
      <div key={`${tone}${node.id}`} {...shared}>
        {body}
      </div>
    )
  }

  if (boards.length === 0)
    return (
      <div className="kc-ms-host" ref={root}>
        {bar}
        <p className="kc-dt-none">{props.empty}</p>
      </div>
    )

  const x0 = side + 6
  const x1 = Math.max(x0 + 24, size.width - side - 6)
  const xm = (x0 + x1) / 2
  const most = Math.max(1, ...[...sides.out, ...sides.into].map((node) => node.value))
  /** 概念不连线，中间画成对着的两排条子：长短按钱数来。 */
  const beam = (node: FlowNode) => Math.max(2, ((xm - x0 - 6) * node.value) / most)
  const find = (code: string | undefined) => boards.find((board) => board.code === code)
  const pickedBoard = boards.find((board) => board.name === picked)
  const lines = pickedBoard
    ? [{ board: pickedBoard, tone: 'picked' as const }]
    : [
        { board: find(topIn?.code), tone: 'up' as const },
        { board: find(topOut?.code), tone: 'down' as const },
      ].flatMap(({ board, tone }) => (board ? [{ board, tone }] : []))
  // 写实际算到的两头：框的头落在没取到的那一段里时，跟框的不是同一分钟。
  const when = real ? `${clockOfMinute(real[0])}–${clockOfPull(real[1])}` : `${clockOfMinute(from)}–${clockOfPull(to)}`

  return (
    <div className="kc-ms-host" ref={root}>
      {bar}
      <div className="kc-ms" data-testid="money-shift" data-pulled={pulled !== null || undefined}>
        <div className="kc-ms-say">
          <p data-testid="money-say">
            <b className="kc-ms-when">{when}</b>
            {topOut && (
              <span className="kc-ms-top">
                {t`流出最多`} <b data-sign="down">{topOut.name}</b> <b data-sign="down">{amount(-topOut.value)}</b>
              </span>
            )}
            {topIn && (
              <span className="kc-ms-top">
                {t`流入最多`} <b data-sign="up">{topIn.name}</b> <b data-sign="up">{amount(topIn.value)}</b>
              </span>
            )}
            {real === null && <span>{t`这段时间没取到数据`}</span>}
          </p>
          {moves.length > 0 && (
            <p>
              {whole && (
                <span>
                  {net >= 0
                    ? t`${moves.length} 个行业合计流入 ${cnAmountText(net)}`
                    : t`${moves.length} 个行业合计流出 ${cnAmountText(-net)}`}
                </span>
              )}
              {cold.length > 0 && <span className="kc-ms-odd">{t`资金流入但没涨 ${cold.length} 个`}</span>}
            </p>
          )}
        </div>
        <div className="kc-ms-stage" ref={stage}>
          {size.width > 0 && (
            <>
              <svg width={size.width} height={size.height} aria-hidden="true">
                <defs>
                  <linearGradient id={shade}>
                    <stop offset="0" className="kc-ms-from" />
                    <stop offset="1" className="kc-ms-to" />
                  </linearGradient>
                </defs>
                {links.map((link) => {
                  const on = focus !== null && (link.from === focus || link.to === focus)
                  return (
                    <path
                      key={link.id}
                      className="kc-ms-link"
                      fill={`url(#${shade})`}
                      data-on={on || undefined}
                      data-off={(focus !== null && !on) || undefined}
                      d={`M${x0} ${link.y0.toFixed(1)}C${xm} ${link.y0.toFixed(1)} ${xm} ${link.y1.toFixed(1)} ${x1} ${link.y1.toFixed(1)}L${x1} ${(link.y1 + link.h1).toFixed(1)}C${xm} ${(link.y1 + link.h1).toFixed(1)} ${xm} ${(link.y0 + link.h0).toFixed(1)} ${x0} ${(link.y0 + link.h0).toFixed(1)}Z`}
                    />
                  )
                })}
                {(['out', 'into'] as const).flatMap((which) =>
                  sides[which].map((node, index) => {
                    const slot = slots[which][index]!
                    const tall = whole ? slot.thick : Math.min(12, slot.height - 6)
                    const long = whole ? 4 : beam(node)
                    return (
                      <rect
                        key={`${which}${node.id}`}
                        className="kc-ms-bar"
                        data-side={which}
                        data-kind={node.kind}
                        data-off={(focus !== null && focus !== node.id) || undefined}
                        x={which === 'out' ? (whole ? x0 - 4 : x0) : whole ? x1 : x1 - long}
                        y={slot.mid - tall / 2}
                        width={long}
                        height={tall}
                      />
                    )
                  }),
                )}
              </svg>
              <div className="kc-ms-side" data-side="out">
                {sides.out.map((node, index) => row(node, slots.out[index]!, true))}
              </div>
              <div className="kc-ms-side" data-side="into">
                {sides.into.map((node, index) => row(node, slots.into[index]!, false))}
              </div>
            </>
          )}
        </div>
        <p className="kc-ms-key">
          <span>{t`流出`}</span>
          <span>{whole ? t`连线按比例推算` : t`同一只个股会计入多个概念，所以不连线、不合计`}</span>
          <span>{t`流入`}</span>
        </p>
        <SpanScrub from={from} to={to} end={end} gaps={gaps} lines={lines} onSpan={pull} />
        <div className="kc-ms-foot" data-testid="money-stocks">
          {picked === '' ? (
            <span>{t`点板块，看资金流入哪些个股`}</span>
          ) : props.stocksReason ? (
            <span>{props.stocksReason}</span>
          ) : props.stocks === undefined ? (
            <span>{t`${picked}：正在读取`}</span>
          ) : (
            <>
              <span>
                <b>{picked}</b>{' '}
                {pickedMove && <b data-sign={signOf(pickedMove.value)}>{cnAmountText(pickedMove.value, true)}</b>}
              </span>
              {props.stocks.length === 0 ? (
                <span>{t`没有上榜个股`}</span>
              ) : (
                <span className="kc-ms-stocks">
                  {props.stocks.map((stock) => (
                    <button key={stock.symbol} type="button" onClick={() => props.onStock?.(stock.symbol)}>
                      {stock.name}
                      <span data-sign={signOf(stock.change)}>
                        {formatValue(stock.change, 'percent', { signed: true, digits: 2 }).text}
                      </span>
                      {stock.main !== null && <span>{t`今天主力 ${cnAmountText(stock.main, true)}`}</span>}
                      {stock.sealed && <em>{t`涨停`}</em>}
                    </button>
                  ))}
                </span>
              )}
            </>
          )}
        </div>
        {props.incomplete ? <p className="kc-ms-gaps">{t`部分分钟缺数据（留空，不补）：${props.incomplete}`}</p> : null}
      </div>
    </div>
  )
}
