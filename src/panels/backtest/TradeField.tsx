// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { exitTrial } from '@katanaview/market/backtest-exit-trial'
import { Play, SkipForward } from 'lucide-react'
import { useCallback, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { BacktestResult, BacktestTrade } from '../../connections/sources/research'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { money, percent, ratio, signed } from '../kit/number-text'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { rankAt, type Target } from './trade-field-draw'
import { eatenByFee, endOf, marksOf, orderOf, readingOf, scaleOf, type Order, type Reading } from './trade-field-model'
import { TradeFieldRule } from './TradeFieldRule'
import { trialBars } from './trial-model'
import { useTradeStage } from './use-trade-stage'
import '../../styles/trade-field.css'

const NO_BARS = { open: [], high: [], low: [] }

/** 「复盘」页：每一笔画成一根竖线，拖止损止盈当场重算，按一下从头放一遍。 */
export function TradeField({
  run,
  result,
  onTrade,
  onTime,
}: {
  run: StrategyRun
  result: BacktestResult
  /** 点一笔，图表跳过去。没有是这份报告不在图上。 */
  onTrade?: ((trade: BacktestTrade) => void) | undefined
  onTime?: ((time: number | null) => void) | undefined
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const canvas = useRef<HTMLCanvasElement>(null)
  const net = useRef<HTMLElement>(null)
  const [rule, setRule] = useState({ stop: 0, target: 0 })
  const [order, setOrder] = useState<Order>('time')
  const [selection, setSelection] = useState<readonly [number, number] | null>(null)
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
      scale,
      selection,
      trying,
    }
    let total = 0
    let before = 0
    ranks.forEach((index, rank) => {
      const row = rows[index]!
      const mark = marks[index]!
      total += row.test
      before += row.actual
      next.rank[index] = rank
      next.end[index] = endOf(mark, row.test)
      next.low[index] = row.outcome === 'stop' ? Math.max(mark.low, -rule.stop) : mark.low
      next.high[index] = row.outcome === 'target' ? Math.min(mark.high, rule.target) : mark.high
      next.tone[index] = row.test > 0 ? 1 : eatenByFee(mark, row.test) ? 2 : 0
      next.cut[index] = row.outcome === 'kept' ? 0 : 1
      next.curve[rank] = total
      next.ghost[rank] = before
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
  const { box, replay, replaying } = useTradeStage(canvas, target, hover, feeText, rules, onStep)
  if (rows.length === 0) return <p className="kc-backtest-note">{t`还没有已平仓的交易。`}</p>

  const rankOf = (event: PointerEvent<HTMLElement>) =>
    rankAt(box, event.clientX - event.currentTarget.getBoundingClientRect().left, rows.length)
  const show = (rank: number | null) => {
    setHover(rank)
    onTime?.(rank === null ? null : (marks[ranks[rank]!]?.trade.entryTime ?? null))
  }
  const at = hover === null ? null : ranks[hover]
  const pointed = at == null ? null : { mark: marks[at]!, row: rows[at]! }
  return (
    <div className="kc-recap" data-trying={trying || undefined}>
      <div className="kc-recap-story">
        <strong className="kc-recap-net" ref={net} data-field="net">
          {signed(reading.net)}
        </strong>
        <p className="kc-recap-verdict" data-field="verdict">
          <Verdict reading={reading} />
        </p>
        <MoneyBars reading={reading} />
        <dl className="kc-recap-facts">
          <dt title={t`分几次平掉的，算一次进场`}>{t`胜率（按进场）`}</dt>
          <dd>{percent(reading.winRate)}</dd>
          <dt>{t`盈亏比`}</dt>
          <dd>{ratio(reading.profitFactor)}</dd>
          <dt>{t`最大回撤`}</dt>
          <dd>{money(reading.maxDrawdown)}</dd>
          <dt>{selection ? t`选中` : t`进场次数`}</dt>
          <dd>{reading.count}</dd>
        </dl>
        <div className="kc-recap-tools">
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
        </div>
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

function Verdict({ reading }: { reading: Reading }) {
  const { t } = useLingui()
  const { verdict, eaten, best } = reading
  if (verdict === 'feeAte')
    return eaten > 0
      ? t`方向是赚的，被手续费吃光。${eaten} 笔赚到了价差，不够付手续费。`
      : t`方向是赚的，被手续费吃光。`
  if (verdict === 'noEdge') return t`不算手续费也是亏的。`
  if (verdict === 'fewWins') return t`全靠最大的 5 笔，它们一共赚 ${money(best)}。`
  if (verdict === 'pays') return t`付完手续费还赚，不靠少数几笔。`
  return t`不赚不亏。`
}

/** 钱去哪了：上面一条是价差赚的或亏的，下面一条是手续费，同一把尺。 */
function MoneyBars({ reading }: { reading: Reading }) {
  const { t } = useLingui()
  const most = Math.max(Math.abs(reading.gross), reading.commission, 1e-9)
  const bar = (id: string, name: string, value: number, tone: string) => (
    <div key={id} data-money={id}>
      <span>{name}</span>
      <b>{signed(value)}</b>
      <i data-tone={tone} style={{ transform: `scaleX(${Math.abs(value) / most})` }} />
    </div>
  )
  return (
    <div className="kc-recap-money" role="group" aria-label={t`钱去哪了`}>
      {bar('gross', t`买卖价差`, reading.gross, reading.gross >= 0 ? 'up' : 'down')}
      {bar('fee', t`手续费`, -reading.commission, 'fee')}
    </div>
  )
}
