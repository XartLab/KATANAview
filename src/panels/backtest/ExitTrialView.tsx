// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid } from '@katana-ui/react/blocks'
import { MatrixHeat } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import {
  exitTrial,
  trialAxes,
  trialGrid,
  trialSummary,
  type TrialOutcome,
  type TrialRow,
  type TrialUnit,
} from '@katanaview/market/backtest-exit-trial'
import { useMemo, useState } from 'react'
import type { BacktestResult, BacktestTrade } from '../../connections/sources/research'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { signed } from '../kit/number-text'
import { focusChartTrade } from '../kit/order/trade-focus'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { ListColumn } from '../kit/table/ListTable'
import { ruleOf, trialBars } from './trial-model'
import { TrialPlot } from './TrialPlot'
import '../../styles/backtest-trial.css'

// 「止损止盈」页：照 TradesViz 的 Stop Loss / Profit Target Simulator（口径与取舍见 packages/market/src/backtest-exit-trial.ts
// 头注释和 docs 里的原型对照）。自上而下：试算条、头条一句、变了什么、实际对比试算、累计盈亏、别的止损止盈格子、逐笔表。

type Pair = { stop: number; target: number }
type Line = { row: TrialRow; trade: BacktestTrade }

export function ExitTrialView({
  run,
  result,
  workspaceId,
  detached,
}: {
  run: StrategyRun
  result: BacktestResult
  workspaceId: string
  detached: boolean
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [unit, setUnit] = useState<TrialUnit>('percent')
  const [typed, setTyped] = useState<Pair>({ stop: 0, target: 0 })
  // 点格子：整页换成那一组；「回到你的设置」撤掉。
  const [picked, setPicked] = useState<Pair | null>(null)
  const market = run.request ?? run.pineMarket
  const bars = useMemo(() => trialBars(market), [market])
  const trades = result.trades
  const shown = picked ?? typed
  const options = useMemo(
    () => ({
      fills: result.fills,
      charges: result.funding?.kind === 'ok' ? result.funding.charges : undefined,
      tick: Number(market?.tickSize) || undefined,
    }),
    [result.fills, result.funding, market?.tickSize],
  )
  const trial = useMemo(
    () => bars && exitTrial(trades, bars, ruleOf(unit, shown.stop), ruleOf(unit, shown.target), options),
    [bars, trades, unit, shown.stop, shown.target, options],
  )
  const summary = useMemo(() => (trial ? trialSummary(trial.rows) : null), [trial])
  const axes = useMemo(
    () => (bars ? trialAxes(trades, bars, unit, options) : { stops: [], targets: [] }),
    [bars, trades, unit, options],
  )
  const grid = useMemo(
    () => (bars ? trialGrid(trades, bars, unit, axes.stops, axes.targets, options) : []),
    [bars, trades, unit, axes, options],
  )
  if (!bars || !trial || !summary)
    return <p className="kc-backtest-note">{t`这份回测没有保留 K 线，做不了止损止盈试算。`}</p>
  if (summary.actual.trades === 0) return <p className="kc-backtest-note">{t`还没有已平仓的交易可试算。`}</p>

  const lines: Line[] = trial.rows.map((row) => ({ row, trade: trades[row.index]! }))
  const off = t({ message: '关', context: 'exit rule off' })
  const on = shown.stop > 0 || shown.target > 0
  const diff = summary.test.net - summary.actual.net
  const count = summary.actual.trades
  const headline = !on
    ? t`没设止损止盈：这 ${count} 笔的净盈亏 ${signed(summary.actual.net)}，跟报告的已平仓净盈亏一样。`
    : diff >= 0
      ? t`这 ${count} 笔上，试算净盈亏 ${signed(summary.test.net)}，实际 ${signed(summary.actual.net)}，好 ${signed(diff)}。`
      : t`这 ${count} 笔上，试算净盈亏 ${signed(summary.test.net)}，实际 ${signed(summary.actual.net)}，差 ${signed(-diff)}。`
  const outcomeText: Record<TrialOutcome, string> = { stop: t`止损`, target: t`止盈`, kept: t`沿用实际` }
  const pairText = (pair: Pair) =>
    `${pair.stop > 0 ? pair.stop : off}${unit === 'percent' && pair.stop > 0 ? '%' : ''} / ${pair.target > 0 ? pair.target : off}${unit === 'percent' && pair.target > 0 ? '%' : ''}`
  const num = (value: number | null) => (value === null ? '—' : signed(value))
  const rate = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)}%`)
  const factor = (value: number | null) => (value === null ? '—' : value.toFixed(2))
  const compare: [string, string, string][] = [
    [t`净盈亏`, num(summary.actual.net), num(summary.test.net)],
    [t`胜率`, rate(summary.actual.winRate), rate(summary.test.winRate)],
    [t`平均盈利`, num(summary.actual.avgWin), num(summary.test.avgWin)],
    [t`平均亏损`, num(summary.actual.avgLoss), num(summary.test.avgLoss)],
    [t`盈亏比`, factor(summary.actual.profitFactor), factor(summary.test.profitFactor)],
    [t`最大单笔亏损`, num(summary.actual.largestLoss), num(summary.test.largestLoss)],
    [t`最大回撤`, num(summary.actual.maxDrawdown), num(summary.test.maxDrawdown)],
  ]
  const changed: [string, number, number | null, number | null, number | null][] = [
    [t`止损平掉`, summary.stop.trades, summary.stop.helped, summary.stop.hurt, summary.stop.change],
    [t`止盈平掉`, summary.target.trades, summary.target.helped, summary.target.hurt, summary.target.change],
    [t`都没碰到`, summary.kept.trades, null, null, null],
  ]
  const open = (trade: BacktestTrade | undefined) => {
    if (trade && !detached) focusChartTrade(workspaceId, run, trade)
  }
  const columns: ListColumn<Line>[] = [
    { id: 'id', label: '#', width: 36, type: 'number', value: ({ trade }) => trade.id + 1 },
    {
      id: 'side',
      label: t`方向`,
      width: 42,
      type: 'side',
      value: ({ trade }) => (trade.side === 'long' ? 'buy' : 'sell'),
      text: ({ trade }) => (trade.side === 'long' ? t`多` : t`空`),
    },
    {
      id: 'entry',
      label: t`进场`,
      width: 138,
      type: 'time',
      value: ({ trade }) => trade.entryTime,
      text: ({ trade }) => formatDateTime(trade.entryTime, zone),
    },
    { id: 'outcome', label: t`结果`, width: 84, text: ({ row }) => outcomeText[row.outcome] },
    {
      id: 'actual',
      label: t`实际`,
      width: 76,
      align: 'end',
      type: 'pnl',
      value: ({ row }) => row.actual,
      text: ({ row }) => signed(row.actual),
    },
    {
      id: 'test',
      label: t`试算`,
      width: 76,
      align: 'end',
      type: 'pnl',
      value: ({ row }) => row.test,
      text: ({ row }) => signed(row.test),
    },
    {
      id: 'change',
      label: t`变化`,
      width: 76,
      align: 'end',
      type: 'pnl',
      value: ({ row }) => row.test - row.actual,
      text: ({ row }) => signed(row.test - row.actual),
    },
  ]
  const setUnitReset = (next: TrialUnit) => {
    setUnit(next)
    setTyped({ stop: 0, target: 0 })
    setPicked(null)
  }
  const field = (key: keyof Pair, caption: string, label: string) => (
    <NumberInput
      size="sm"
      width={112}
      caption={caption}
      unit={unit === 'percent' ? '%' : undefined}
      label={label}
      value={shown[key]}
      min={0}
      max={unit === 'percent' ? 999 : 1e9}
      step={unit === 'percent' ? 0.5 : 10}
      autoValue={0}
      autoText={off}
      onValueChange={(value) => {
        setPicked(null)
        setTyped({ ...shown, [key]: value })
      }}
    />
  )
  return (
    <div className="kc-trial" data-trial="exits">
      <div className="kc-trial-bar" role="group" aria-label={t`止损止盈试算`}>
        {field('stop', t`止损`, unit === 'percent' ? t`止损（进场价下方 %）` : t`止损（每笔金额）`)}
        {field('target', t`止盈`, unit === 'percent' ? t`止盈（进场价上方 %）` : t`止盈（每笔金额）`)}
        <Segmented
          size="sm"
          label={t`止损止盈的单位`}
          value={unit}
          onValue={(value) => setUnitReset(value as TrialUnit)}
          options={[
            ['percent', t`距进场价 %`],
            ['money', t`每笔金额`],
          ]}
        />
        {picked && (
          <>
            <span className="kc-backtest-note">{t`正在看格子里的 ${pairText(picked)}`}</span>
            <Button size="sm" onClick={() => setPicked(null)}>{t`回到你的设置`}</Button>
          </>
        )}
      </div>
      <p className="kc-trial-head" data-trial="headline">
        <b>{headline}</b>
        {trial.worstCase > 0 && <span>{t`有 ${trial.worstCase} 笔按最坏情况算`}</span>}
      </p>
      <p className="kc-backtest-note" data-trial="basis">
        {t`估算：只用持仓期间每根 K 线的开高低，分批买卖按当时的持仓和均价算；同一根里止损止盈都碰到按先止损，但开盘价先于高低价，开盘已越过止盈或止损就按开盘价成交；没碰到的沿用实际离场；手续费、资金费同实际。未平仓 ${trial.untested} 笔不测。`}
      </p>
      <div className="kc-trial-tables">
        <table className="kc-trial-table" data-trial="changed">
          <caption className="kc-trial-title">{t`变了什么`}</caption>
          <thead>
            <tr>
              <th />
              <th>{t`笔数`}</th>
              <th>{t`帮了`}</th>
              <th>{t`害了`}</th>
              <th>{t`金额`}</th>
            </tr>
          </thead>
          <tbody>
            {changed.map(([name, trades, helped, hurt, change]) => (
              <tr key={name}>
                <td>{name}</td>
                <td>{trades}</td>
                <td>{helped ?? '—'}</td>
                <td>{hurt ?? '—'}</td>
                <td>{change === null ? '—' : signed(change)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="kc-trial-table" data-trial="compare">
          <caption className="kc-trial-title">{t`实际离场 与 试算`}</caption>
          <thead>
            <tr>
              <th />
              <th>{t`实际`}</th>
              <th>{t`试算`}</th>
            </tr>
          </thead>
          <tbody>
            {compare.map(([name, actual, test]) => (
              <tr key={name}>
                <td>{name}</td>
                <td>{actual}</td>
                <td>{test}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="kc-trial-title">{t`累计盈亏（按进场顺序）`}</p>
      <TrialPlot
        label={t`累计盈亏`}
        lines={[
          {
            id: 'actual',
            name: t`实际`,
            className: 'kc-bt-line-1',
            points: summary.curve.actual.map((y, index) => ({ x: index + 1, y })),
          },
          {
            id: 'test',
            name: t`试算`,
            className: 'kc-bt-line-2',
            points: summary.curve.test.map((y, index) => ({ x: index + 1, y })),
          },
        ]}
        xText={(x) => `#${Math.round(x)}`}
        yText={signed}
        reading={(index) => {
          const line = lines[index]!
          return t`第 ${line.trade.id + 1} 笔 · 实际累计 ${signed(summary.curve.actual[index]!)} · 试算累计 ${signed(summary.curve.test[index]!)}`
        }}
        onPick={(index) => open(lines[index]?.trade)}
      />
      {axes.stops.length > 0 && axes.targets.length > 0 && (
        <>
          <p className="kc-trial-title">{t`别的止损止盈（格内是相对实际离场的合计变化，点一格整页换成那一组）`}</p>
          <div className="kc-trial-grid" data-trial="grid">
            <MatrixHeat
              columns={axes.targets.map((value, index) => ({
                id: String(index),
                label: unit === 'percent' ? `${value}%` : String(value),
              }))}
              rows={axes.stops.map((value, row) => ({
                id: String(row),
                label: unit === 'percent' ? `${value}%` : String(value),
                cells: axes.targets.map((_, col) => {
                  const cell = grid[row]![col]!
                  return {
                    value: cell.change,
                    reason: t`止损 ${cell.stopped} 笔 · 止盈 ${cell.targeted} 笔 · 没碰到 ${cell.kept} 笔`,
                  }
                }),
              }))}
              sortable={false}
              scale="diverging"
              formatValue={signed}
              selected={
                picked ? { row: axes.stops.indexOf(picked.stop), col: axes.targets.indexOf(picked.target) } : null
              }
              onSelect={(row, col) => setPicked({ stop: axes.stops[Number(row)]!, target: axes.targets[Number(col)]! })}
              labels={{
                grid: t`别的止损止盈`,
                corner: t`止损 / 止盈`,
                value: t`相对实际的变化`,
                reason: t`笔数`,
                legend: { low: t`变差`, high: t`变好` },
                empty: '—',
                cell: (row, column, value, reason) =>
                  `${t`止损`} ${row} · ${t`止盈`} ${column} · ${value} · ${reason ?? ''}`,
              }}
            />
          </div>
        </>
      )}
      <DataGrid
        label={t`止损止盈逐笔`}
        rows={lines}
        rowId={({ trade }) => `${trade.id}:${trade.entryTime}`}
        onOpen={detached ? undefined : ({ trade }) => open(trade)}
        columns={columns}
        layout={columns.map(({ id, label, width, align }) => ({ id, label, width, align, visible: true }))}
        timeZone={zone}
        fit
        stretch
        maxHeight={320}
        collapseColumns={false}
      />
    </div>
  )
}
