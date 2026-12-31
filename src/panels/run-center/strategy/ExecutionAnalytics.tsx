// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useRef, useState, useEffect, type ReactNode } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { dec } from '@katanaview/ledger'
import { createLinkHub, LinkGroupProvider } from '@katana-ui/react/blocks'
import { GaugeBar } from '@katana-ui/react/quotes'
import { ExecutionVolume, CalendarCosts } from './ExecutionVolume'
import type { CalendarStep } from './calendar-volumes'
import { openSourceIds } from '../../../connections/connect/connection'
import { useDirectory } from '../../../connections/sources/data-sources'
import { liveSourceFor } from '../../../connections/sources/sources'
import { MarketUptime } from './MarketUptime'
import { Select } from '../../../ui/Select'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { Button } from '../../../ui/Button'
import { usePanelHost } from '../../kit/host'
import type { PanelContext } from '../../kit/types'
import { useCostBasisLabels, useCostExclusions } from './use-cost-exclusions'
import { executionMethodLabel, feeItemsText } from '../../ledger-tables/ledger-view'
import { costReport, feeGap } from './execution-cost'
import { executionTotals, type ExecutionMetric } from './execution-insight'
import {
  childOutcomes,
  done,
  executionIssueCounts,
  executionIssues,
  executionRows,
  venueOf,
  venueQuality,
} from './execution-monitor'
import { useDisplayZone } from '../../../time/use-display-zone'
import { formatDateTime, formatTime, sameDay } from '../../../time/format'
import { venueLabel, marketColor } from './market-breakdown'
import { orderStatus } from './activity'
import { orderKey, instanceKey } from './selection'
import type { StrategyView } from './types'
import { StrategyContributions, type CostSlice } from './StrategyContributions'
import { ExecutionIssues } from './ExecutionIssues'
import { PanelState } from '../../kit/PanelState'
import type { CheckSelection } from './execution-check'
import { ExecutionCheck, ExecutionCheckStatus } from './ExecutionCheck'
import { ExecutionForecast } from './ExecutionForecast'
import { VenueResults } from './VenueResults'
import { OrderJourney } from './OrderJourney'
import { useExecutionData } from './use-execution-data'
import { ExecutionLatency } from './ExecutionLatency'
import { ExecutionFills } from './ExecutionFills'
import { PortfolioAssets } from './PortfolioAssets'
import { executionList } from './interval-cost'
import { sizeText } from './strategy-benchmarks'
import { useExecutionPrices } from './use-strategy-benchmarks'
import { StrategyBenchmarks, BenchmarkSummary, useBenchmarkComparison } from './StrategyBenchmarks'
import { IntervalDetail } from './IntervalDetail'
import { PlanState } from './PlanAudit'

const pct = (n: number) => n.toFixed(1) + '%'

// Talos Analytics p.13 的同屏阅读顺序。订单率按独立单和末级子单计，成交额只取同币种。
type AnalyticsProps = {
  ctx: PanelContext
  monitor: (id: string) => void
  initialPage: string
  view: StrategyView
  pickInstance: (id: string, symbol?: string) => void
  controls: ReactNode
}
export function ExecutionAnalytics(props: AnalyticsProps) {
  const [hub] = useState(() => createLinkHub())
  return (
    <LinkGroupProvider hub={hub}>
      <ExecutionBody {...props} />
    </LinkGroupProvider>
  )
}

function ExecutionBody({ ctx, view: source, pickInstance, controls, initialPage, monitor }: AnalyticsProps) {
  const [compare, setCompare] = useState(false)
  const [records, setRecords] = useState(false)
  const [runSelection, setRunSelection] = useState<CheckSelection>(null)
  const [subscriptions, setSubscriptions] = useState<Record<string, string>>({})
  const [inspection, setInspection] = useState('benchmark')
  const { t } = useLingui()
  const host = usePanelHost()
  const zone = useDisplayZone()
  const connections = useSelector(host.store, (s) => s.prefs.connections)
  const ids = openSourceIds(connections)
  useDirectory(ids)
  const [requestedPage, setPage] = useState(initialPage)
  const page = source.instances?.length ? requestedPage : 'assets'
  const [metric, setMetric] = useState('')
  const [gapsOnly, setGapsOnly] = useState(false)
  const [sectionId, setSection] = useState('')
  const [step, setStep] = useState<'auto' | CalendarStep>('auto')
  const [costSlice, setCostSlice] = useState<CostSlice>({ dimension: 'strategy' })
  const [threshold, setThreshold] = useState('')
  const deadline = threshold && Number(threshold) > 0 ? Number(threshold) * 1000 : null
  const { selected } = source
  const rows = executionRows(selected?.orders ?? [], source.now ?? 0, deadline)
  const data = useExecutionData(source, pickInstance, rows)
  const { period, setPeriod, filter, change, latency } = data
  const scoped = data.orders()
  const { view, prices: pricesByWindow } = useExecutionPrices(
    data.view,
    ids,
    rows,
    page === 'orders' && compare ? scoped : undefined,
  )
  const { costFills } = view
  const report = useMemo(() => costReport(costFills), [costFills])
  const basisLabels = useCostBasisLabels()
  const reasons = useCostExclusions(report.skipped)
  const sections = [...report.sections, ...report.feeSections]
  const key = (s: (typeof sections)[number]) => s.currency + ' / ' + s.basis
  const unknown = t`未知场所`
  const section =
    sections.find((s) => key(s) === sectionId) ??
    (filter || data.executionMethod ? sections.find((s) => data.prices(s.rows, ['range']).length) : undefined) ??
    sections[0]
  const orderList = page === 'orders' ? executionList(rows, scoped, costFills) : []
  const leaves = scoped.filter((r) => !r.children.length)
  const quality = venueQuality(scoped)
  const children = childOutcomes(rows, leaves)
  const outcomeRate = (n: number, total: number) => n + ' · ' + pct((n * 100) / total)
  const inspectOutcome = (row: (typeof leaves)[number]) => {
    view.pickOrder(row.order)
    setCompare(false)
    setInspection('benchmark')
    setPage('orders')
  }
  const during = data.prices(section?.rows ?? [], ['venue', 'symbol'])
  const methods = Array.from(new Set((section?.rows ?? []).map(({ fill }) => fill.method ?? 'unknown')))
  const priced = data.prices(section?.rows ?? [])
  const showGaps = page === 'market' && gapsOnly && priced.some(feeGap)
  const prices = showGaps ? priced.filter(feeGap) : priced
  const stats = executionTotals(prices)
  const venues = Array.from(
    new Set([...rows.map((r) => r.venue), ...(section?.rows ?? []).map((p) => venueOf(p.fill.instrument))]),
  )
  const selectedKey = selected && instanceKey(selected)
  // 预览不向其他面板发布选择，显式指定的委托也不能被筛选结果里的另一单替代。
  const current = view.order
    ? scoped.find((r) => r.key === orderKey(view.order!))
    : (scoped.find((r) => r.problem && !done(r.order)) ??
      scoped.find((r) => r.children.length && !done(r.order)) ??
      scoped.find((r) => r.children.length) ??
      scoped[0])
  const emptyOrders =
    (page === 'orders' && scoped.length === 0) ||
    (page === 'market' && !!selected && !rows.length && !selected.fills.length)
  const comparing = page === 'orders' && compare && !emptyOrders
  const comparison = useBenchmarkComparison(
    comparing ? orderList.flatMap(({ sample }) => (sample ? [sample] : [])) : [],
    pricesByWindow,
    current,
  )
  const selectedOrder = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    if (page === 'orders') selectedOrder.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [page, selectedKey, current?.key, compare])
  const problems = {
    conflict: t`数量冲突`,
    rejected: t`被拒绝`,
    expired: t`已过期`,
    cancel: t`等待撤单确认`,
    stalled: t`超过未更新时长`,
  }
  const issues = executionIssues(view.instances ?? [], view.now ?? 0, deadline)
  const counts = executionIssueCounts(issues, view.instances)
  const resetScope = () => {
    setCompare(false)
    setGapsOnly(false)
    setMetric('')
    setSection('')
    setInspection('benchmark')
  }
  const inspect = (
    id: string,
    symbol?: string,
    window?: readonly [number, number],
    venue?: string,
    method?: string,
  ) => {
    resetScope()
    data.inspect(id, symbol, window, venue, method)
    setPage('market')
  }
  const money = (n: string) => dec(n).toFormat(2)
  const sectionPrices = section?.basis !== 'none' && prices.length > 0
  const items = [
    { id: 'volume', label: t`成交额`, value: stats.volume?.toFormat(2) ?? '—', hint: section?.currency ?? '—' },
    { id: 'orders', label: t`成交订单`, value: String(stats.orders) },
    { id: 'average', label: t`平均每单`, value: stats.average?.toFormat(2) ?? '—' },
    {
      id: 'fees',
      label: t`手续费`,
      value: prices.length && stats.feesComplete ? money(stats.fee) : '—',
      hint: stats.missingFees
        ? t`缺 ${stats.missingFees} 笔手续费`
        : stats.otherFees.length
          ? t`异币手续费另列`
          : (section?.currency ?? '—'),
    },
    {
      id: 'slippage',
      label: t`滑点`,
      value: sectionPrices ? money(stats.slippage) : '—',
      hint: sectionPrices ? money(stats.bps) + ' bp' : '—',
    },
    {
      id: 'cost',
      label: t`执行损耗`,
      value: sectionPrices && stats.feesComplete ? money(stats.cost) : '—',
      hint: sectionPrices && stats.feesComplete && stats.costBps ? money(stats.costBps) + ' bp' : '—',
    },
  ] satisfies (ExecutionMetric & { hint?: string })[]
  const calendar = page === 'market' && step !== 'auto' && metric === 'calendar'
  const detail = page === 'market' && prices.length ? items.find((x) => x.id === metric && x.value !== '—') : null
  return (
    <div className="kc-cost kc-analytics" data-view={emptyOrders ? 'empty' : detail ? 'fills' : page}>
      <div className="kc-cost-chips kc-analytics-nav">
        <Segmented
          size="sm"
          label={t`执行分析`}
          value={page}
          options={
            !view.instances?.length
              ? [['assets', t`组合资产`]]
              : [
                  ['market', t`场所分析`],
                  ['orders', t`订单追踪`],
                  ['strategy', t`策略盈亏`],
                  ['assets', t`组合资产`],
                ]
          }
          onValue={(value) => {
            if (value) {
              setGapsOnly(false)
              setMetric('')
              setPage(value)
            }
          }}
        />
        {(page === 'market' || page === 'orders') && (
          <>
            {' '}
            <Select
              label={t`选择实例`}
              value={selected?.id ?? null}
              options={(view.instances ?? []).map((x) => [x.id, x.id])}
              onValue={(id) => {
                resetScope()
                data.inspect(id)
              }}
            />
            {!comparing &&
              !emptyOrders &&
              sections.map((s) => (
                <Button
                  key={key(s)}
                  aria-pressed={s === section}
                  size="sm"
                  onClick={() => {
                    setGapsOnly(false)
                    setSection(key(s))
                    data.select({ venue: undefined, symbol: undefined, range: null, brush: null })
                  }}
                >
                  {s.currency} · {basisLabels[s.basis]}
                </Button>
              ))}
            {page === 'market' && step !== 'auto' && (calendar || (!detail && !!priced.length)) && (
              <Button size="sm" aria-pressed={calendar} onClick={() => setMetric(calendar ? '' : 'calendar')}>
                {step === 'month' ? t`场所月对比` : t`场所日对比`}
              </Button>
            )}
            {filter && (
              <Button size="sm" onClick={() => change(null)}>
                {t`全部场所`} / {filter.symbol ?? venueLabel(filter.venue, unknown)} ×
              </Button>
            )}
            {page === 'market' && methods.length > 1 && !data.executionMethod && (
              <Select
                label={t`按执行方式筛选`}
                value={null}
                placeholder={t`全部执行方式`}
                options={methods.map((method) => [method, executionMethodLabel(method)])}
                onValue={(executionMethod) => data.select({ executionMethod })}
              />
            )}
            {data.executionMethod && (
              <Button size="sm" onClick={() => data.select({ executionMethod: undefined })}>
                {t`执行方式`} / {executionMethodLabel(data.executionMethod)} ×
              </Button>
            )}
            {latency.brush && (
              <Button size="sm" onClick={() => latency.setBrush(null)}>
                {t`耗时`} {Number(latency.brush.from.toFixed(2))} – {Number(latency.brush.to.toFixed(2))} ms ×
              </Button>
            )}
            {period && (
              <Button
                size="sm"
                title={formatDateTime(period[0], zone) + ' – ' + formatDateTime(period[1], zone)}
                onClick={() => setPeriod(null)}
              >
                {sameDay(period[0], period[1], zone)
                  ? formatTime(period[0], false, zone) + ' – ' + formatTime(period[1], false, zone)
                  : formatDateTime(period[0], zone).slice(0, 10) +
                    ' – ' +
                    formatDateTime(period[1] - 1, zone).slice(0, 10)}{' '}
                ×
              </Button>
            )}
            <span className="kc-cost-note" title={reasons.join(' · ')}>
              {!comparing && !emptyOrders && (
                <>
                  {view.costPending ? t`读取执行基准` : t`实例可计价`} {report.usable}/{report.total}{' '}
                </>
              )}
              {selected?.fillsTruncated && t`引擎仅返回部分成交`}
            </span>
          </>
        )}
        <Button
          size="sm"
          className="kc-issues"
          title={deadline == null ? t`超时监测未启用` : t`未更新 ${threshold} 秒`}
          aria-pressed={page === 'issues'}
          disabled={!view.instances?.length}
          onClick={() => {
            setMetric('')
            setPage('issues')
          }}
        >
          {t`异常订单`} · {t`待处理`} {counts.active} {t`单`} / {counts.robots} {t`台`} · {t`已结束`} {counts.history}
        </Button>
        <ExecutionCheckStatus
          ctx={ctx}
          instances={(page === 'market' || page === 'orders') && selected ? [selected] : (view.instances ?? [])}
        />
        {controls}
      </div>
      {(page === 'market' || page === 'strategy') && view.failedPrices ? (
        <Button size="sm" onClick={view.retryPrices}>{t`重试 ${view.failedPrices} 条失败的行情查询`}</Button>
      ) : null}
      {(page === 'issues' || (page === 'orders' && !emptyOrders)) && (
        <div className="kc-cost-chips">
          <strong title={t`运行告警和待处理订单按机器人合并，同一台只计一次`}>
            {t`需核查的机器人`} · {counts.robots}
          </strong>
          <label>
            {t`未更新秒数`}{' '}
            <input
              type="number"
              min="1"
              placeholder="—"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
          </label>
          <span className="kc-cost-note">{deadline == null ? t`超时监测未启用` : t`未更新 ${threshold} 秒`}</span>
          {page === 'issues' && <span className="kc-cost-note">{t`全部实例 · 点订单查回报，点机器人看监控`}</span>}
        </div>
      )}
      {emptyOrders ? (
        <PanelState
          title={rows.length ? t`没有符合筛选条件的订单` : t`该实例暂无订单`}
          actions={
            rows.length ? (
              <Button
                onClick={() => {
                  resetScope()
                  data.select({
                    venue: undefined,
                    symbol: undefined,
                    range: null,
                    brush: null,
                    executionMethod: undefined,
                  })
                }}
              >{t`清空筛选`}</Button>
            ) : selected ? (
              <Button onClick={() => monitor(selected.id)}>{t`查看机器人监控`}</Button>
            ) : null
          }
        >
          {rows.length
            ? t`清空筛选后可查看该实例的全部订单。`
            : selected?.monitorReasons?.join(' · ') || t`收到委托回报后，这里会显示执行进度。`}
        </PanelState>
      ) : page === 'assets' ? (
        <PortfolioAssets view={view} inspect={inspect} />
      ) : page === 'strategy' ? (
        <StrategyContributions
          monitor={monitor}
          view={view}
          slice={costSlice}
          onSlice={setCostSlice}
          select={inspect}
          openCosts={(id, source, range, filter) => {
            inspect(id, filter?.symbol, range, filter?.venue, filter?.method)
            setGapsOnly(!!filter?.gaps)
            setSection(key(source))
            setMetric(filter?.gaps || !source.stats.feesComplete ? 'orders' : source.basis === 'none' ? 'fees' : 'cost')
          }}
        />
      ) : page === 'issues' ? (
        <ExecutionIssues
          checks={(robot) => (
            <ExecutionCheck
              ctx={ctx}
              view={view}
              robot={robot}
              runSelection={runSelection}
              onRun={setRunSelection}
              inspect={(instance, order) => {
                resetScope()
                view.focusIssue?.(instance, order)
                setInspection('check')
                setPage('orders')
              }}
            />
          )}
          instances={view.instances ?? []}
          issues={issues}
          labels={problems}
          monitor={monitor}
          select={({ instance, row }) => {
            if (!row) return
            resetScope()
            view.focusIssue?.(instance, row.order)
            setPage('orders')
          }}
        />
      ) : comparing ? (
        <BenchmarkSummary summary={comparison} />
      ) : (
        <StatStrip
          items={items.map((item) => ({
            ...item,
            onSelect:
              item.id === 'fees' && !showGaps && priced.some(feeGap)
                ? () => {
                    setGapsOnly(true)
                    setMetric('orders')
                    setPage('market')
                  }
                : prices.length && item.value !== '—'
                  ? () => {
                      if (detail?.id === item.id) setGapsOnly(false)
                      setMetric(detail?.id === item.id ? '' : item.id)
                      setPage('market')
                    }
                  : undefined,
          }))}
          label={t`执行分析`}
        />
      )}
      {calendar && !emptyOrders ? (
        <CalendarCosts
          step={step}
          rows={priced}
          select={(selection) => {
            const span = selection.range
            data.select(
              period && span
                ? { ...selection, range: { from: Math.max(span.from, period[0]), to: Math.min(span.to, period[1]) } }
                : selection,
            )
            setGapsOnly(false)
            setMetric('orders')
          }}
        />
      ) : detail ? (
        <ExecutionFills
          view={view}
          rows={prices}
          metric={detail}
          select={data.select}
          gaps={
            showGaps
              ? {
                  all: priced.length,
                  clear: () => {
                    setGapsOnly(false)
                    setMetric('orders')
                  },
                }
              : undefined
          }
          back={() => {
            setMetric('')
            setGapsOnly(false)
          }}
          open={() => {
            setInspection('benchmark')
            setGapsOnly(false)
            setMetric('')
            setPage('orders')
          }}
        />
      ) : (
        page === 'market' &&
        !emptyOrders && (
          <>
            <div className="kc-market-matrix kc-execution-overview">
              <ExecutionVolume
                step={step}
                setStep={setStep}
                data={data}
                section={section}
                during={during}
                venues={venues}
                now={view.now}
              />
              <section>
                <strong className="kc-uptime-heading">
                  <span title={t`只计行情订阅明确报告的在线与中断时间。空白时段不进分母。`}>
                    {t`行情可用率`} · {period ? t`所选时段` : t`观测时段`}
                  </span>
                  <Button size="sm" aria-pressed={records} onClick={() => setRecords(!records)}>{t`观测记录`}</Button>
                </strong>
                <div className={records ? 'kc-venue-observations' : 'kc-venue-bars'}>
                  {quality.map((q) => {
                    // 框选时间改变订单集合，不能跟着换观测对象。
                    const options = Array.from(
                      new Set(
                        rows.filter((r) => r.venue === q.venue && !r.children.length).map((r) => r.order.instrumentId),
                      ),
                    )
                    const subscription = JSON.stringify([selectedKey, q.venue])
                    const chosen = subscriptions[subscription]
                    const symbol =
                      (filter?.venue === q.venue && filter.symbol) || (options.includes(chosen) ? chosen : options[0])
                    const source = liveSourceFor(symbol, ids)
                    return (
                      <MarketUptime
                        orders={rows}
                        onInspect={(row) => {
                          if (selected && view.focusIssue) {
                            view.focusIssue(selected, row.order)
                            setCompare(false)
                            setInspection('benchmark')
                            setPage('orders')
                          } else inspectOutcome(row)
                        }}
                        key={JSON.stringify([symbol, source?.id])}
                        source={source}
                        symbol={symbol}
                        label={venueLabel(q.venue, unknown)}
                        records={records}
                        period={period}
                        color={marketColor(venues.indexOf(q.venue))}
                        active={filter?.venue === q.venue}
                        onVenue={() => change(q.venue === filter?.venue ? null : q.venue)}
                        symbols={options}
                        onSymbol={(next) => {
                          if (filter?.venue === q.venue && filter.symbol) change(q.venue, next)
                          setSubscriptions((prev) => ({ ...prev, [subscription]: next }))
                        }}
                        fills={costFills}
                        onFills={(from, to, section) => {
                          data.select({
                            venue: q.venue,
                            symbol,
                            range: { from, to },
                            brush: null,
                            executionMethod: undefined,
                          })
                          setSection(key(section))
                          setGapsOnly(false)
                          setMetric('orders')
                        }}
                        onRange={(from, to) => {
                          data.select({
                            venue: q.venue,
                            symbol,
                            range: { from, to },
                            brush: null,
                            executionMethod: undefined,
                          })
                          setCompare(false)
                          setInspection('benchmark')
                          setPage('orders')
                        }}
                      />
                    )
                  })}
                  {!quality.length && <span>{t`尚无状态`}</span>}
                </div>
                {!records && (
                  <div className="kc-exec-axis" aria-hidden="true">
                    <span>0%</span>
                    <span>25%</span>
                    <span>50%</span>
                    <span>75%</span>
                    <span>100%</span>
                  </div>
                )}
              </section>
              <section>
                <strong title={t`只计末级单。部分成交后撤单，成交和撤单各计一次。`}>{t`子单与独立单结果`}</strong>
                <VenueResults
                  orders={filter?.symbol ? scoped : data.orders(['venue'])}
                  prices={filter?.symbol ? prices : showGaps ? during.filter(feeGap) : during}
                  section={
                    section && { currency: section.currency, basis: section.basis, label: basisLabels[section.basis] }
                  }
                  venue={filter?.venue}
                  onSelect={change}
                />
                {(children.venues.length > 0 || children.unknown.length > 0) && (
                  <details>
                    <summary>{t`仅看已关联子单`}</summary>
                    {children.venues.length > 0 && (
                      <div className="kc-exec-scroll">
                        <table aria-label={t`子单结果分布`}>
                          <thead>
                            <tr>
                              <th>{t`场所`}</th>
                              <th>{t`全成`}</th>
                              <th>{t`撤单`}</th>
                              <th>{t`其中部分成交后撤单`}</th>
                              <th>{t`过期`}</th>
                              <th>{t`拒单`}</th>
                              <th>{t`在途`}</th>
                              <th>{t`其他终态`}</th>
                              <th>{t`子单`}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {children.venues.map(
                              ({
                                venue,
                                orders,
                                filled,
                                canceled,
                                partialCanceled,
                                expired,
                                rejected,
                                open,
                                other,
                              }) => (
                                <tr key={venue}>
                                  <td>{venueLabel(venue, unknown)}</td>
                                  <td>{outcomeRate(filled, orders.length)}</td>
                                  <td>{outcomeRate(canceled, orders.length)}</td>
                                  <td>{partialCanceled}</td>
                                  <td>{outcomeRate(expired, orders.length)}</td>
                                  <td>{outcomeRate(rejected, orders.length)}</td>
                                  <td>{outcomeRate(open, orders.length)}</td>
                                  <td>{outcomeRate(other, orders.length)}</td>
                                  <td>
                                    <details>
                                      <summary>{orders.length}</summary>
                                      {orders.map((row) => (
                                        <Button size="sm" key={row.key} onClick={() => inspectOutcome(row)}>
                                          {row.order.clientOrderId} · {orderStatus(row.order.orderStatus)}
                                        </Button>
                                      ))}
                                    </details>
                                  </td>
                                </tr>
                              ),
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {children.unknown.length > 0 && (
                      <div className="kc-cost-note">
                        {t`母子关系待核实，未计入子单分布`} · {children.unknown.length}
                        {children.unknown.map((row, index) => (
                          <Button
                            size="sm"
                            key={JSON.stringify([row.key, index])}
                            disabled={row.conflict === 'duplicate'}
                            onClick={() => inspectOutcome(row)}
                          >
                            {row.order.clientOrderId} · {row.order.parentLedgerId ?? row.order.parentClientId}
                          </Button>
                        ))}
                      </div>
                    )}
                  </details>
                )}
              </section>
              <ExecutionLatency
                latency={latency}
                rows={latency.brush ? data.orders(['brush']).filter((r) => !r.children.length) : leaves}
                fills={costFills}
                onSelect={change}
                venues={venues}
                onOrder={(row) => {
                  view.pickOrder(row.order)
                  setInspection('benchmark')
                  setPage('orders')
                }}
              />
            </div>
            <details className="kc-cost-note">
              <summary>{t`统计口径`}</summary>
              {reasons.length > 0 && <p>{reasons.join(' · ')}</p>}
              {stats.otherFees.length > 0 && (
                <p>
                  {t`异币手续费单列`} · {feeItemsText(stats.otherFees)}
                </p>
              )}
              <p>{t`拖选时段看委托和成交，按 Esc 清除。`}</p>
              <p>{t`按记录中所列品种的行情订阅计算在线时间占比。仅统计本窗口及主动保留在本机的实际观测时段，缺记录的时段不计，不代表交易所整体可用率。`}</p>
              <p>{t`订单率按筛选范围内末级单统计。部分成交后撤单同时计入有成交和撤单。`}</p>
              <p>{t`最小值、四分位与最大值，右列为中位数`}</p>
              {section?.basis === 'before_fill' && <p>{t`按成交前最近价，不含等待成本`}</p>}
              {section?.basis === 'none' && <p>{t`只有费用，无法算滑点`}</p>}
            </details>
          </>
        )
      )}
      {page === 'orders' && !emptyOrders && (
        <div className="kc-market-matrix kc-order-matrix">
          <section>
            <div className="kc-cost-chips">
              <Segmented
                size="sm"
                label={t`订单分析`}
                value={compare ? 'compare' : 'progress'}
                options={[
                  ['progress', t`父子单进度`],
                  ['compare', t`策略基准`],
                ]}
                onValue={(id) => {
                  if (id) setCompare(id === 'compare')
                }}
              />
              <strong>{selected?.id}</strong>
            </div>
            {compare ? (
              <StrategyBenchmarks
                summary={comparison}
                select={(row) => {
                  view.pickOrder(row.order)
                  setInspection('benchmark')
                }}
              />
            ) : (
              <div className="kc-exec-scroll kc-order-list">
                <table aria-label={t`父子单进度`}>
                  <thead>
                    <tr>
                      <th>{t`订单 / 品种`}</th>
                      <th>{t`已成 / 目标`}</th>
                      <th>{t`余量`}</th>
                      <th>{t`进度`}</th>
                      <th>{t`成交均价`}</th>
                      <th>{t`滑点`} · bp</th>
                      <th>{t`回报`}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderList.map(({ row: r, depth, cost }, i) => (
                      <tr
                        key={r.problem === 'conflict' ? JSON.stringify([r.key, i]) : r.key}
                        ref={r === current ? selectedOrder : null}
                        data-selected={r === current}
                        data-child={depth > 0 || undefined}
                      >
                        <td>
                          <Button size="sm" onClick={() => view.pickOrder(r.order)}>
                            {r.children.length ? t`母单` : ''} {r.order.clientOrderId}
                          </Button>
                          <div className="kc-cost-note">
                            {r.order.instrumentId}
                            {r.order.executionMethod &&
                              r.order.executionMethod !== 'split' &&
                              ' · ' + executionMethodLabel(r.order.executionMethod)}
                          </div>
                        </td>
                        <td title={(r.filled ?? '—') + ' / ' + r.order.quantity}>
                          {sizeText(r.filled)} / {sizeText(r.order.quantity)}
                        </td>
                        <td title={r.remaining ?? undefined}>{sizeText(r.remaining)}</td>
                        <td className="kc-order-bar">
                          {r.percent === null ? (
                            '—'
                          ) : (
                            <GaugeBar label={t`进度`} value={pct(r.percent)} share={r.percent / 100} />
                          )}
                        </td>
                        <td>
                          {cost?.average ??
                            (r.problem !== 'conflict' && !r.children.length ? r.order.avgPx : null) ??
                            '—'}
                        </td>
                        <td>
                          {cost ? (
                            <>
                              {dec(cost.stats.bps).toFormat(2)}
                              <div className="kc-cost-note">{basisLabels[cost.basis]}</div>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td title={r.order.rejectReason ?? r.order.lastEvent}>
                          {r.order.executionPlan ? (
                            <PlanState
                              parent={r}
                              rows={rows}
                              view={view}
                              fallback={r.problem ? problems[r.problem] : orderStatus(r.order.orderStatus)}
                            />
                          ) : r.problem ? (
                            problems[r.problem]
                          ) : (
                            orderStatus(r.order.orderStatus)
                          )}
                          {r.problem === 'rejected' && r.order.rejectReason && (
                            <div className="kc-cost-note">{r.order.rejectReason}</div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="kc-order-inspection">
            <Segmented
              size="sm"
              label={t`订单详情`}
              value={inspection}
              options={[
                ['benchmark', t`订单执行偏差`],
                ['journey', t`执行路径`],
                ['check', t`成交核对`],
                ['forecast', t`预测偏差`],
              ]}
              onValue={(id) => {
                if (id) setInspection(id)
              }}
            />
            {current && selected && inspection === 'forecast' ? (
              <ExecutionForecast instance={selected} rows={rows} current={current} />
            ) : current && inspection === 'check' ? (
              <ExecutionCheck
                ctx={ctx}
                view={view}
                current={current}
                orders={rows}
                runSelection={runSelection}
                onRun={setRunSelection}
              />
            ) : current && inspection === 'journey' ? (
              <OrderJourney key={selectedKey} rows={rows} current={current} sections={sections} view={view} />
            ) : current ? (
              <IntervalDetail
                key={JSON.stringify([selectedKey, current.key])}
                rows={rows}
                row={current}
                view={view}
                source={liveSourceFor(current.order.instrumentId, ids)}
                monitor={monitor}
                lookup={pricesByWindow.lookup}
                comparison={comparing ? comparison.selected : undefined}
                markoutMs={comparing && pricesByWindow.curve ? pricesByWindow.horizon : undefined}
              />
            ) : (
              <p className="kc-cost-note">{t`选择订单，查看区间基准、逐笔与回报。`}</p>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
