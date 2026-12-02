// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { useDisplayZone } from '../../time/use-display-zone'
import { formatDateTime } from '../../time/format'
import { Lcd } from '../../ui/Lcd'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { EquityCurve } from '../kit/EquityCurve'
import { usePanelHost } from '../kit/host'
import { ListTable } from '../kit/ListTable'
import { PanelState } from '../kit/PanelState'
import { useStrategyRuns, type StrategyRun } from '../kit/strategy-runs'
import type { PanelContext } from '../kit/types'
import type { BacktestTrade } from '../../connections/research'
import { equityPoints, reportStats, reportTitle } from './report-model'
import '../../styles/backtest.css'

// 回测面板（策略报告，M3 #1993）：图上加了策略脚本（声明里有 strategy），这里出那份策略在回放撮合上的报告。
// 页签照 TradingView 策略测试器：概览（读数 + 权益曲线与回撤）、绩效（指标表）、交易列表；结果由图表登在 kit/strategy-runs（同一工作区里的图）。
// 这是应用侧的最小版本：KatanaUI 的 StrategyReport（#35、#42）进了应用依赖的版本后整页换掉（交易的形状已照它的 ReportTrade）。

type Tab = 'overview' | 'performance' | 'trades'

const money = (value: number) => (Number.isFinite(value) ? value.toFixed(2) : '—')
const signed = (value: number) => (value > 0 ? `+${money(value)}` : money(value))
const percent = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(2)}%`)
const tone = (value: number) => (value > 0 ? 'up' : value < 0 ? 'down' : undefined)

export function BacktestBody({ ctx }: { ctx: PanelContext }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const workspaces = useSelector(host.store, (state) => state.workspace)
  const charts = new Set(
    workspaces.workspaces
      .find((entry) => entry.id === ctx.workspaceId)
      ?.layout.panes.flatMap((pane) => pane.widgets)
      .filter((widget) => widget.kind === 'chart')
      .map((widget) => widget.id) ?? [],
  )
  const runs = useStrategyRuns().filter((run) => charts.has(run.chartId))
  const [chosen, setChosen] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('overview')
  const run = runs.find((entry) => entry.key === chosen) ?? runs[0] ?? null
  if (!run)
    return (
      <PanelState title={t`没有策略`}>
        <p>{t`在图表上加一个策略脚本（指标库 › 示例里有均线交叉、海龟突破、打板），这里就出它的策略报告。`}</p>
      </PanelState>
    )
  return (
    <div className="kc-backtest">
      <div className="kc-backtest-bar">
        {runs.length > 1 && (
          <Select
            label={t`哪个策略`}
            value={run.key}
            options={runs.map((entry) => [entry.key, reportTitle(entry, (message) => i18n._(message))] as const)}
            onValue={setChosen}
          />
        )}
        <span className="kc-backtest-title">{reportTitle(run, (message) => i18n._(message))}</span>
        <Segmented
          size="sm"
          label={t`报告页`}
          value={tab}
          onValue={(value) => setTab(value as Tab)}
          options={[
            ['overview', t`概览`],
            ['performance', t`绩效`],
            ['trades', t`交易列表`],
          ]}
        />
      </div>
      <RunView run={run} tab={tab} />
    </div>
  )
}

function RunView({ run, tab }: { run: StrategyRun; tab: Tab }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const status = run.status
  const result = status.kind === 'done' ? status.result : null
  const stats = useMemo(
    () => (result ? reportStats(result.trades, result.equity, run.initialCapital) : null),
    [result, run.initialCapital],
  )
  if (status.kind === 'absent')
    return (
      <PanelState title={t`未连接`}>
        <p>{t`策略在本机服务里跑：连上本机服务后自动出报告。`}</p>
      </PanelState>
    )
  if (status.kind === 'running') return <PanelState title={t`正在回测…`} />
  if (status.kind === 'error')
    return (
      <PanelState title={t`策略没跑成`}>
        <pre className="kc-backtest-error">{status.message}</pre>
      </PanelState>
    )
  if (!result || !stats) return null
  const signal = (index: number | null) => (index === null ? t`平仓` : (run.signals[index] ?? `#${index}`))
  if (tab === 'overview') {
    const points = equityPoints(run.times, result.equity, run.initialCapital).map((point, index) => ({
      ...point,
      title: `#${index + 1} · ${formatDateTime(point.time, zone)}`,
      equityText: money(point.equity),
      drawdownText: money(point.drawdown),
    }))
    return (
      <>
        <div className="kc-backtest-kpi" role="group" aria-label={t`概览读数`}>
          <span data-metric="netProfit">
            <Lcd
              label={t`净利润`}
              value={signed(stats.netProfit)}
              tone={tone(stats.netProfit)}
              note={percent(stats.totalReturn)}
              fill
            />
          </span>
          <span data-metric="tradeCount">
            <Lcd label={t`交易笔数`} value={String(stats.count)} note={t`未平 ${signed(stats.openPnl)}`} fill />
          </span>
          <span data-metric="winRate">
            <Lcd label={t`胜率`} value={percent(stats.winRate)} note={`${stats.wins} / ${stats.losses}`} fill />
          </span>
          <span data-metric="profitFactor">
            <Lcd label={t`盈亏因子`} value={stats.profitFactor === null ? '—' : stats.profitFactor.toFixed(2)} fill />
          </span>
          <span data-metric="maxDrawdown">
            <Lcd
              label={t`最大回撤`}
              value={money(stats.maxDrawdown)}
              tone={tone(stats.maxDrawdown)}
              note={percent(stats.maxDrawdownPct)}
              fill
            />
          </span>
        </div>
        {result.skipped.some((skip) => skip.reason === 'unfilled') && (
          <p className="kc-backtest-note">
            {t`有委托到最后一根也没成交完：回放撮合按 K 线的成交量估算成交，这个数据源的成交量是 0 或太小。`}
          </p>
        )}
        <EquityCurve
          points={points}
          title={t`权益曲线`}
          hint={t({ message: '初始资金 + 已平与未平盈亏，每根 K 线收盘一点', context: 'tooltip' })}
          name={t`权益`}
          axis={money}
          label={t`权益曲线与回撤`}
          zone={zone}
        />
      </>
    )
  }
  if (tab === 'performance') {
    const rows: { id: string; label: string; value: string }[] = [
      { id: 'netProfit', label: t`净利润`, value: signed(stats.netProfit) },
      { id: 'grossProfit', label: t`总盈利`, value: signed(stats.grossProfit) },
      { id: 'grossLoss', label: t`总亏损`, value: signed(stats.grossLoss) },
      { id: 'commission', label: t`手续费`, value: money(stats.commission) },
      { id: 'tradeCount', label: t`已平交易`, value: String(stats.count) },
      { id: 'winRate', label: t`胜率`, value: percent(stats.winRate) },
      { id: 'avgTrade', label: t`平均每笔`, value: stats.avgTrade === null ? '—' : signed(stats.avgTrade) },
      { id: 'largestWin', label: t`最大盈利`, value: signed(stats.largestWin) },
      { id: 'largestLoss', label: t`最大亏损`, value: signed(stats.largestLoss) },
      { id: 'openPnl', label: t`未平盈亏`, value: signed(stats.openPnl) },
      { id: 'finalEquity', label: t`期末权益`, value: money(stats.finalEquity) },
    ]
    return (
      <ListTable
        label={t`绩效`}
        rows={rows}
        rowId={(row) => row.id}
        columns={[
          { id: 'label', label: t`指标`, width: 200, text: (row) => row.label },
          { id: 'value', label: t`全部`, width: 140, align: 'end', text: (row) => row.value },
        ]}
      />
    )
  }
  return (
    <ListTable
      label={t`交易列表`}
      rows={result.trades}
      rowId={(trade) => String(trade.id)}
      maxHeight={360}
      columns={[
        { id: 'id', label: '#', width: 40, text: (trade: BacktestTrade) => String(trade.id + 1) },
        { id: 'side', label: t`方向`, width: 60, text: (trade) => (trade.side === 'long' ? t`多` : t`空`) },
        {
          id: 'entry',
          label: t`进场`,
          width: 150,
          text: (trade) => `${signal(trade.signal)} · ${formatDateTime(trade.entryTime, zone)}`,
        },
        { id: 'entryPrice', label: t`进场价`, width: 90, align: 'end', text: (trade) => String(trade.entryPrice) },
        {
          id: 'exit',
          label: t`出场`,
          width: 150,
          text: (trade) =>
            trade.open || trade.exitTime === null
              ? t`未平`
              : `${signal(trade.exitSignal)} · ${formatDateTime(trade.exitTime, zone)}`,
        },
        {
          id: 'exitPrice',
          label: t`出场价`,
          width: 90,
          align: 'end',
          text: (trade) => (trade.exitPrice === null ? '—' : String(trade.exitPrice)),
        },
        { id: 'quantity', label: t`数量`, width: 70, align: 'end', text: (trade) => String(trade.quantity) },
        { id: 'pnl', label: t`净盈亏`, width: 90, align: 'end', text: (trade) => signed(trade.pnl) },
      ]}
    />
  )
}
