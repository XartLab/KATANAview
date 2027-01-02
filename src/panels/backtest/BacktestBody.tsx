// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, StrategyReport } from '@katana-ui/react/blocks'
import { BrushStrip } from '@katana-ui/react/quant'
import { KeyStats, PnlText } from '@katana-ui/react/quotes'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { OKX_SERVICE_SOURCE } from '../../connections/connect/okx-account'
import { useDisplayZone } from '../../time/use-display-zone'
import { formatDateTime, formatDate, formatMonthDayMinute } from '../../time/format'
import { Download, GitCompareArrows, Replace, Settings2 } from 'lucide-react'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Lcd } from '../../ui/Lcd'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Toggle } from '../../ui/Toggle'
import { downloadText } from '../kit/download'
import { EquityCurve } from '../kit/table/EquityCurve'
import { chartFrame } from '../kit/chart-interval'
import { usePanelHost } from '../kit/host'
import { ListTable, type ListColumn } from '../kit/table/ListTable'
import { PanelState } from '../kit/PanelState'
import { BACKTEST_SETTING, backtestSetup, withCosts, pineCostKey, isAshare } from '../kit/order/backtest-setup'
import { isPerpetual } from '../kit/order/backtest-costs'
import { PreviewTools, TesterHeader, TesterStrip, type ReportTool } from './TesterHeader'
import { TesterCosts } from './TesterCosts'
import { TesterTrades } from './TesterTrades'
import { LiveCompare, TesterPerformance, PerpetualLanes } from './TesterPerformance'
import { exposure } from './tester-model'
import { CLUSTER_THRESHOLD } from '../kit/order/tester-view'
import { reportState } from '../kit/order/current-report'
import { FillNotice } from '../kit/order/FillNotice'
import { clearReportRequest, reportShown, useReportRequest } from '../kit/order/report-request'
import { setStrategyOptions, type StrategyRun } from '../kit/order/strategy-runs'
import { focusChartTrade, useTradeFocus, useReviewedRuns } from '../kit/order/trade-focus'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import type { PanelAction, PanelContext } from '../kit/types'
import { BacktestSetup } from './BacktestSetup'
import { BeforeCompare } from './BeforeCompare'
import { PineProofView } from './PineProofView'
import { canPineProof } from './pine-proof-store'
import { shouldResetReportView } from './report-view-state'
import { paramValues } from './before-model'
import { keptRun } from './kept-model'
import { keepRun, useKeptRuns } from './kept-store'
import { KeptCompare } from './KeptCompare'
import { useInputName } from './use-optimize-labels'
import { BacktestSpanBar } from './BacktestSpanBar'
import { checkLaunch, oldRule, tsmomScript } from './tsmom'
import { LaunchBlockers } from './LaunchBlockers'
import { launchBacktest } from './launch-record'
import { optimizeEntry } from './optimize-store'
import type { BacktestResult, BacktestTrade } from '../../connections/sources/research'
import { analyze, type Analysis, type CurveReading } from './analysis-model'
import { sectionsCsv, symbolRows, type SymbolRun } from './export-model'
import { useReportLabels } from './use-report-labels'
import {
  closedTrades,
  drawdownAt,
  drawdownWindow,
  equityPoints,
  focusedTrade,
  overlappingTrades,
  reportTitle,
  tradeAtTime,
} from './report-model'
import {
  DEFAULT_RISK_FREE_PERCENT,
  MIN_SAMPLE_HELD_DAYS,
  MIN_SAMPLE_TRADES,
  reportStats,
} from '@katanaview/market/backtest-stats'
import { BacktestRules, PriceBasisNote } from './BacktestRules'
import { ConstraintsReport } from './ConstraintsReport'
import { CostBreakdown } from './CostBreakdown'
import { CostHead } from './CostHead'
import { FoldTag, type FoldId } from './FoldTag'
import { OptimizeView } from './OptimizeView'
import { Recap } from './Recap'
import { TradingHours } from './TradingHours'
import { ExitTrialView } from './ExitTrialView'
import { LuckView, MonthlyReturnsView } from './LuckView'
import { EXIT_OFF, exitOptions } from './exit-model'
import { money, percent, ratio, signed, tradeQuantity } from '../kit/number-text'
import { bpText as bp } from './cost-model'
import { CostInputs, CostLine } from './CostLine'
import { CostKeeper, useCostedReport, useCostLever, type CostLever, type SaveCosts } from './use-cost-lever'
import { useExitLabel } from './use-exit-labels'
import '../../styles/backtest.css'
import '../../styles/tester.css'

// 回测面板（策略报告，M3 #1993）：图上加了策略脚本（声明里有 strategy），这里出那份策略在回放撮合上的报告。
// #2997，KatanaUI StrategyReport 由平仓重算。逐 K 权益、基准、成交约束、跨标的和含未平的原始明细保留独立入口。
type Tab = ReportTab | 'optimize' | 'compare' | 'live'
export type ReportTab = 'field' | 'performance' | 'overview' | 'trades' | 'interval' | ReportTool

const tone = (value: number) => (value > 0 ? 'up' : value < 0 ? 'down' : undefined)
const tradeRowId = (trade: BacktestTrade) => `${trade.id}:${trade.entryTime}`

const NO_RUN: StrategyRun = {
  key: '',
  calendar: 'weekdays',
  origin: 'script',
  chartId: '',
  layerId: '',
  symbol: '',
  title: '',
  initialCapital: 0,
  signals: [],
  times: [],
  status: { kind: 'running' },
}

const DEFAULT_HIDDEN_REFS: readonly string[] = ['buyHold', 'benchmark', 'gross', 'before']

export function BacktestBody({ ctx }: { ctx: PanelContext }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const zone = useDisplayZone()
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
  const [tab, setTab] = useState<Tab>('field')
  const [details, setDetails] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [costOpen, setCostOpen] = useState(false)
  const reportPages = useReportPages()
  const [setup, setSetup] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [fold, setFold] = useState<FoldId | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const requested = useReportRequest(ctx.workspaceId)
  const [followed, setFollowed] = useState<typeof requested>(null)
  const currentKey =
    (chosen && chosen.latest === newest?.key && runs.find((entry) => entry.key === chosen.key)?.key) ||
    runs.find((entry) => entry.key === followed?.runKey)?.key ||
    newest?.key
  if (requested !== followed) {
    setFollowed(requested)
    if (requested) {
      const reset = shouldResetReportView(requested.runKey, currentKey)
      setChosen(null)
      if (reset) setTab('field')
      setCollapsed(false)
      setCostOpen(false)
      if (reset) setDetails(false)
      setSetup(false)
      if (reset) setFold(null)
      setExpanded(false)
    }
  }
  const choose = (next: { key: string; latest: string }) => {
    clearReportRequest(ctx.workspaceId)
    setChosen(next)
  }
  const run =
    (chosen && chosen.latest === newest?.key && runs.find((entry) => entry.key === chosen.key)) ||
    runs.find((entry) => entry.key === requested?.runKey) ||
    newest
  const shownKey = run?.key
  const [hiddenRefsByRun, setHiddenRefsByRun] = useState<{ key: string | undefined; hidden: readonly string[] }>({
    key: shownKey,
    hidden: DEFAULT_HIDDEN_REFS,
  })
  const hiddenRefs = hiddenRefsByRun.key === shownKey ? hiddenRefsByRun.hidden : DEFAULT_HIDDEN_REFS
  const setHiddenRefs = (next: readonly string[]) => setHiddenRefsByRun({ key: shownKey, hidden: next })
  useEffect(() => {
    if (shownKey) reportShown(ctx.workspaceId, shownKey)
  }, [ctx.workspaceId, shownKey])
  // 面板设置：A 股约束开关（图上的策略跟着重跑）、无风险利率（年化 %，默认 TradingView 的 2%，A 股口径待定）。
  const ashareOn = ctx.settings.ashare !== false
  const riskFree = typeof ctx.settings.riskFree === 'number' ? ctx.settings.riskFree : DEFAULT_RISK_FREE_PERCENT
  // 离场规则（#3039）：改了图上的策略跟着重跑；依赖用拼好的字，免得每次渲染一个新对象。
  const exits = exitOptions(ctx.settings)
  const exitKey = `${exits.stopLossPercent}|${exits.takeProfitPercent}|${exits.maxHoldDays}`
  useEffect(
    () => setStrategyOptions({ ashare: ashareOn, exits: exitOptions(ctx.settings) }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- exitKey 就是 ctx.settings 里这几项拼成的字
    [ashareOn, exitKey],
  )
  const chart = charts.find((item) => item.id === run?.chartId)
  const onChart = (...actions: PanelAction[]) => {
    if (!chart) return
    const failed = actions.map((action) => host.panelAction(chart.id, action)).find((result) => !result.ok)
    setFailure(failed && !failed.ok ? failed.message : null)
  }
  // 成本存在图表设置里：图上的成交、每一页报告、导出和参数优化都用这一份。
  const saveCosts: SaveCosts = (change) => {
    if (!chart || !run) return
    const value = withCosts(
      chart.config.settings,
      run.origin === 'pine' ? pineCostKey(run.symbol, run.layerId) : run.symbol,
      change,
    )
    onChart({ type: 'set', key: BACKTEST_SETTING, value })
  }
  const lever = useCostLever(run ?? NO_RUN, tab !== 'optimize', saveCosts)
  const { report, grossEquity } = useCostedReport(run ?? NO_RUN, lever)
  const resolved = useResolvedSymbol(run?.symbol ?? null, chart?.id)
  const kept = useKeptRuns()
  const nameOf = useInputName()
  if (!run || setup) {
    if (!charts.length && panes.some((pane) => pane.widgets.some((item) => item.kind === 'chart')))
      return <PanelState title={t`请先切到图表标签，或将图表拆到旁边再回测`} />
    return (
      <BacktestSetup
        ctx={ctx}
        charts={charts}
        replace={run?.origin === 'script' || run?.origin === 'pine' ? run : undefined}
        onCancel={run ? () => setSetup(false) : undefined}
        onRun={(key) => {
          choose({ key, latest: newest?.key ?? key })
          setTab('field')
          setSetup(false)
          setFailure(null)
        }}
      />
    )
  }
  const okx = resolved.state === 'ready' && resolved.source.id === OKX_SERVICE_SOURCE ? resolved.instrument : null
  const savedCosts = chart
    ? (backtestSetup(chart.config.settings).costs[
        run.origin === 'pine' ? pineCostKey(run.symbol, run.layerId) : run.symbol
      ] ?? {})
    : {}
  // 回测本金不能带进启动草稿。恢复脚本本金后才允许用这份报告启动。
  const editedCapital = run.origin === 'script' && savedCosts.capital !== undefined
  const launch = chart && !editedCapital && resolved.state !== 'loading' ? checkLaunch(run, chart, okx, exits) : null
  const backtestOnly = launch?.blockers?.[0]?.kind === 'strategy'
  const handoff = launch?.ready ?? null
  const layer = chart?.config.layers.find((item) => item.id === run.layerId)
  // 分标的和导出：选中的这份看它拨杆现在的位置。
  const reports = runs.map((item) => (item === run ? report : item))
  const visible = reports.filter(
    (r) => r.chartId === run.chartId && chart?.config.layers.some((l) => l.id === r.layerId && !l.hidden),
  )
  const comparing = tab === 'live' && visible.length >= 2
  const shownTab: ReportTab = tab === 'optimize' || tab === 'compare' || tab === 'live' ? 'overview' : tab
  const closedCount = report.status.kind === 'done' ? report.status.result.trades.filter((tr) => !tr.open).length : 0
  const pages = reportPages(report.status.kind === 'done' ? closedCount : null)
  const tabs = (
    <>
      <Segmented
        size="sm"
        label={t`报告页`}
        value={comparing || tab === 'optimize' || tab === 'compare' ? null : selectedPage(shownTab)}
        onValue={(value) => setTab(value as ReportTab)}
        options={pages}
      />
      {tab !== 'optimize' && tab !== 'compare' && layer?.before && (
        <FoldTag id="before" open={fold === 'before'} onToggle={setFold}>
          {t`跟上一次比`}
        </FoldTag>
      )}
      {tab !== 'optimize' && tab !== 'compare' && canPineProof(run) && (
        <FoldTag
          id="proof"
          open={fold === 'proof'}
          onToggle={setFold}
          title={t({ message: '参数不动，拿没参与挑选的一段历史再跑一次', context: 'tooltip' })}
        >
          {t`换一段再验`}
        </FoldTag>
      )}
    </>
  )
  const old = oldRule(chart && handoff ? (chartFrame(chart.config.settings) ?? 'D') : 'D')
  const [perYear, times] = [String(old.perYear), old.ratio.toPrecision(2)]
  const change =
    old.ratio > 1
      ? t`旧引擎用 √365，本周期 √${perYear}，低估约 ${times} 倍，仓位偏大但封顶`
      : t`回测按周期年化，旧引擎固定 √365；日线一致，其他周期不同`
  const title = reportTitle(run, (message) => i18n._(message))
  const paramsOf = (entry: StrategyRun) => {
    const on = charts.find((item) => item.id === entry.chartId)?.config.layers.find(({ id }) => id === entry.layerId)
    return on
      ? paramValues(on)
          .map((item) => `${nameOf(item.title)} ${item.value}`)
          .join(' · ')
      : ''
  }
  const snapshot = chart && reportState(run, chart) === 'current' ? keptRun(run, title, paramsOf(run)) : null
  const saved = snapshot !== null && kept.some(({ id }) => id === snapshot.id)
  if (collapsed) return <TesterStrip run={report} expand={() => setCollapsed(false)} />
  return (
    <div className="kc-backtest" {...(tab === 'performance' && closedTradeActions(ctx.workspaceId, report))}>
      <CostKeeper run={run} />
      <TesterHeader
        openDialog={ctx.openDialog}
        run={run}
        runs={runs}
        charts={charts}
        select={(key) => {
          choose({ key, latest: newest!.key })
          setCostOpen(false)
          setFold(null)
          if (key !== run.key) setTab('field')
        }}
        collapse={setCollapsed}
        details={details}
        toggleDetails={() => {
          setDetails(!details)
          setCostOpen(false)
        }}
        canCompare={visible.length >= 2}
        comparing={comparing}
        compare={() => setTab(comparing ? 'overview' : 'live')}
        openTool={(tool) => {
          setTab(tool)
          setDetails(false)
          setCostOpen(false)
        }}
        openCosts={() => {
          setCostOpen(true)
          setDetails(false)
        }}
      />
      {costOpen && <TesterCosts key={`${run.key}:${run.symbol}`} run={run} saved={savedCosts} save={saveCosts} />}
      {details && (
        <section className="kc-tester-details" aria-label={t`运行详情`}>
          <div className="kc-backtest-bar">
            <span>
              {t`周期`} {(chart && chartFrame(chart.config.settings)) || '—'}
            </span>
            <span>
              {run.times.length
                ? formatDateTime(run.times[0]!, zone) + ' – ' + formatDateTime(run.times.at(-1)!, zone)
                : '—'}
            </span>
            <span>
              {t`根数`} {run.times.length}
            </span>
            <span>
              {t`成交模型`} {run.origin === 'pine' ? 'Pine OHLC' : t`K 线回放`}
            </span>
            <span>
              {t`计算耗时`} {run.elapsedMs == null ? '—' : Math.round(run.elapsedMs) + ' ms'}
            </span>
            <span>
              {t`成交精度`} {t`K 线级`}
            </span>
            <span>
              {t`成本来源`}{' '}
              {savedCosts.capital != null ||
              run.costs?.commissionFrom === 'user' ||
              run.costs?.slippageFrom === 'user' ||
              savedCosts.funding === false
                ? t`回测中修改`
                : run.constraints?.kind === 'applied'
                  ? t`A 股费率`
                  : run.costs?.commissionFrom === 'venue'
                    ? t`交易所`
                    : run.costs?.commissionFrom === 'script' || run.costs?.slippageFrom === 'script'
                      ? t`脚本`
                      : '—'}
            </span>
            {closedCount > CLUSTER_THRESHOLD && <span>{t`标记已聚合 · ${closedCount} 笔`}</span>}
            {isPerpetual(report.symbol) && report.status.kind === 'done' && (
              <PerpetualLanes run={report} detached details />
            )}
          </div>
          <div className="kc-backtest-bar kc-backtest-head">
            <Button
              size="sm"
              onClick={() => {
                setDetails(false)
                setTab('compare')
              }}
            >
              {t`已存对比`} {kept.length}
            </Button>
            {backtestOnly && <span>{t`目前只能回测`}</span>}
            {editedCapital && host.openStrategyRun && <span>{t`恢复脚本本金后可启动`}</span>}
            {!backtestOnly && host.openStrategyRun && chart && launch?.blockers && (
              <FoldTag
                id="blockers"
                tone="warn"
                open={fold === 'blockers'}
                onToggle={setFold}
                title={t`还不能启动，点开看差什么、怎么补`}
              >
                {t`不能启动 ${launch.blockers.length}`}
              </FoldTag>
            )}
            {tab !== 'optimize' && (report.costs || report.status.kind === 'done') && (
              <FoldTag id="costs" open={fold === 'costs'} onToggle={setFold} title={t`这份回测按什么成本算的`}>
                {t`成本口径`}
              </FoldTag>
            )}
            {chart && <BacktestSpanBar key={chart.id} run={run} chart={chart} />}
            <span className="kc-backtest-actions">
              <IconButton label={t`回测参数`} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                <Settings2 size={14} aria-hidden="true" />
              </IconButton>
              {tab !== 'optimize' && (
                <IconButton
                  label={saved ? t`已存下` : t`存下来比`}
                  disabled={!snapshot || saved}
                  onClick={() =>
                    snapshot && setFailure(keepRun(snapshot) ? null : t`浏览器存不下了，先在「对比」里删几份。`)
                  }
                >
                  <GitCompareArrows size={14} aria-hidden="true" />
                </IconButton>
              )}
              {tab !== 'optimize' && tab !== 'compare' && (
                <ExportButton run={report} runs={reports} riskFree={riskFree} />
              )}
              <IconButton label={t`选择策略`} onClick={() => setSetup(true)}>
                <Replace size={14} aria-hidden="true" />
              </IconButton>
              {!backtestOnly && host.openStrategyRun && (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!handoff || tab === 'optimize'}
                  onClick={() => {
                    if (!handoff || !chart) return
                    const backtest = launchBacktest(run, chart.config.settings, optimizeEntry(run.key))
                    if (!backtest) return setFailure(t`这份回测的记录不全，请重新回测再启动`)
                    const result = host.openStrategyRun?.({
                      ...handoff,
                      checked: { ...handoff.checked, change },
                      backtest,
                    })
                    setFailure(result && !result.ok ? result.message : null)
                  }}
                >
                  {launch?.blockers?.[0]?.kind === 'running' ? t`正在重算` : t`启动`}
                </Button>
              )}
            </span>
          </div>
          {!backtestOnly && host.openStrategyRun && chart && launch?.blockers && (
            <div className="kc-backtest-fold" hidden={fold !== 'blockers'}>
              <LaunchBlockers
                blockers={launch.blockers}
                fixes={{
                  pickStrategy: () => setSetup(true),
                  script: (capital) =>
                    okx && onChart({ type: 'layer', id: run.layerId, script: tsmomScript(capital, okx) }),
                  timeframe: (id) =>
                    onChart(
                      { type: 'set', key: 'barType', value: 'time' },
                      { type: 'set', key: 'timeframe', value: id },
                    ),
                  connect: () => ctx.openDialog({ type: 'connections' }),
                  show: () => onChart({ type: 'layer', id: run.layerId, hidden: false }),
                  clearExits: () => {
                    for (const key of ['stopLoss', 'takeProfit', 'maxHold'])
                      ctx.dispatch({ type: 'set', key, value: EXIT_OFF })
                  },
                }}
              />
            </div>
          )}
          {tab === 'optimize' && host.openStrategyRun && handoff && (
            <p className="kc-backtest-note">{t`启动用的是图上那组参数。先点「用这组参数」，再到报告页启动。`}</p>
          )}
          {tab !== 'optimize' && (
            <div className="kc-backtest-fold" hidden={fold !== 'costs'}>
              <PriceBasisNote run={run} />
              <CostLine run={report} />
            </div>
          )}
          {expanded && (
            <div className="kc-backtest-bar" role="group" aria-label={t`回测设置`}>
              {isAshare(run.symbol) && run.origin !== 'pine' && (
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
              {run.origin !== 'pine' && <BacktestRules ctx={ctx} />}
              {run.origin !== 'pine' && tab !== 'optimize' && <CostInputs run={run} save={saveCosts} />}
            </div>
          )}
          {expanded && handoff && (
            <div className="kc-backtest-basis">
              <p>{t`${run.initialCapital} USDT · 只做多 · 回看 ${handoff.params.lookback} 根 · 波动窗口 ${handoff.params.vol_window} 根 · 目标波动率 ${percent(Number(handoff.params.vol_target))} · 杠杆上限 ${handoff.params.max_leverage} 倍`}</p>
              <p>{t`下一根开盘撮合，同向调仓按仓位差收费。费用见「成本口径」。`}</p>
              <p>{t`已逐根对过引擎策略 ${handoff.strategyId}（版本 ${handoff.checked.version}），不同处启动前会列出确认。`}</p>
            </div>
          )}
          {report.status.kind === 'done' && report.constraints && (
            <ConstraintsReport run={report} result={report.status.result} />
          )}
        </section>
      )}
      {tab !== 'optimize' && tab !== 'compare' && layer && (
        <div className="kc-backtest-fold" hidden={fold !== 'before'}>
          <BeforeCompare key={layer.id} run={report} layer={layer} onLayer={onChart} />
        </div>
      )}
      {tab !== 'optimize' && tab !== 'compare' && fold === 'proof' && canPineProof(run) && (
        <div className="kc-backtest-fold">
          <PineProofView run={run} onClose={() => setFold(null)} />
        </div>
      )}
      {chart && <FillNotice key={run.key} chart={chart} run={run} />}
      {(tab === 'optimize' ||
        tab === 'compare' ||
        comparing ||
        shownTab !== 'overview' ||
        report.status.kind !== 'done') && <div className="kc-backtest-bar">{tabs}</div>}
      {failure && <p role="alert">{failure}</p>}
      {comparing ? (
        <LiveCompare runs={visible} riskFree={riskFree} />
      ) : tab === 'optimize' && chart && run.status.kind !== 'absent' ? (
        <OptimizeView
          key={`optimize:${run.key}`}
          run={run}
          chart={chart}
          riskFree={riskFree}
          save={saveCosts}
          onApply={(params) => onChart({ type: 'layer', id: run.layerId, params })}
          report={(preview) => (
            <PreviewReport
              key={preview.key}
              workspaceId={ctx.workspaceId}
              reportId={ctx.instance.id}
              run={preview}
              riskFree={riskFree}
              tick={resolved.state === 'ready' ? resolved.instrument.tickSize : undefined}
            />
          )}
          instrument={resolved.state === 'ready' ? resolved.instrument : null}
        />
      ) : tab === 'compare' ? (
        <KeptCompare current={snapshot} />
      ) : (
        <RunView
          key={JSON.stringify([run.key, run.symbol, run.settingsKey])}
          workspaceId={ctx.workspaceId}
          reportId={ctx.instance.id}
          run={report}
          runs={reports}
          lever={lever}
          grossEquity={grossEquity}
          tab={shownTab}
          tabs={tabs}
          setTab={setTab}
          riskFree={riskFree}
          tick={resolved.state === 'ready' ? resolved.instrument.tickSize : undefined}
          hiddenRefs={hiddenRefs}
          onHiddenRefsChange={setHiddenRefs}
        />
      )}
    </div>
  )
}

function selectedPage(tab: ReportTab) {
  if (tab === 'interval') return 'trades'
  return tab === 'field' || tab === 'overview' || tab === 'performance' || tab === 'trades' ? tab : null
}

/** 报告的几页，图上的策略与参数优化里看的某一组共用。 */
function useReportPages() {
  const { t } = useLingui()
  return (count: number | null): (readonly [ReportTab, string])[] => [
    ['field', t`复盘`],
    ['overview', t`概览`],
    ['performance', t`表现`],
    ['trades', count === null ? t`交易` : `${t`交易`} ${count}`],
  ]
}
/** 参数优化里某一组的完整报告（#1105）：跟图上那份同一套页。图上画的是另一组参数，所以不能点交易去图上定位。 */
function PreviewReport({
  workspaceId,
  reportId,
  run,
  riskFree,
  tick,
}: {
  workspaceId: string
  reportId: string
  run: StrategyRun
  riskFree: number
  tick?: number
}) {
  const { t } = useLingui()
  const [tab, setTab] = useState<ReportTab>('overview')
  const pages = useReportPages()(
    run.status.kind === 'done' ? run.status.result.trades.filter((tr) => !tr.open).length : null,
  )
  const tabs = (
    <>
      <Segmented
        size="sm"
        label={t`这一组的报告页`}
        value={selectedPage(tab)}
        onValue={(value) => setTab(value as ReportTab)}
        options={pages}
      />
      <PreviewTools open={setTab} />
    </>
  )
  return (
    <>
      {(tab !== 'overview' || run.status.kind !== 'done') && <div className="kc-backtest-bar">{tabs}</div>}
      <RunView
        workspaceId={workspaceId}
        reportId={reportId}
        run={run}
        runs={[run]}
        tab={tab}
        tabs={tabs}
        setTab={setTab}
        riskFree={riskFree}
        tick={tick}
        detached
      />
    </>
  )
}

function RunView({
  workspaceId,
  reportId,
  run,
  runs,
  tab,
  tabs,
  setTab,
  riskFree,
  tick,
  lever = null,
  grossEquity = null,
  detached = false,
  hiddenRefs,
  onHiddenRefsChange,
}: {
  workspaceId: string
  reportId: string
  run: StrategyRun
  runs: readonly StrategyRun[]
  tab: ReportTab
  tabs: ReactNode
  setTab: (tab: ReportTab) => void
  riskFree: number
  tick?: number
  /** 成本拨杆；没有是 A 股或参数优化里的某一组。run 已经按它现在的成本改过账。 */
  lever?: CostLever | null
  /** 不计成本的权益，跟 run.times 逐根对齐。 */
  grossEquity?: readonly number[] | null
  /** 不是图上那份策略的报告：不联动图表，也不回放。 */
  detached?: boolean
  hiddenRefs?: readonly string[]
  onHiddenRefsChange?: (next: readonly string[]) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const exitLabel = useExitLabel()
  // 日线及更粗的回测只写日期（#3039）：成交按哪一根算，一根就是一个交易日；收盘、开盘写在出场原因里。分钟线照旧写到时刻。
  const when = (time: number) =>
    run.cadence === 'daily' || run.cadence === 'coarse' ? formatDate(time, zone) : formatDateTime(time, zone)
  const status = run.status
  const chosen = useTradeFocus(workspaceId, run.chartId)
  const focus = detached ? null : chosen
  const { link } = usePanelHost()
  const inspectTime = useCallback(
    (time: number | null) => {
      link.deliver([run.chartId], { type: 'reportTime', workspaceId, reportId, symbol: run.symbol, time })
    },
    [link, workspaceId, reportId, run.chartId, run.symbol],
  )
  // 权益图显示哪一段：'all'、预设窗口、框选的时间段，或点选的一段回撤（按谷底时刻记，补历史后下标变了也还停在原处）。
  const [range, setRange] = useState<string | { first: number; last: number; trough?: number } | { trough: number }>(
    'all',
  )

  const [rate, setRate] = useState(false)
  const [interval, setDetailPeriod] = useState<{ from: number; to: number } | null>(null)
  const result = status.kind === 'done' ? status.result : null
  const [bin, setBin] = useState<{ from: number; to: number } | null>(null)
  const stats = useMemo(
    () => (result ? reportStats(result.trades, result.equity, run.initialCapital) : null),
    [result, run.initialCapital],
  )
  const analysis = useMemo(() => (result ? analyze(run, result, riskFree) : null), [run, result, riskFree])
  const titles = useMemo(
    () => run.times.map((time, index) => `#${index + 1} · ${formatDateTime(time, zone)}`),
    [run.times, zone],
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
  if (!result || !stats || !analysis) return null
  if (tab === 'exits')
    return <ExitTrialView key={run.key} run={run} result={result} workspaceId={workspaceId} detached={detached} />
  if (tab === 'monteCarlo') return <LuckView key={run.key} result={result} />
  if (tab === 'monthly') return <MonthlyReturnsView run={run} result={result} />
  const replay = (selected: BacktestTrade | undefined) =>
    selected && (
      <div className="kc-backtest-bar">
        <Button
          size="sm"
          variant="primary"
          disabled={!selected || selected.open || selected.exitTime === null || selected.exitPrice === null}
          onClick={() => selected && focusChartTrade(workspaceId, run, selected, true)}
        >
          {selected?.open ? t`尚未平仓` : t`回放这笔`}
        </Button>
        {selected && (
          <span>
            #{selected.id + 1} · {selected.side === 'long' ? t`多` : t`空`} · {formatDateTime(selected.entryTime, zone)}{' '}
            · <PnlText value={selected.pnl}>{signed(selected.pnl)}</PnlText>
          </span>
        )}
      </div>
    )
  const signal = (index: number | null) => (index === null ? t`平仓` : (run.signals[index] ?? `#${index}`))
  const tradeColumns: ListColumn<BacktestTrade>[] = [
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
      text: (trade) => when(trade.entryTime),
      title: (trade) => `${signal(trade.signal)} · ${when(trade.entryTime)}`,
    },
    {
      id: 'exit',
      label: t`出场`,
      width: 138,
      type: 'time',
      value: (trade) => trade.exitTime,
      text: (trade) => (trade.open || trade.exitTime === null ? t`未平` : when(trade.exitTime)),
      title: (trade) =>
        trade.open || trade.exitTime === null ? t`未平` : `${signal(trade.exitSignal)} · ${when(trade.exitTime)}`,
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
      text: (trade) => tradeQuantity(trade.quantity),
      title: (trade) => String(trade.quantity),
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
    { id: 'exitReason', label: t`出场原因`, width: 110, text: exitLabel },
  ]
  const renderTrades = (
    rows: readonly BacktestTrade[],
    key = run.key,
    columns: readonly ListColumn<BacktestTrade>[] = tradeColumns,
  ) => {
    const selected = focusedTrade(run, rows, focus)
    return (
      <>
        {!detached && replay(selected)}
        <DataGrid
          key={key}
          label={t`交易列表`}
          rows={rows}
          rowId={tradeRowId}
          restoreRow={selected && tradeRowId(selected)}
          onOpen={detached ? undefined : (trade) => focusChartTrade(workspaceId, run, trade)}
          rowState={{ isOpened: (trade) => trade === selected }}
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
  // 分布上选中的那一档：交易列表只留这几笔，多一列每边毛利；点一笔，图表跳过去，这里写它离回本多远。
  const costTrades = ({ view }: CostLever, { from, to }: { from: number; to: number }) => {
    const rows = view.closed.filter(({ edge }) => edge >= from && edge < to)
    const edges = new Map(rows.map(({ trade, edge }) => [trade, edge]))
    const trades = rows.map(({ trade }) => trade)
    const picked = focusedTrade(run, trades, focus)
    const edge = picked && edges.get(picked)
    const cost = rows.find(({ trade }) => trade === picked)?.cost ?? 0
    return (
      <>
        <div className="kc-backtest-bar" data-cost="bin">
          <span>{t`每边毛利 ${from} 到 ${to} bp，${rows.length} 笔`}</span>
          {picked && edge !== undefined && (
            <span data-cost="distance">
              {edge < cost
                ? t`第 ${picked.id + 1} 笔：每边毛利 ${bp(edge)}，离回本差 ${bp(cost - edge)}`
                : t`第 ${picked.id + 1} 笔：每边毛利 ${bp(edge)}，付完成本还多 ${bp(edge - cost)}`}
            </span>
          )}
          <Button size="sm" onClick={() => setBin(null)}>{t`收起`}</Button>
        </div>
        {renderTrades(trades, `cost:${from}`, [
          ...tradeColumns,
          {
            id: 'edge',
            label: t`每边毛利 bp`,
            width: 90,
            align: 'end',
            value: (trade) => edges.get(trade) ?? 0,
            text: (trade) => (edges.get(trade) ?? 0).toFixed(1),
          },
        ])}
      </>
    )
  }
  const unfilledNote = result.skipped.some((skip) => skip.reason === 'unfilled') && (
    <p className="kc-backtest-note">{t`有委托到最后一根没成交完（成交量太小）。`}</p>
  )
  if (tab === 'field')
    return (
      <Recap
        run={run}
        result={result}
        detached={detached}
        onTrade={detached ? undefined : (trade) => focusChartTrade(workspaceId, run, trade)}
        onTime={detached || focus?.replay ? undefined : inspectTime}
      />
    )
  if (tab === 'performance') {
    const selected = focusedTrade(run, result.trades, focus)
    return (
      <>
        <TesterPerformance run={run} stats={stats} analysis={analysis} result={result} exact={lever?.exact ?? true} />
        {symbolRunsOf(run, runs).length > 1 && <Symbols run={run} runs={runs} />}
        {run.cadence === 'intraday' ? (
          <TradingHours
            key={JSON.stringify([run.key, run.symbol, run.configKey, zone])}
            zone={zone}
            trades={result.trades}
            signed={signed}
            renderTrades={renderTrades}
          />
        ) : (
          <p className="kc-backtest-note">{t`日内周期可查看交易时段`}</p>
        )}
        <details>
          <summary>{t`已平仓明细`}</summary>
          {unfilledNote}
          <SampleNote analysis={analysis} />
          {selected && !selected.open && selected.exitTime !== null && selected.exitPrice !== null && replay(selected)}
          <ClosedReport
            run={run}
            result={result}
            perYear={analysis.strategy.perYear}
            riskFree={riskFree}
            openPnl={stats.openPnl}
          />
        </details>
      </>
    )
  }
  if (tab === 'overview') {
    // #3219：拖动时的估算还没停下来，先按权益曲线写。
    const ruined = result.ruined?.bar ?? (lever ? result.equity.findIndex((value) => value <= 0) : -1)
    const ruinedAt = run.times[ruined]
    const canRate = run.initialCapital > 0
    const byRate = canRate && rate
    const basis = byRate ? 'rate' : 'amount'
    const points = equityPoints(run.times, result.equity, run.initialCapital, basis)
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
    const worst = drawdownWindow(points)
    const bounds = typeof range === 'object' && 'first' in range ? range : null
    const first = bounds ? points.findIndex((point) => point.time === bounds.first) : -1
    const last = bounds ? points.findIndex((point) => point.time === bounds.last) : -1
    const selected = first >= 0 && last > first
    const picked =
      typeof range === 'object' && range.trough != null ? points.findIndex((point) => point.time === range.trough) : -1
    const drawdown =
      range === 'drawdown'
        ? worst
        : picked < 0
          ? null
          : selected
            ? {
                peak: first,
                trough: picked,
                recovered: points[last]!.equity >= points[first]!.equity ? last : null,
              }
            : drawdownAt(points, picked)
    const worstPoint = worst && points[worst.trough]
    // 选区按时刻保存。图表补更早历史后，下标变了，窗口仍停在选中的 K 线上。
    const brushed = selected && !drawdown
    const start = brushed
      ? first
      : active
        ? points.findIndex((point) => point.time >= endTime - active[1])
        : (drawdown?.peak ?? 0)
    const end = selected ? last + 1 : drawdown?.recovered != null ? drawdown.recovered + 1 : points.length
    const fromBar = brushed || !!active || drawdown?.peak != null
    const windowLabel = (i: number) =>
      run.cadence === 'intraday' ? formatMonthDayMinute(points[i]!.time, zone) : when(points[i]!.time)
    const view = brushed ? 'brushed' : drawdown ? 'drawdown' : (active?.[0] ?? 'all')
    const from = run.times[start]
    const to = run.times[end - 1]
    // 上一次亏光停在半路的，后面没有值。
    const earlier =
      run.before?.status.kind === 'done'
        ? run.times.map((_, index) => {
            const { status } = run.before!
            return status.kind === 'done' ? (status.result.equity[index] ?? null) : null
          })
        : null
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
      ...(grossEquity ? [{ id: 'gross', name: t`不计成本`, values: grossEquity, texts: grossEquity.map(money) }] : []),
      ...(earlier
        ? [
            {
              id: 'before',
              name: t`上一次`,
              values: earlier,
              texts: earlier.map((value) => (value === null ? '—' : money(value))),
            },
          ]
        : []),
    ]
    // 最深回撤的提示跟当前显示的区间走。
    const visible = fromBar
      ? equityPoints(run.times, result.equity, run.initialCapital, basis, { start, end })
      : points.slice(start, end)
    const shown = visible.map((point, index) => ({
      ...point,
      title: titles[start + index] ?? '',
      equityText: money(point.equity),
      drawdownText: byRate ? percent(point.drawdown) : money(point.drawdown),
    }))
    const deep = drawdownWindow(shown)
    const deepest = deep && shown[deep.trough]
    const deepestNote =
      deep && deepest
        ? t`最深 ${deepest.drawdownText} · ${deep.peak === null ? t`初始资金` : windowLabel(start + deep.peak)} → ${deep.recovered === null ? t`期末未恢复` : windowLabel(start + deep.recovered)}`
        : undefined
    return (
      <>
        {ruinedAt !== undefined && (
          <p className="kc-cost-answer" data-ruined={ruined} role="alert">
            {result.ruined?.short
              ? t`第 ${ruined + 1} 根（${formatDateTime(ruinedAt, zone).slice(0, 16)}）亏光强平，不再开仓；亏超本金按 0 记。`
              : t`第 ${ruined + 1} 根（${formatDateTime(ruinedAt, zone).slice(0, 16)}）亏光强平，不再开仓。`}
          </p>
        )}
        <div className="kc-backtest-bar">{tabs}</div>
        <div className="kc-tester-overview">
          <KeyStats
            className="kc-backtest-stats"
            title={t`关键指标`}
            layout="inline"
            items={[
              {
                id: 'net',
                label: t({ message: '净利润', context: 'strategy tester' }),
                value: <PnlText value={stats.netProfit}>{signed(stats.netProfit)}</PnlText>,
                sub: (
                  <PnlText value={stats.netProfit}>
                    {percent(run.initialCapital > 0 ? stats.totalReturn : null)}
                  </PnlText>
                ),
              },
              {
                id: 'winRate',
                label: t`胜率`,
                value: percent(stats.winRate),
                sub: t`${stats.wins} 胜 / ${stats.losses} 负`,
              },
              {
                id: 'profitFactor',
                label: t`盈亏比`,
                value: ratio(stats.profitFactor),
              },
              {
                id: 'drawdown',
                label: t`最大回撤`,
                value: (
                  <PnlText value={stats.maxDrawdown}>
                    {percent(run.initialCapital > 0 ? stats.maxDrawdownPct : null)}
                  </PnlText>
                ),
                sub: <PnlText value={stats.maxDrawdown}>{money(stats.maxDrawdown)}</PnlText>,
                pressed: !!drawdown,
                disabled: !worstPoint,
                onPress: worstPoint ? () => setRange(drawdown ? 'all' : 'drawdown') : undefined,
              },
              {
                id: 'sharpe',
                label: t`夏普`,
                value: ratio(analysis.strategy.sharpe),
              },
              {
                id: 'trades',
                label: t`笔数`,
                value: stats.count,
                sub: (
                  <>
                    {result.trades.length - stats.count > 0 && t`${result.trades.length - stats.count} 未平 · `}
                    {t`持仓占比`} {percent(exposure(result))}
                  </>
                ),
              },
            ]}
          />
          <div className="kc-backtest-split" data-drawdown={drawdown ? 'on' : undefined}>
            <EquityCurve
              key={view}
              defaultHidden={DEFAULT_HIDDEN_REFS}
              hidden={hiddenRefs}
              onHiddenChange={onHiddenRefsChange}
              onInspectTime={detached || focus?.replay ? undefined : inspectTime}
              settings={{
                label: t`权益图设置`,
                primary: ['buyHold', 'before'],
                controls: (
                  <>
                    {canRate && (
                      <Segmented
                        size="sm"
                        label={t`回撤口径`}
                        value={byRate ? 'rate' : 'amount'}
                        onValue={(value) => setRate(value === 'rate')}
                        options={[
                          ['amount', t`回撤额`],
                          ['rate', t`回撤率`],
                        ]}
                      />
                    )}
                    {view !== 'all' && from != null && to != null && (
                      <Button
                        size="sm"
                        onClick={() => {
                          setDetailPeriod({ from, to })
                          setTab('interval')
                        }}
                      >
                        {t`区间交易 ${overlappingTrades(result.trades, from, to).length}`}
                      </Button>
                    )}
                    {(available.length > 0 || drawdown || brushed) && (
                      <Segmented
                        size="sm"
                        label={t`权益图显示区间`}
                        value={drawdown || brushed ? null : view}
                        onValue={setRange}
                        options={[...available.map(([key]) => [key, key] as const), ['all', t`全部`]]}
                      />
                    )}
                  </>
                ),
              }}
              summary={
                drawdown && (
                  <>
                    <span>{drawdown.peak === null ? t`初始资金` : t`前高 ${windowLabel(drawdown.peak)}`}</span>
                    <span>{t`谷底 ${windowLabel(drawdown.trough)}`}</span>
                    <span>
                      {drawdown.recovered === null ? t`截至期末未恢复` : t`恢复 ${windowLabel(drawdown.recovered)}`}
                    </span>
                  </>
                )
              }
              references={references.map((ref) => ({
                ...ref,
                values: ref.values.slice(start, end),
                texts: ref.texts.slice(start, end),
              }))}
              readout={(point, index) => {
                const base = fromBar ? points[start]!.equity : run.initialCapital
                const held = analysis.buyHold?.curve[start + index]
                const heldBase = fromBar ? analysis.buyHold?.curve[start] : run.initialCapital
                const strategy = base > 0 ? (point.equity - base) / base : null
                const hold =
                  heldBase != null && heldBase > 0 && held != null && Number.isFinite(held)
                    ? (held - heldBase) / heldBase
                    : null
                return (
                  <>
                    <span className="kc-tester-date">{formatDateTime(point.time, zone)}</span>
                    <span>
                      {view === 'all' ? t`策略` : t`区间策略`} ({t`含未平仓`}) <b>{percent(strategy)}</b>
                    </span>
                    <span className="kc-tester-reference">
                      {t`买入持有`} <b>{percent(hold)}</b>
                    </span>
                    <span className="kc-tester-reference">
                      {t`超额`}{' '}
                      <b>
                        {strategy !== null && hold !== null ? t`${((strategy - hold) * 100).toFixed(2)} 个百分点` : '—'}
                      </b>
                    </span>
                  </>
                )
              }}
              points={shown}
              title={t`权益曲线`}
              hint={t({ message: '初始资金 + 已平与未平盈亏，每根 K 线收盘一点', context: 'tooltip' })}
              baseline={run.initialCapital > 0 ? { value: run.initialCapital, label: t`起始资金` } : undefined}
              drawdownNote={deepestNote}
              select={
                detached
                  ? undefined
                  : {
                      range: brushed ? { from: points[first]!.time, to: points[last]!.time } : null,
                      label: t`权益图：点线跳交易，点回撤看持仓，拖看区间`,
                      onPick: (index, zone) => {
                        const at = points[start + index]
                        if (!at) return
                        if (zone === 'drawdown') {
                          const segment = drawdownAt(shown, index)
                          if (!segment) return
                          const trough = shown[segment.trough]!.time
                          setRange(
                            fromBar && segment.peak !== null
                              ? {
                                  first: shown[segment.peak]!.time,
                                  last: shown[segment.recovered ?? shown.length - 1]!.time,
                                  trough,
                                }
                              : { trough },
                          )
                        } else {
                          const trade = tradeAtTime(result.trades, at.time)
                          if (trade) focusChartTrade(workspaceId, run, trade)
                        }
                      },
                      onBrush: (left, right) => {
                        const lo = points.findIndex((point) => point.time >= left)
                        const hi = points.findLastIndex((point) => point.time <= right)
                        if (lo >= 0 && hi > lo) setRange({ first: points[lo]!.time, last: points[hi]!.time })
                      },
                      onClear: () => setRange('all'),
                    }
              }
              name={grossEquity ? t`计成本` : t`权益`}
              axis={money}
              label={t`权益曲线与回撤`}
              zone={zone}
            />
            {drawdown && from != null && to != null && (
              <div className="kc-backtest-ddtrades" data-dd-trades>
                <div className="kc-backtest-bar">
                  <span>
                    {t`这段回撤里持仓 ${overlappingTrades(result.trades, from, to).length} 笔，点一笔，主图跳到它的开仓`}
                  </span>
                  <Button size="sm" onClick={() => setRange('all')}>{t`收起`}</Button>
                </div>
                {overlappingTrades(result.trades, from, to).length === 0 ? (
                  <p className="kc-backtest-note">{t`这段回撤里没有持仓。`}</p>
                ) : (
                  renderTrades(
                    overlappingTrades(result.trades, from, to),
                    `dd:${from}:${to}`,
                    tradeColumns.filter(({ id }) => ['id', 'entry', 'exit', 'pnl'].includes(id)),
                  )
                )}
              </div>
            )}
          </div>
        </div>
        {isPerpetual(run.symbol) && <PerpetualLanes run={run} detached={detached} />}
        {lever && <CostHead lever={lever} />}
        {points.length > 2 && (
          <BrushStrip
            values={result.equity}
            value={[start, end]}
            onValueChange={([left, right]) =>
              setRange(
                left === 0 && right === points.length
                  ? 'all'
                  : { first: points[left]!.time, last: points[right - 1]!.time },
              )
            }
            formatX={windowLabel}
            labels={{ start: t`窗口起点`, end: t`窗口终点`, window: t`窗口` }}
          />
        )}
        {lever && <CostBreakdown lever={lever} bin={bin} onBin={setBin} />}
        {lever && bin && costTrades(lever, bin)}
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
              note={
                analysis.dailyMetrics
                  ? t`${analysis.strategy.periods} 个交易日`
                  : analysis.short
                    ? t`数据不到 2 天`
                    : t`此周期没有日频指标`
              }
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
              label={t`最大回撤额`}
              value={money(stats.maxDrawdown)}
              tone={tone(stats.maxDrawdown)}
              note={run.initialCapital > 0 ? t`最大回撤率 ${percent(stats.maxDrawdownPct)}` : undefined}
              fill
            />
          </span>
        </div>
        {unfilledNote}
        <DailyMetricsNote analysis={analysis} />
        {analysis.ashare && <BenchmarkNote analysis={analysis} />}
        <Comparison analysis={analysis} commission={stats.commission} riskFree={riskFree} />
      </>
    )
  }
  // 窄报告区优先展示盈亏，出场原因放在末列。
  if (tab === 'interval' && interval) {
    const { from, to } = interval
    const related = overlappingTrades(result.trades, from, to)
    return (
      <>
        <div className="kc-backtest-bar">
          <Button size="sm" onClick={() => setTab('overview')}>{t`返回曲线`}</Button>
          <span>{t`${when(from)} 至 ${when(to)} · 期间持仓 ${related.length} 笔`}</span>
          <Button size="sm" onClick={() => setTab('trades')}>{t`全部交易`}</Button>
        </div>
        {related.length === 0 ? (
          <p className="kc-backtest-note">{t`选区内没有持仓。`}</p>
        ) : (
          renderTrades(related, `${from}:${to}`)
        )}
      </>
    )
  }
  return (
    <>
      {!detached && replay(focusedTrade(run, result.trades, focus))}
      <TesterTrades
        run={run}
        result={result}
        workspaceId={workspaceId}
        detached={detached}
        selected={focusedTrade(run, result.trades, focus)}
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
      <p className="kc-backtest-note">{t`未平 ${open} 笔，浮动盈亏 ${pnl}；本页只算平仓。`}</p>
      {missing > 0 && <p className="kc-backtest-note">{t`${missing} 笔缺出场时间/价格，未计入本页。`}</p>}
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

/** 策略与买入持有（A 股再加沪深 300）逐项对照；数跟上面的大数字是同一份。 */
function Comparison({ analysis, commission, riskFree }: { analysis: Analysis; commission: number; riskFree: number }) {
  const { t } = useLingui()
  type Row = { id: string; label: string; value: string; buyHold?: string; benchmark?: string }
  const hold = analysis.buyHold?.reading ?? null
  const bench = analysis.benchmark.kind === 'ok' ? analysis.benchmark.reading : null
  const reading = (key: (item: CurveReading) => string): Pick<Row, 'buyHold' | 'benchmark'> => ({
    buyHold: hold ? key(hold) : '—',
    benchmark: bench ? key(bench) : '—',
  })
  const rows: Row[] = [
    { id: 'commission', label: t`手续费`, value: money(commission) },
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
    ...(analysis.ashare ? [{ id: 'excess', label: t`超额收益（对沪深 300）`, value: percent(analysis.excess) }] : []),
  ]
  return (
    <>
      <ListTable
        label={t`绩效`}
        rows={rows}
        rowId={(row) => row.id}
        columns={[
          { id: 'label', label: t`指标`, width: 200, text: (row: Row) => row.label },
          { id: 'value', label: t`策略`, width: 120, align: 'end', text: (row) => row.value },
          { id: 'buyHold', label: t`买入持有`, width: 120, align: 'end', text: (row) => row.buyHold ?? '' },
          ...(analysis.ashare
            ? [
                {
                  id: 'benchmark',
                  label: t`沪深 300`,
                  width: 120,
                  align: 'end' as const,
                  text: (row: Row) => row.benchmark ?? '',
                },
              ]
            : []),
        ]}
      />
      <Basis analysis={analysis} riskFree={riskFree} />
    </>
  )
}

/** 周期超过一天时保留区间收益与曲线。 */
function DailyMetricsNote({ analysis }: { analysis: Analysis }) {
  const { t } = useLingui()
  if (analysis.dailyMetrics) return null
  return (
    <p className="kc-backtest-note" data-daily-metrics="unavailable">
      {analysis.short
        ? t`数据不到 2 天，不算年化、夏普、索提诺；拉长历史再看。`
        : t`没有日频收益，不算年化、夏普、索提诺；只看区间收益与曲线。`}
    </p>
  )
}

/** 沪深 300 对照没有时写原因（不编数）；有的话写它怎么对齐到这张图的 K 线。 */
/** 样本低于下限时提醒夏普与索提诺靠不住：净值大多数日子不动，标准差接近 0，比值被放大（R8；下限是起步值，待定，#2391）。 */
function SampleNote({ analysis }: { analysis: Analysis }) {
  const { t } = useLingui()
  const { sample } = analysis
  if (!sample.low || analysis.short) return null
  return (
    <p className="kc-backtest-note" data-sample="low">
      {t`样本太少（${sample.trades} 笔、持仓 ${sample.heldDays} 天，低于 ${MIN_SAMPLE_TRADES} 笔或 ${MIN_SAMPLE_HELD_DAYS} 天），夏普和索提诺会被放大，只能参考`}
    </p>
  )
}

function BenchmarkNote({ analysis }: { analysis: Analysis }) {
  const { t } = useLingui()
  const { benchmark } = analysis
  if (benchmark.kind === 'none')
    return (
      <p className="kc-backtest-note" data-benchmark="none">
        {t`沪深 300 对照：这次回测没有带基准。`}
      </p>
    )
  if (benchmark.kind === 'error')
    return (
      <p className="kc-backtest-note" data-benchmark="error">
        {benchmark.error === 'coarse_cadence'
          ? t`此周期没有日频基准，不对照沪深 300。`
          : t`沪深 300 对照失败（${benchmark.symbol}）：${benchmark.message ?? benchmark.error}。`}
      </p>
    )
  return benchmark.mode === 'previous-close' ? (
    <p className="kc-backtest-note" data-benchmark="ok">
      {t`沪深 300 对照：分钟线按前一交易日收盘对齐。`}
    </p>
  ) : null
}

/** 公式口径：每个读数怎么算、用了什么无风险利率、样本多长（口径出处在市场包 backtest-stats.ts 头注释）。 */
function Basis({ analysis, riskFree }: { analysis: Analysis; riskFree: number }) {
  const { t } = useLingui()
  const { perYear, periods } = analysis.strategy
  return (
    <details className="kc-backtest-basis">
      <summary>{t`口径`}</summary>
      {analysis.dailyMetrics ? (
        <>
          <p>{t`每天一个收益：当天末权益÷前一天末权益−1，共 ${periods} 个交易日（北京时间）`}</p>
          <p>{t`无风险利率 ${riskFree}%/年（rf 按此折算），可在上面改。`}</p>
          <p>
            {analysis.ashare
              ? t`一年期数 N = ${perYear}（按 A 股交易日历）。`
              : t`一年期数 N = ${perYear}（全天候 365，其余 252）。`}
          </p>
          <p>{t`夏普、索提诺、年化按标准公式算；样本不足时显示「—」。`}</p>
        </>
      ) : analysis.short ? null : (
        <p>{t`这次回测没有每天的收益，算不出年化收益、夏普和索提诺，还能看区间收益和曲线`}</p>
      )}
      <p>
        {analysis.ashare
          ? t`买入持有：首根开盘买入、末根收盘卖出，不计费用；沪深 300 从首个收盘起算`
          : t`买入持有：首根开盘买入、末根收盘卖出，不计费用。`}
      </p>
    </details>
  )
}

function Symbols({ run, runs }: { run: StrategyRun; runs: readonly StrategyRun[] }) {
  const { t } = useLingui()
  const same = symbolRunsOf(run, runs)
  const rows = symbolRows(same)
  const waiting = runs.filter((item) => item.title === run.title && item.status.kind === 'running')
  const failed = runs.filter((item) => item.title === run.title && item.status.kind === 'error')
  const names = (list: readonly StrategyRun[]) => list.map((item) => item.symbolName ?? item.symbol).join(' · ')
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
          { id: 'net', label: t`净盈亏`, width: 100, align: 'end', text: (row) => signed(row.netProfit) },
          { id: 'return', label: t`收益率`, width: 90, align: 'end', text: (row) => percent(row.totalReturn) },
          { id: 'dd', label: t`最大回撤`, width: 90, align: 'end', text: (row) => percent(row.maxDrawdownPct) },
          { id: 'fee', label: t`手续费`, width: 90, align: 'end', text: (row) => money(row.commission) },
        ]}
      />
      {waiting.length > 0 && (
        <p className="kc-backtest-note" data-symbols="waiting">{t`正在按成本重算：${names(waiting)}`}</p>
      )}
      {failed.length > 0 && <p className="kc-backtest-note" role="alert">{t`没算出来，不在表里：${names(failed)}`}</p>}
      <p className="kc-backtest-note">{t`各品种按各自费用算；含未平仓浮盈到末根。`}</p>
      <p className="kc-backtest-note">{t`同策略在各图的回测结果，一品种一行。`}</p>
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

/** 算进净盈亏的资金费；没算（现货、关了、历史缺）是 null，不写 0。 */
const fundingTotal = ({ funding }: BacktestResult) =>
  funding?.kind === 'ok' ? funding.charges.reduce((sum, item) => sum + item.amount, 0) : null

/** 导出 CSV：概要、净值曲线、交易、分标的四段，全量（不管页面画了多少）。 */
function ExportButton({ run, runs, riskFree }: { run: StrategyRun; runs: readonly StrategyRun[]; riskFree: number }) {
  const { t, i18n } = useLingui()
  const result = run.status.kind === 'done' ? run.status.result : null
  // 别的品种还没按自己的成本跑好：这时导出会少几行。
  const waiting = runs.some((item) => item.title === run.title && item.status.kind === 'running')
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
          // 跟概要页同一口径：算到期末，含没平的。
          [t`净盈亏`, stats.finalEquity - run.initialCapital, null, null],
          [t`其中已平仓`, stats.netProfit, null, null],
          [t`其中未平仓`, stats.openPnl, null, null],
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
          [t`滑点`, result.costs?.slippage ?? null, null, null],
          [t`资金费`, fundingTotal(result), null, null],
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
        header: [t`品种`, t`名称`, t`已平交易`, t`胜率`, t`净盈亏`, t`收益率`, t`最大回撤`, t`手续费`],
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
    <IconButton label={t`导出 CSV`} disabled={!result || waiting} onClick={exportCsv}>
      <Download size={14} aria-hidden="true" />
    </IconButton>
  )
}
