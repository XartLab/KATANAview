// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { exitTrial } from '@katanaview/market/backtest-exit-trial'
import { Play, SkipForward } from 'lucide-react'
import { useCallback, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import type { BacktestResult, BacktestTrade } from '../../connections/sources/research'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { money, percent, ratio, signed } from '../kit/number-text'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { rankAt, type Target } from './trade-field-draw'
import { eatenByFee, endOf, marksOf, orderOf, readingOf, scaleOf, type Order } from './trade-field-model'
import { TradeFieldRule } from './TradeFieldRule'
import { trialBars } from './trial-model'
import { useTradeStage } from './use-trade-stage'
import '../../styles/contour-ground.css'
import '../../styles/trade-field.css'

const NO_BARS = { open: [], high: [], low: [] }

/** 「复盘」页：每一笔画成一根竖线，拖止损止盈当场重算，按一下从头放一遍。 */
export function TradeField({
  run,
  result,
  onTrade,
  onTime,
  children,
}: {
  run: StrategyRun
  result: BacktestResult
  /** 点一笔，图表跳过去。没有是这份报告不在图上。 */
  onTrade?: ((trade: BacktestTrade) => void) | undefined
  onTime?: ((time: number | null) => void) | undefined
  /** 排在最右边的按钮。 */
  children?: ReactNode
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const canvas = useRef<HTMLCanvasElement>(null)
  const net = useRef<HTMLElement>(null)
  const [rule, setRule] = useState({ stop: 0, target: 0 })
  const [order, setOrder] = useState<Order>('time')
  const [range, setSelection] = useState<readonly [number, number] | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const press = useRef<{ rank: number; moved: boolean } | null>(null)
  const sent = useRef(0)

  const market = run.request ?? run.pineMarket
  const bars = useMemo(() => trialBars(market), [market])
  const tick = Number(market?.tickSize) || undefined
  const trial = useCallback(
    (stop: number, target: number) => {
      const charges = result.funding?.kind === 'ok' ? result.funding.charges : undefined
      const percentRule = (value: number) => ({ unit: 'percent', value: value > 0 ? value : null }) as const
      return exitTrial(result.trades, bars ?? NO_BARS, percentRule(stop), percentRule(target), {
        fills: result.fills,
        charges,
        tick,
      }).rows
    },
    [result, bars, tick],
  )
  const base = useMemo(() => trial(0, 0), [trial])
  const marks = useMemo(() => marksOf(result.trades, base), [result.trades, base])
  const scale = useMemo(() => scaleOf(marks, base), [marks, base])
  const trying = bars !== null && (rule.stop > 0 || rule.target > 0)
  const selection = range && range[1] < marks.length ? range : null
  const rows = useMemo(() => (trying ? trial(rule.stop, rule.target) : base), [trying, trial, rule, base])
  const ranks = useMemo(() => orderOf(rows, order), [rows, order])
  const target = useMemo((): Target => {
    const count = rows.length
    const next: Target = {
      rank: new Float64Array(count),
      end: new Float64Array(count),
      low: new Float64Array(count),
      high: new Float64Array(count),
      tone: new Uint8Array(count),
      cut: new Uint8Array(count),
      curve: new Float64Array(count),
      ghost: new Float64Array(count),
      gross: new Float64Array(count),
      scale,
      selection,
      trying,
    }
    let total = 0
    let before = 0
    let paid = 0
    ranks.forEach((index, rank) => {
      const row = rows[index]!
      const mark = marks[index]!
      total += row.test
      before += row.actual
      paid += mark.commission
      next.rank[index] = rank
      next.end[index] = endOf(mark, row.test)
      next.low[index] = row.outcome === 'stop' ? Math.max(mark.low, -rule.stop) : mark.low
      next.high[index] = row.outcome === 'target' ? Math.min(mark.high, rule.target) : mark.high
      next.tone[index] = row.test > 0 ? 1 : eatenByFee(mark, row.test) ? 2 : 0
      next.cut[index] = row.outcome === 'kept' ? 0 : 1
      next.curve[rank] = total
      next.ghost[rank] = before
      next.gross[rank] = total + paid
    })
    return next
  }, [rows, ranks, marks, scale, selection, trying, rule])
  const reading = useMemo(() => {
    // 回撤按时间算，跟现在怎么排无关。
    const picked = (selection ? ranks.slice(selection[0], selection[1] + 1) : [...ranks]).sort((a, b) => a - b)
    return readingOf(
      picked.map((index) => marks[index]!),
      picked.map((index) => rows[index]!),
    )
  }, [selection, ranks, marks, rows])

  const shownNet = selection ? reading.net : null
  const onStep = useCallback(
    (rank: number, total: number, replaying: boolean) => {
      if (net.current) {
        const value = shownNet ?? total
        net.current.textContent = signed(value)
        net.current.dataset.pnl = value > 0 ? 'up' : value < 0 ? 'down' : 'flat'
      }
      if (!replaying || rank === sent.current) return
      sent.current = rank
      onTime?.(marks[ranks[rank]!]?.trade.entryTime ?? null)
    },
    [shownNet, marks, ranks, onTime],
  )
  const rules = useMemo(() => [rule.target, -rule.stop].filter((value) => value !== 0), [rule])
  const feeText = t`手续费 ${scale.fee.toFixed(2)}%`
  const feeTotal = t`手续费 ${Math.round(marks.reduce((sum, mark) => sum + mark.commission, 0))}`
  const { box, replay, replaying } = useTradeStage(canvas, target, hover, feeText, feeTotal, rules, onStep)
  if (rows.length === 0)
    return (
      <div className="kc-recap-field kc-contour">
        <div className="kc-recap-head">
          <p className="kc-backtest-note">{t`还没有已平仓的交易。`}</p>
          <span>{children}</span>
        </div>
      </div>
    )

  const rankOf = (event: PointerEvent<HTMLElement>) =>
    rankAt(box, event.clientX - event.currentTarget.getBoundingClientRect().left, rows.length)
  const show = (rank: number | null) => {
    setHover(rank)
    onTime?.(rank === null ? null : (marks[ranks[rank]!]?.trade.entryTime ?? null))
  }
  const at = hover === null ? null : (ranks[hover] ?? null)
  const pointed = at == null ? null : { mark: marks[at]!, row: rows[at]! }
  return (
    <div className="kc-recap-field" data-trying={trying || undefined}>
      <div className="kc-recap-head">
        <strong ref={net} data-field="net">
          {signed(reading.net)}
        </strong>
        <dl>
          <dt>{selection ? t`选中` : t`进场`}</dt>
          <dd>{reading.count}</dd>
          <dt title={t`分几次平掉的，算一次进场`}>{t`胜率（按进场）`}</dt>
          <dd>{percent(reading.winRate)}</dd>
          <dt>{t`盈亏比`}</dt>
          <dd>{ratio(reading.profitFactor)}</dd>
          <dt>{t`最大回撤`}</dt>
          <dd>{money(reading.maxDrawdown)}</dd>
        </dl>
        <span>
          <Button size="sm" onClick={replay}>
            {replaying ? <SkipForward size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
            {replaying ? t`直接看结果` : t`从头放一遍`}
          </Button>
          <Segmented
            size="sm"
            label={t`交易排列`}
            value={order}
            onValue={(value) => {
              setOrder(value as Order)
              setSelection(null)
            }}
            options={[
              ['time', t`按时间`],
              ['pnl', t`按盈亏`],
            ]}
          />
          {children}
        </span>
      </div>
      <div
        className="kc-recap-stage"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          press.current = { rank: rankOf(event), moved: false }
        }}
        onPointerMove={(event) => {
          const rank = rankOf(event)
          const from = press.current
          if (from && (from.moved || Math.abs(rank - from.rank) > 1)) {
            from.moved = true
            setSelection([Math.min(from.rank, rank), Math.max(from.rank, rank)])
          }
          if (rank !== hover && !replaying) show(rank)
        }}
        onPointerUp={(event) => {
          const from = press.current
          press.current = null
          if (!from || from.moved) return
          if (selection) return setSelection(null)
          onTrade?.(marks[ranks[rankOf(event)]!]!.trade)
        }}
        onPointerCancel={() => (press.current = null)}
        onPointerLeave={() => !replaying && show(null)}
      >
        <canvas ref={canvas} role="img" aria-label={t`每笔交易途中的最高浮盈、最低浮亏和平仓位置`} />
        {bars && box.width > 0 && (
          <>
            <TradeFieldRule
              kind="target"
              value={rule.target}
              box={box}
              scale={scale}
              onValue={(value) => setRule((old) => ({ ...old, target: value }))}
            />
            <TradeFieldRule
              kind="stop"
              value={rule.stop}
              box={box}
              scale={scale}
              onValue={(value) => setRule((old) => ({ ...old, stop: value }))}
            />
          </>
        )}
        <p className="kc-recap-read" data-field="read">
          {pointed ? (
            <>
              <span>
                #{pointed.mark.trade.id + 1} {pointed.mark.trade.side === 'long' ? t`多` : t`空`}{' '}
                {formatMonthDayMinute(pointed.mark.trade.entryTime, zone)}
              </span>
              <b data-pnl={pointed.row.test > 0 ? 'up' : 'down'}>{signed(pointed.row.test)}</b>
              <span>{t`途中最多 +${pointed.mark.high.toFixed(2)}% / ${pointed.mark.low.toFixed(2)}%`}</span>
            </>
          ) : trying ? (
            <span>{t`试算，按 K 线高低估。原来 ${signed(reading.actualNet)}`}</span>
          ) : null}
        </p>
      </div>
    </div>
  )
}
