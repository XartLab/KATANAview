// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, StrategyReport } from '@katana-ui/react/blocks'
import { PnlText } from '@katana-ui/react/quotes'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { OKX_SERVICE_SOURCE } from '../../connections/connect/okx-account'
import { textOf } from '../../i18n/text'
import { useDisplayZone } from '../../time/use-display-zone'
import { formatDateTime, formatDate } from '../../time/format'
import { Button } from '../../ui/Button'
import { Lcd } from '../../ui/Lcd'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { Toggle } from '../../ui/Toggle'
import { downloadText } from '../kit/download'
import { EquityCurve } from '../kit/table/EquityCurve'
import { usePanelHost } from '../kit/host'
import { ListTable, type ListColumn } from '../kit/table/ListTable'
import { PanelState } from '../kit/PanelState'
import { setStrategyOptions, type StrategyRun } from '../kit/order/strategy-runs'
import { focusChartTrade, useTradeFocus, useReviewedRuns } from '../kit/order/trade-focus'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import type { PanelContext } from '../kit/types'
import { BacktestSetup } from './BacktestSetup'
import { tsmomHandoff } from './tsmom'
import type { BacktestResult, BacktestTrade } from '../../connections/sources/research'
import { analyze, type Analysis, type CurveReading } from './analysis-model'
import { sectionsCsv, symbolRows, type SymbolRun } from './export-model'
import { useReportLabels } from './use-report-labels'
import { closedTrades, equityPoints, focusedTrade, reportStats, reportTitle } from './report-model'
import { DEFAULT_RISK_FREE_PERCENT, MIN_SAMPLE_HELD_DAYS, MIN_SAMPLE_TRADES } from './risk-model'
import '../../styles/backtest.css'

// 回测面板（策略报告，M3 #1993）：图上加了策略脚本（声明里有 strategy），这里出那份策略在回放撮合上的报告。
// #2997，KatanaUI StrategyReport 由平仓重算。逐 K 权益、基准、成交约束、跨标的和含未平的原始明细保留独立入口。
type Tab = 'closed' | 'overview' | 'performance' | 'constraints' | 'symbols' | 'trades'

const money = (value: number) => (Number.isFinite(value) ? value.toFixed(2) : '—')
const signed = (value: number) => (value > 0 ? `+${money(value)}` : money(value))
const percent = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(2)}%`)
const ratio = (value: number | null) => (value === null ? '—' : value.toFixed(2))
const tone = (value: number) => (value > 0 ? 'up' : value < 0 ? 'down' : undefined)
const tradeRowId = (trade: BacktestTrade) => `${trade.id}:${trade.entryTime}`

export function BacktestBody({ ctx }: { ctx: PanelContext }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const workspaces = useSelector(host.store, (state) => state.workspace)
  const panes = workspaces.workspaces.find((entry) => entry.id === ctx.workspaceId)?.layout.panes ?? []
  const charts = panes.flatMap((pane) =>
    pane.widgets.filter(
      (widget, index) =>
        (pane.activeWidgetIndex === undefined || index === pane.activeWidgetIndex) && widget.kind === 'chart',
    ),
  )
  const runs = useReviewedRuns(ctx.workspaceId).filter((run) => charts.some((chart) => chart.id === run.chartId))
  const newest = runs.at(-1)
  const [chosen, setChosen] = useState<{ key: string; latest: string } | null>(null)
  const [tab, setTab] = useState<Tab>('overview')
  const [setup, setSetup] = useState(false)
  const zone = useDisplayZone()
  const [failure, setFailure] = useState<string | null>(null)
  const run = (chosen && chosen.latest === newest?.key && runs.find((entry) => entry.key === chosen.key)) || newest
  // 面板设置：A 股约束开关（图上的策略跟着重跑）、无风险利率（年化 %，默认 TradingView 的 2%，A 股口径待定）。
  const ashareOn = ctx.settings.ashare !== false
  const riskFree = typeof ctx.settings.riskFree === 'number' ? ctx.settings.riskFree : DEFAULT_RISK_FREE_PERCENT
  useEffect(() => setStrategyOptions({ ashare: ashareOn }), [ashareOn])
  const chart = charts.find((item) => item.id === run?.chartId)
  const resolved = useResolvedSymbol(run?.symbol ?? null, chart?.id)
  if (!run || setup) {
    if (!charts.length && panes.some((pane) => pane.widgets.some((item) => item.kind === 'chart')))
      return <PanelState title={t`请先切到图表标签，或将图表拆到旁边再回测`} />
    return (
      <BacktestSetup
        ctx={ctx}
        charts={charts}
        onCancel={run ? () => setSetup(false) : undefined}
        onRun={(key) => {
          setChosen({ key, latest: newest?.key ?? key })
          setTab('overview')
          setSetup(false)
          setFailure(null)
        }}
      />
    )
  }
  const handoff =
    chart && resolved.state === 'ready' && resolved.source.id === OKX_SERVICE_SOURCE
      ? tsmomHandoff(run, chart, resolved.instrument)
      : null
  return (
    <div className="kc-backtest" {...(tab === 'closed' && closedTradeActions(ctx.workspaceId, run))}>
      <div className="kc-backtest-bar">
        {runs.length > 1 && (
          <Select
            label={t`哪个策略`}
            value={run.key}
            options={runs.map((entry) => [entry.key, reportTitle(entry, (message) => i18n._(message))] as const)}
            onValue={(key) => setChosen({ key, latest: newest!.key })}
          />
        )}
        {runs.length === 1 && (
          <span className="kc-backtest-title">{reportTitle(run, (message) => i18n._(message))}</span>
        )}
        <Segmented
          size="sm"
          label={t`报告页`}
          value={tab}
          onValue={(value) => setTab(value as Tab)}
          options={[
            ['overview', t`权益与回撤`],
            ['closed', t`已平仓`],
            ['performance', t`对照绩效`],
            ['constraints', t`成交约束`],
            ['symbols', t`分标的`],
            ['trades', t`交易列表`],
          ]}
        />
      </div>
      <div className="kc-backtest-bar" role="group" aria-label={t`回测设置`}>
        {!(run.constraints?.kind === 'off' && run.constraints.reason !== 'user') && (
          <span className="kc-backtest-opt">
            <Toggle
              label={t`A 股约束`}
              checked={ashareOn}
              onChange={(on) => ctx.dispatch({ type: 'set', key: 'ashare', value: on })}
            />
            {t`A 股约束`}
          </span>
        )}
        <span className="kc-backtest-opt">
          {t`无风险利率 %/年`}
          <NumberInput
            size="sm"
            width={80}
            label={t`无风险利率`}
            value={riskFree}
            onValue={(value) => ctx.dispatch({ type: 'set', key: 'riskFree', value })}
          />
        </span>
        <ExportButton run={run} runs={runs} riskFree={riskFree} />
        <Button size="sm" onClick={() => setSetup(true)}>{t`选择策略`}</Button>
        {handoff && host.openStrategyRun && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              const result = host.openStrategyRun?.(handoff)
              setFailure(result && !result.ok ? result.message : null)
            }}
          >
            {t`带参数去模拟运行`}
          </Button>
        )}
      </div>
      {tab !== 'trades' &&
        tab !== 'closed' &&
        (handoff && resolved.state === 'ready' ? (
          <div className="kc-backtest-basis">
            <p>{t`${textOf(resolved.source.name)} · 1 分钟 · ${formatDateTime(run.times[0]!, zone)} 至 ${formatDateTime(run.times.at(-1)!, zone)}（${zone}）· 不复权`}</p>
            <p>{t`v${handoff.version} · ${run.initialCapital} USDT · 只做多 · 回看 1 根 · 波动窗口 2 根 · 目标波动率 20% · 杠杆上限 1 倍`}</p>
            <p>{t`回测按下一根开盘撮合，同向调仓先平再开，不计手续费、滑点和资金费。模拟按仓位差下单。`}</p>
          </div>
        ) : (
          run.status.kind === 'done' && (
            <p className="kc-backtest-note">{t`此报告的脚本、品种或周期没有匹配的模拟运行配置。`}</p>
          )
        ))}
      {failure && <p role="alert">{failure}</p>}
      <RunView
        workspaceId={ctx.workspaceId}
        run={run}
        runs={runs}
        tab={tab}
        riskFree={riskFree}
        tick={resolved.state === 'ready' ? resolved.instrument.tickSize : undefined}
      />
    </div>
  )
}

function RunView({
  workspaceId,
  run,
  runs,
  tab,
  riskFree,
  tick,
}: {
  workspaceId: string
  run: StrategyRun
  runs: readonly StrategyRun[]
  tab: Tab
  riskFree: number
  tick?: number
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const status = run.status
  const focus = useTradeFocus(workspaceId, run.chartId)
  const [range, setRange] = useState('all')
  const result = status.kind === 'done' ? status.result : null
  const stats = useMemo(
    () => (result ? reportStats(result.trades, result.equity, run.initialCapital) : null),
    [result, run.initialCapital],
  )
  const analysis = useMemo(() => (result ? analyze(run, result, riskFree) : null), [run, result, riskFree])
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
  if (!result || !stats || !analysis) return null
  const selected = focusedTrade(run, result.trades, focus)
  const replay = (
    <div className="kc-backtest-bar">
      <Button
        size="sm"
        variant="primary"
        disabled={!selected || selected.open || selected.exitTime === null || selected.exitPrice === null}
        onClick={() => selected && focusChartTrade(workspaceId, run, selected, true)}
      >
        {selected?.open ? t`尚未平仓` : t`回放这笔`}
      </Button>
      {selected ? (
        <span>
          #{selected.id + 1} · {selected.side === 'long' ? t`多` : t`空`} · {formatDateTime(selected.entryTime, zone)} ·{' '}
          <PnlText value={selected.pnl}>{signed(selected.pnl)}</PnlText>
        </span>
      ) : (
        <span>{t`点选交易可在图表中定位`}</span>
      )}
    </div>
  )
  const signal = (index: number | null) => (index === null ? t`平仓` : (run.signals[index] ?? `#${index}`))
  const unfilledNote = result.skipped.some((skip) => skip.reason === 'unfilled') && (
    <p className="kc-backtest-note">
      {t`有委托到最后一根也没成交完：回放撮合按 K 线的成交量估算成交，这个数据源的成交量是 0 或太小。`}
    </p>
  )
  if (tab === 'closed')
    return (
      <>
        {unfilledNote}
        <SampleNote analysis={analysis} />
        {selected && !selected.open && selected.exitTime !== null && selected.exitPrice !== null && replay}
        <ClosedReport
          run={run}
          result={result}
          perYear={analysis.strategy.perYear}
          riskFree={riskFree}
          openPnl={stats.openPnl}
        />
      </>
    )
  if (tab === 'overview') {
    const points = equityPoints(run.times, result.equity, run.initialCapital).map((point, index) => ({
      ...point,
      title: `#${index + 1} · ${formatDateTime(point.time, zone)}`,
      equityText: money(point.equity),
      drawdownText: money(point.drawdown),
    }))
    const endTime = points.at(-1)?.time ?? 0
    const span = endTime - (points[0]?.time ?? endTime)
    const hour = 60 * 60 * 1000
    const windows = [
      ['1H', hour],
      ['1D', 24 * hour],
      ['1W', 7 * 24 * hour],
      ['30D', 30 * 24 * hour],
    ] as const
    const available = windows.filter(([, length]) => length < span && (points.at(-2)?.time ?? 0) >= endTime - length)
    const active = available.find(([key]) => key === range)
    const start = active ? points.findIndex((point) => point.time >= endTime - active[1]) : 0
    const references = [
      ...(analysis.buyHold
        ? [
            {
              id: 'buyHold',
              name: t`买入持有`,
              values: analysis.buyHold.curve,
              texts: analysis.buyHold.curve.map(money),
            },
          ]
        : []),
      ...(analysis.benchmark.kind === 'ok'
        ? [
            {
              id: 'benchmark',
              name: t`沪深 300`,
              values: analysis.benchmark.curve,
              texts: analysis.benchmark.curve.map((value) => (value === null ? '—' : money(value))),
            },
          ]
        : []),
    ]
    return (
      <>
        <EquityCurve
          key={active?.[0] ?? 'all'}
          rangePicker={
            available.length > 0 && (
              <Segmented
                size="sm"
                label={t`权益图显示区间`}
                value={active?.[0] ?? 'all'}
                onValue={setRange}
                options={[...available.map(([key]) => [key, key] as const), ['all', t`全部`]]}
              />
            )
          }
          references={references.map((ref) => ({
            ...ref,
            values: ref.values.slice(start),
            texts: ref.texts.slice(start),
          }))}
          readout={(point, index) => {
            const base = active ? points[start]!.equity : run.initialCapital
            const held = analysis.buyHold?.curve[start + index]
            const heldBase = active ? analysis.buyHold?.curve[start] : run.initialCapital
            const strategy = base > 0 ? (point.equity - base) / base : null
            const hold =
              heldBase != null && heldBase > 0 && held != null && Number.isFinite(held)
                ? (held - heldBase) / heldBase
                : null
            return (
              <>
                <span>{formatDateTime(point.time, zone)}</span>
                <span>
                  {active ? t`区间策略` : t`策略`} <b>{percent(strategy)}</b>
                </span>
                <span>
                  {t`买入持有`} <b>{percent(hold)}</b>
                </span>
                <span>
                  {t`超额`}{' '}
                  <b>
                    {strategy !== null && hold !== null ? t`${((strategy - hold) * 100).toFixed(2)} 个百分点` : '—'}
                  </b>
                </span>
              </>
            )
          }}
          points={points.slice(start)}
          title={t`权益曲线`}
          hint={t({ message: '初始资金 + 已平与未平盈亏，每根 K 线收盘一点', context: 'tooltip' })}
          name={t`权益`}
          axis={money}
          label={t`权益曲线与回撤`}
          zone={zone}
        />
        <div className="kc-backtest-kpi" role="group" aria-label={t`概览读数`}>
          <span data-metric="finalEquity">
            <Lcd
              label={t`期末权益`}
              value={money(stats.finalEquity)}
              note={percent(analysis.strategy.totalReturn)}
              fill
            />
          </span>
          <span data-metric="openPnl">
            <Lcd label={t`未平盈亏`} value={signed(stats.openPnl)} tone={tone(stats.openPnl)} fill />
          </span>
          <span data-metric="annualReturn">
            <Lcd
              label={t`年化收益`}
              value={percent(analysis.strategy.annualReturn)}
              tone={analysis.strategy.annualReturn === null ? undefined : tone(analysis.strategy.annualReturn)}
              note={analysis.dailyMetrics ? t`${analysis.strategy.periods} 个交易日` : t`周线/月线没有日频指标`}
              fill
            />
          </span>
          <span data-metric="sharpe">
            <Lcd
              label={t`夏普`}
              value={ratio(analysis.strategy.sharpe)}
              note={t`${analysis.sample.trades} 笔交易 · 持仓 ${analysis.sample.heldDays} 天`}
              fill
            />
          </span>
          <span data-metric="sortino">
            <Lcd
              label={t`索提诺`}
              value={ratio(analysis.strategy.sortino)}
              note={t`${analysis.sample.trades} 笔交易 · 持仓 ${analysis.sample.heldDays} 天`}
              fill
            />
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
        {unfilledNote}
        <DailyMetricsNote analysis={analysis} />
        <SampleNote analysis={analysis} />
        <BenchmarkNote analysis={analysis} />
      </>
    )
  }
  if (tab === 'performance') {
    type Row = { id: string; label: string; value: string; buyHold?: string; benchmark?: string }
    const hold = analysis.buyHold?.reading ?? null
    const bench = analysis.benchmark.kind === 'ok' ? analysis.benchmark.reading : null
    const reading = (key: (item: CurveReading) => string): Pick<Row, 'buyHold' | 'benchmark'> => ({
      buyHold: hold ? key(hold) : '—',
      benchmark: bench ? key(bench) : '—',
    })
    const rows: Row[] = [
      { id: 'commission', label: t`手续费`, value: money(stats.commission) },
      { id: 'openPnl', label: t`未平盈亏`, value: signed(stats.openPnl) },
      { id: 'finalEquity', label: t`期末权益`, value: money(stats.finalEquity) },
      {
        id: 'periodReturn',
        label: t`区间收益（权益）`,
        value: percent(analysis.strategy.totalReturn),
        ...reading((item) => percent(item.totalReturn)),
      },
      {
        id: 'annualReturn',
        label: t`年化收益`,
        value: percent(analysis.strategy.annualReturn),
        ...reading((item) => percent(item.annualReturn)),
      },
      {
        id: 'sharpe',
        label: t`夏普`,
        value: ratio(analysis.strategy.sharpe),
        ...reading((item) => ratio(item.sharpe)),
      },
      {
        id: 'sortino',
        label: t`索提诺`,
        value: ratio(analysis.strategy.sortino),
        ...reading((item) => ratio(item.sortino)),
      },
      {
        id: 'periods',
        label: t`样本交易日数`,
        value: analysis.dailyMetrics ? String(analysis.strategy.periods) : '—',
        ...reading((item) => (analysis.dailyMetrics ? String(item.periods) : '—')),
      },
      { id: 'sampleTrades', label: t`交易笔数（已平加未平）`, value: String(analysis.sample.trades) },
      {
        id: 'heldDays',
        label: analysis.dailyMetrics ? t`有持仓的交易日数` : t`有持仓的观测日数`,
        value: String(analysis.sample.heldDays),
      },
      { id: 'excess', label: t`超额收益（对沪深 300）`, value: percent(analysis.excess) },
    ]
    return (
      <>
        <DailyMetricsNote analysis={analysis} />
        <SampleNote analysis={analysis} />
        <BenchmarkNote analysis={analysis} />
        <ListTable
          label={t`绩效`}
          rows={rows}
          rowId={(row) => row.id}
          columns={[
            { id: 'label', label: t`指标`, width: 200, text: (row: Row) => row.label },
            { id: 'value', label: t`策略`, width: 120, align: 'end', text: (row) => row.value },
            { id: 'buyHold', label: t`买入持有`, width: 120, align: 'end', text: (row) => row.buyHold ?? '' },
            { id: 'benchmark', label: t`沪深 300`, width: 120, align: 'end', text: (row) => row.benchmark ?? '' },
          ]}
        />
        <Basis analysis={analysis} riskFree={riskFree} />
      </>
    )
  }
  if (tab === 'constraints') return <Constraints run={run} result={result} />
  if (tab === 'symbols') return <Symbols run={run} runs={runs} />
  // 量化研究左右分栏时，按实测 670px 的报告区给八列留宽，盈亏不用横滚才看见。
  const columns: ListColumn<BacktestTrade>[] = [
    { id: 'id', label: '#', width: 36, type: 'number', value: (trade) => trade.id + 1 },
    {
      id: 'side',
      label: t`方向`,
      width: 42,
      type: 'side',
      value: (trade) => (trade.side === 'long' ? 'buy' : 'sell'),
      text: (trade) => (trade.side === 'long' ? t`多` : t`空`),
    },
    {
      id: 'entry',
      label: t`进场`,
      width: 138,
      type: 'time',
      value: (trade) => trade.entryTime,
      text: (trade) => formatDateTime(trade.entryTime, zone),
      title: (trade) => `${signal(trade.signal)} · ${formatDateTime(trade.entryTime, zone)}`,
    },
    {
      id: 'exit',
      label: t`出场`,
      width: 138,
      type: 'time',
      value: (trade) => trade.exitTime,
      text: (trade) => (trade.open || trade.exitTime === null ? t`未平` : formatDateTime(trade.exitTime, zone)),
      title: (trade) =>
        trade.open || trade.exitTime === null
          ? t`未平`
          : `${signal(trade.exitSignal)} · ${formatDateTime(trade.exitTime, zone)}`,
    },
    {
      id: 'entryPrice',
      label: t`进场价`,
      width: 76,
      align: 'end',
      type: 'price',
      value: (trade) => trade.entryPrice,
      format: { tick },
    },
    {
      id: 'exitPrice',
      label: t`出场价`,
      width: 76,
      align: 'end',
      type: 'price',
      value: (trade) => trade.exitPrice,
      format: { tick },
    },
    {
      id: 'quantity',
      label: t`数量`,
      width: 64,
      align: 'end',
      type: 'quantity',
      value: (trade) => trade.quantity,
      format: { size: { abbreviate: false, digits: null } },
    },
    {
      id: 'pnl',
      label: t`净盈亏`,
      width: 76,
      align: 'end',
      type: 'pnl',
      value: (trade) => trade.pnl,
      text: (trade) => signed(trade.pnl),
    },
  ]
  return (
    <>
      {replay}
      <DataGrid
        key={run.key}
        label={t`交易列表`}
        rows={result.trades}
        rowId={tradeRowId}
        restoreRow={selected && tradeRowId(selected)}
        onOpen={(trade) => focusChartTrade(workspaceId, run, trade)}
        isOpened={(trade) => trade === selected}
        columns={columns}
        layout={columns.map(({ id, label, width, align }) => ({ id, label, width, align, visible: true }))}
        timeZone={zone}
        fit
        stretch
        maxHeight={360}
        collapseColumns={false}
      />
    </>
  )
}

// KatanaUI StrategyReport 未透传 onOpen（2026-12-24 核对）。与账户页相同，排序、筛选后仍按 data-row 对应原交易。
function closedTradeActions(workspaceId: string, run: StrategyRun) {
  const open = (id?: string) => {
    if (run.status.kind !== 'done') return
    const trade = run.status.result.trades.find((item) => String(item.id) === id)
    if (trade && !trade.open && trade.exitTime !== null && trade.exitPrice !== null)
      focusChartTrade(workspaceId, run, trade)
  }
  return {
    onClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return
      const target = event.target
      if (!(target instanceof Element) || target.closest('button, a, input, select, textarea, [role="button"]')) return
      const row = target.closest<HTMLElement>('[role="treegrid"] [role="row"][data-row]')
      if (row && event.currentTarget.contains(row)) open(row.dataset.row)
    },
    onKeyDownCapture(event: KeyboardEvent) {
      if (event.key !== 'Enter' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const grid = event.target
      if (!(grid instanceof HTMLElement) || grid.role !== 'treegrid') return
      const active = grid.getAttribute('aria-activedescendant')
      const row = active && grid.ownerDocument.getElementById(active)
      if (row && grid.contains(row)) open(row.dataset.row)
    },
  }
}

// 显示时长沿用 XartLab/KatanaUI StrategyReportUsage 的分钟、小时和天（MIT，2026-12-23），日内短单保留秒。
function duration(ms: number) {
  if (ms < 60_000) return `${ms / 1000}s`
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

function ClosedReport({
  run,
  result,
  perYear,
  riskFree,
  openPnl,
}: {
  run: StrategyRun
  result: BacktestResult
  perYear: number
  riskFree: number
  openPnl: number
}) {
  const { t, i18n } = useLingui()
  const labels = useReportLabels()
  const zone = useDisplayZone()
  const closeLabel = t`平仓`
  const trades = useMemo(
    () => closedTrades(result.trades, run.signals, closeLabel),
    [result.trades, run.signals, closeLabel],
  )
  const open = result.trades.filter((trade) => trade.open).length
  const missing = result.trades.length - trades.length - open
  const pnl = signed(openPnl)
  return (
    <>
      <p className="kc-backtest-note">
        {t`未平 ${open} 笔，浮动盈亏 ${pnl}。本页只按平仓计算，夏普和索提诺按 UTC 自然日统计。含浮盈浮亏的权益和交易日风险见权益与回撤和对照绩效。`}
      </p>
      {missing > 0 && (
        <p className="kc-backtest-note">{t`${missing} 笔缺少出场时间或价格，未计入本页，可在交易列表查看。`}</p>
      )}
      <StrategyReport
        key={run.key}
        trades={trades}
        initialCapital={run.initialCapital}
        periodsPerYear={perYear}
        riskFree={riskFree / 100}
        badge={t`仅已平仓`}
        properties={[
          {
            id: 'settings',
            title: t`回测设置`,
            rows: [
              { label: t`策略`, value: reportTitle(run, (message) => i18n._(message)) },
              { label: t`初始资金`, value: money(run.initialCapital) },
              { label: t`年化期数`, value: String(perYear) },
              { label: t`无风险利率 %/年`, value: String(riskFree) },
            ],
          },
        ]}
        format={{
          money: signed,
          percent,
          price: String,
          quantity: String,
          time: (time) => formatDateTime(time, zone),
          axisTime: (time) => formatDate(time, zone),
          duration,
        }}
        labels={labels}
        onExport={downloadText}
      />
    </>
  )
}

/** 周线、月线没有日频收益：日频年化、夏普、索提诺一致写「—」，区间收益与曲线仍保留。 */
function DailyMetricsNote({ analysis }: { analysis: Analysis }) {
  const { t } = useLingui()
  if (analysis.dailyMetrics) return null
  return (
    <p className="kc-backtest-note" data-daily-metrics="unavailable">
      {t`这次回测用的是周线或月线，没有日频收益；日频年化收益、夏普和索提诺不提供，区间收益与曲线仍可看。`}
    </p>
  )
}

/** 沪深 300 对照没有时写原因（不编数）；有的话写它怎么对齐到这张图的 K 线。 */
/** 样本低于下限时提醒夏普与索提诺靠不住：净值大多数日子不动，标准差接近 0，比值被放大（R8；下限是起步值，待定，#2391）。 */
function SampleNote({ analysis }: { analysis: Analysis }) {
  const { t } = useLingui()
  const { sample } = analysis
  if (!sample.low) return null
  return (
    <p className="kc-backtest-note" data-sample="low">
      {t`样本太少（${sample.trades} 笔交易、持仓 ${sample.heldDays} 天，低于 ${MIN_SAMPLE_TRADES} 笔或 ${MIN_SAMPLE_HELD_DAYS} 天）：净值大多数日子不动时标准差接近 0，夏普和索提诺会被放得很大，只供参考。`}
    </p>
  )
}

function BenchmarkNote({ analysis }: { analysis: Analysis }) {
  const { t } = useLingui()
  const { benchmark } = analysis
  if (benchmark.kind === 'none')
    return (
      <p className="kc-backtest-note" data-benchmark="none">
        {analysis.ashare
          ? t`沪深 300 对照：这次回测没有带基准。`
          : t`沪深 300 对照：只有本机服务跑的脚本策略、且品种是 A 股时才有。`}
      </p>
    )
  if (benchmark.kind === 'error')
    return (
      <p className="kc-backtest-note" data-benchmark="error">
        {benchmark.error === 'coarse_cadence'
          ? t`沪深 300 对照：这次回测用的是周线或月线，没有对应的日频基准；沪深 300 对照不提供。其余读数不受影响。`
          : t`沪深 300 对照没有出来（${benchmark.symbol}）：${benchmark.message ?? benchmark.error}。其余读数不受影响。`}
      </p>
    )
  return benchmark.mode === 'previous-close' ? (
    <p className="kc-backtest-note" data-benchmark="ok">
      {t`沪深 300 对照：分钟线按上一个交易日的收盘对齐（不用当天的收盘，免得用到还没发生的价）。`}
    </p>
  ) : null
}

/** 公式口径：每个读数怎么算、用了什么无风险利率、样本多长（口径出处在 risk-model.ts 头注释）。 */
function Basis({ analysis, riskFree }: { analysis: Analysis; riskFree: number }) {
  const { t } = useLingui()
  const { perYear, periods } = analysis.strategy
  return (
    <div className="kc-backtest-basis" role="note" aria-label={t`口径`}>
      {analysis.dailyMetrics ? (
        <>
          <p>
            {t`收益序列：每个交易日一个收益 r = 当天最后一根的权益 ÷ 前一天最后一根的权益 − 1（第一天对着初始资金），共 ${periods} 个交易日；日历按北京时间。`}
          </p>
          <p>
            {t`无风险利率：${riskFree}%/年，折成每期 rf = (1 + ${riskFree}%)^(1/${perYear}) − 1。默认的 2% 不是 A 股的无风险利率，可以在上面改。`}
          </p>
          <p>
            {analysis.ashare
              ? t`一年的期数 N = ${perYear}（按那一年的 A 股交易日历数；休市日来自交易所休市表）。`
              : t`一年的期数 N = ${perYear}（有周末的 K 线取 365，没有取 252）。`}
          </p>
          <p>
            {t`夏普 = (mean(r) − rf) ÷ std(r) × √N，std 是样本标准差（n − 1）。索提诺 = (mean(r) − rf) ÷ DD × √N，DD = √mean(min(0, r − rf)²)。年化收益 = (期末权益 ÷ 初始资金)^(N ÷ n) − 1。样本不到 2 个交易日、或波动为 0 时写「—」；样本很短时年化是外推，只供对照。`}
          </p>
        </>
      ) : (
        <p>{t`这次回测用的是周线或月线，没有日频收益；日频年化收益、夏普和索提诺不提供，区间收益与曲线仍可看。`}</p>
      )}
      <p>
        {t`买入持有：第一根开盘全仓买入、持有到最后一根收盘，不计费用、不取整手。沪深 300：第一个有值的收盘当起点。三列用同一套公式。`}
      </p>
    </div>
  )
}

function Constraints({ run, result }: { run: StrategyRun; result: BacktestResult }) {
  const { t } = useLingui()
  const constraints = run.constraints
  const count = (reason: string) => result.blocks?.filter((block) => block.reason === reason).length ?? 0
  const limitUp = result.skipped.filter((skip) => skip.reason === 'limit-up').length
  type Row = { id: string; label: string; value: string }
  if (!constraints) return <PanelState title={t`没有成交约束的记录`} />
  if (constraints.kind === 'off')
    return (
      <p className="kc-backtest-note" data-constraints="off">
        {constraints.reason === 'user'
          ? t`你在回测设置里关了「A 股约束」：这份报告按没有涨跌停、T+1、整手与印花税的成交算。`
          : constraints.reason === 'engine'
            ? t`Pine 策略在外部的 WASM 引擎里撮合，A 股的涨跌停、T+1、整手与印花税管不到：这份报告没有 A 股约束，成交按引擎自己的规则。`
            : t`这个品种不是 A 股（没有交易所规则表）：没有 A 股约束。`}
      </p>
    )
  const fees = result.fees
  const rows: Row[] = [
    { id: 'settlement', label: t`交收`, value: constraints.settlement === 'T+1' ? t`T+1：当天买的当天不能卖` : t`T+0` },
    {
      id: 'limit',
      label: t`涨跌幅`,
      value:
        constraints.limitSchedule.length > 1
          ? constraints.limitSchedule
              .map((segment) => {
                const date = new Date(segment.from + 8 * 3_600_000).toISOString().slice(0, 10)
                const width = segment.percent === null ? t`不设` : `±${segment.percent}%`
                return t`${width}（${date} 起）`
              })
              .join(' → ')
          : constraints.priceLimitPercent === null
            ? t`不设`
            : `±${constraints.priceLimitPercent}%`,
    },
    { id: 'lot', label: t`申报单位`, value: t`起买 ${constraints.lot.min} 股，之后按 ${constraints.lot.step} 股递增` },
    {
      id: 'commission',
      label: t`佣金`,
      value: fees ? t`${fees.commissionRate * 100}%，最低 ${fees.commissionMin} 元（买卖都收）` : '—',
    },
    {
      id: 'stamp',
      label: t`印花税`,
      value: fees ? (fees.stampRate > 0 ? t`${fees.stampRate * 100}%（只收卖出）` : t`不收（ETF 与可转债免收）`) : '—',
    },
    { id: 'transfer', label: t`过户费`, value: fees ? t`${fees.transferRate * 100}%（买卖都收）` : '—' },
    {
      id: 'prices',
      label: t`价格口径`,
      value: constraints.adjusted ? t`图上是复权价：涨跌停价按复权价算，会偏` : t`图上是不复权价：涨跌停价按前收盘价算`,
    },
    { id: 'limitUp', label: t`涨停开盘买不到（撤单）`, value: t`${limitUp} 次` },
    { id: 'limitDown', label: t`跌停开盘卖不出（顺延）`, value: t`${count('limit-down')} 次` },
    { id: 't1', label: t`T+1 挡住的卖出`, value: t`${count('t1')} 次` },
    {
      id: 'costs',
      label: t`费用合计`,
      value: result.costs
        ? t`佣金 ${money(result.costs.commission)}，印花税 ${money(result.costs.stamp)}，过户费 ${money(result.costs.transfer)}`
        : '—',
    },
  ]
  return (
    <>
      <ListTable
        label={t`成交约束`}
        rows={rows}
        rowId={(row) => row.id}
        columns={[
          { id: 'label', label: t`项`, width: 200, text: (row: Row) => row.label },
          { id: 'value', label: t`这次的值`, width: 360, text: (row) => row.value },
        ]}
      />
      <p className="kc-backtest-note">
        {t`规则取自交易所规则表（按品种与日期分层），费率取自模拟盘默认值；日线策略在 K 线收盘出信号、下一根开盘成交，所以日线上不会触发 T+1，要看 T+1 请用分钟线。`}
      </p>
    </>
  )
}

function Symbols({ run, runs }: { run: StrategyRun; runs: readonly StrategyRun[] }) {
  const { t } = useLingui()
  const same = symbolRunsOf(run, runs)
  const rows = symbolRows(same)
  type Row = (typeof rows)[number]
  return (
    <>
      <ListTable
        label={t`分标的统计`}
        rows={rows}
        rowId={(row) => row.symbol}
        columns={[
          { id: 'symbol', label: t`品种`, width: 120, text: (row: Row) => row.symbol },
          { id: 'name', label: t`名称`, width: 110, text: (row) => row.name },
          { id: 'trades', label: t`已平交易`, width: 80, align: 'end', text: (row) => String(row.trades) },
          { id: 'winRate', label: t`胜率`, width: 80, align: 'end', text: (row) => percent(row.winRate) },
          { id: 'net', label: t`净利润`, width: 100, align: 'end', text: (row) => signed(row.netProfit) },
          { id: 'return', label: t`收益率`, width: 90, align: 'end', text: (row) => percent(row.totalReturn) },
          { id: 'dd', label: t`最大回撤`, width: 90, align: 'end', text: (row) => percent(row.maxDrawdownPct) },
          { id: 'fee', label: t`手续费`, width: 90, align: 'end', text: (row) => money(row.commission) },
        ]}
      />
      <p className="kc-backtest-note">
        {t`同一个工作区里同一个策略（脚本标题相同）在各张图上的结果，一个品种一行；要比更多品种，在更多图上加同一个策略。`}
      </p>
    </>
  )
}

/** 同一个工作区里同标题的、已跑完的策略（每张图一个品种）。 */
function symbolRunsOf(run: StrategyRun, runs: readonly StrategyRun[]): SymbolRun[] {
  return runs.flatMap((entry) =>
    entry.title === run.title && entry.status.kind === 'done'
      ? [
          {
            symbol: entry.symbol,
            name: entry.symbolName ?? '',
            initialCapital: entry.initialCapital,
            trades: entry.status.result.trades,
            equity: entry.status.result.equity,
          },
        ]
      : [],
  )
}

/** 导出 CSV：概要、净值曲线、交易、分标的四段，全量（不管页面画了多少）。 */
function ExportButton({ run, runs, riskFree }: { run: StrategyRun; runs: readonly StrategyRun[]; riskFree: number }) {
  const { t, i18n } = useLingui()
  const result = run.status.kind === 'done' ? run.status.result : null
  const exportCsv = () => {
    if (!result) return
    const analysis = analyze(run, result, riskFree)
    const stats = reportStats(result.trades, result.equity, run.initialCapital)
    const points = equityPoints(run.times, result.equity, run.initialCapital)
    const bench = analysis.benchmark.kind === 'ok' ? analysis.benchmark.curve : null
    const iso = (time: number | null) => (time === null ? null : new Date(time).toISOString())
    const csv = sectionsCsv([
      {
        title: t`概要`,
        header: [t`指标`, t`策略`, t`买入持有`, t`沪深 300`],
        rows: [
          [t`净利润`, stats.netProfit, null, null],
          [t`期末权益`, stats.finalEquity, analysis.buyHold?.curve.at(-1) ?? null, bench?.at(-1) ?? null],
          [
            t`区间收益`,
            analysis.strategy.totalReturn,
            analysis.buyHold?.reading.totalReturn ?? null,
            analysis.benchmark.kind === 'ok' ? analysis.benchmark.reading.totalReturn : null,
          ],
          [
            t`年化收益`,
            analysis.strategy.annualReturn,
            analysis.buyHold?.reading.annualReturn ?? null,
            analysis.benchmark.kind === 'ok' ? analysis.benchmark.reading.annualReturn : null,
          ],
          [
            t`夏普`,
            analysis.strategy.sharpe,
            analysis.buyHold?.reading.sharpe ?? null,
            analysis.benchmark.kind === 'ok' ? analysis.benchmark.reading.sharpe : null,
          ],
          [
            t`索提诺`,
            analysis.strategy.sortino,
            analysis.buyHold?.reading.sortino ?? null,
            analysis.benchmark.kind === 'ok' ? analysis.benchmark.reading.sortino : null,
          ],
          [t`样本交易日数`, analysis.dailyMetrics ? analysis.strategy.periods : null, null, null],
          [t`交易笔数（已平加未平）`, analysis.sample.trades, null, null],
          [analysis.dailyMetrics ? t`有持仓的交易日数` : t`有持仓的观测日数`, analysis.sample.heldDays, null, null],
          [t`夏普、索提诺样本`, analysis.sample.low ? t`太少，只供参考` : t`够`, null, null],
          [t`无风险利率 %/年`, riskFree, null, null],
          [t`最大回撤`, stats.maxDrawdown, null, null],
          [t`手续费`, stats.commission, null, null],
        ],
      },
      {
        title: t`净值曲线`,
        header: [t`时间`, t`权益`, t`回撤`, t`买入持有`, t`沪深 300`],
        rows: points.map((point, index) => [
          iso(point.time),
          point.equity,
          point.drawdown,
          analysis.buyHold?.curve[index] ?? null,
          bench?.[index] ?? null,
        ]),
      },
      {
        title: t`交易`,
        header: [t`序号`, t`方向`, t`进场时间`, t`进场价`, t`出场时间`, t`出场价`, t`数量`, t`净盈亏`, t`手续费`],
        rows: result.trades.map((trade) => [
          trade.id + 1,
          trade.side === 'long' ? t`多` : t`空`,
          iso(trade.entryTime),
          trade.entryPrice,
          trade.open ? null : iso(trade.exitTime),
          trade.open ? null : trade.exitPrice,
          trade.quantity,
          trade.pnl,
          trade.commission,
        ]),
      },
      {
        title: t`分标的`,
        header: [t`品种`, t`名称`, t`已平交易`, t`胜率`, t`净利润`, t`收益率`, t`最大回撤`, t`手续费`],
        rows: symbolRows(symbolRunsOf(run, runs)).map((row) => [
          row.symbol,
          row.name,
          row.trades,
          row.winRate,
          row.netProfit,
          row.totalReturn,
          row.maxDrawdownPct,
          row.commission,
        ]),
      },
    ])
    downloadText(csv, `${reportTitle(run, (message) => i18n._(message))}.csv`)
  }
  return (
    <Button size="sm" disabled={!result} onClick={exportCsv}>
      {t`导出 CSV`}
    </Button>
  )
}
