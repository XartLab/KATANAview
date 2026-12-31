// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useRef, useState, useEffect, type ReactNode } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { dec } from '@katanaview/ledger'
import { Sunburst, useDistributionBrush, createLinkHub, LinkGroupProvider } from '@katana-ui/react/blocks'
import { GaugeBar } from '@katana-ui/react/quotes'
import { DistributionBars } from '@katana-ui/react/quant'
import { openSourceIds } from '../../../connections/connect/connection'
import { useDirectory } from '../../../connections/sources/data-sources'
import { liveSourceFor } from '../../../connections/sources/sources'
import type { DataSource } from '../../../connections/sources/source-types'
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
import { done, executionIssueCounts, executionIssues, executionRows, venueOf, venueQuality } from './execution-monitor'
import { useDisplayZone } from '../../../time/use-display-zone'
import { zoneOffsetLabel } from '../../../time/zone'
import { formatDateTime, formatTime } from '../../../time/format'
import { venueLabel, volumeBins, marketColor, marketBreakdown, volumeMetric } from './market-breakdown'
import { orderStatus } from './activity'
import { orderKey, instanceKey } from './selection'
import type { StrategyView } from './types'
import { StrategyContributions, type CostSlice } from './StrategyContributions'
import { ExecutionIssues } from './ExecutionIssues'
import { PanelState } from '../../kit/PanelState'
import { ExecutionCheck, ExecutionCheckStatus } from './ExecutionCheck'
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

const pct = (n: number) => n.toFixed(1) + '%'
const compact = Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 })
// 行情通道只从本视图得到明确状态的时刻开始计时；不把历史未知、订阅前时间算成在线。
function MarketUptime({ source, symbol, label }: { source: DataSource | null; symbol: string; label: string }) {
  const { t } = useLingui()
  const [ratio, setRatio] = useState<number | null>(null)
  useEffect(() => {
    if (!source) return
    let live: boolean | undefined,
      at = 0,
      online = 0,
      total = 0
    const update = (next: boolean | undefined) => {
      const now = performance.now()
      if (live !== undefined) {
        total += now - at
        if (live) online += now - at
      }
      at = now
      live = next
      if (total > 0) setRatio(online / total)
    }
    let stop: () => void
    try {
      stop = source.subscribeQuotes(
        [symbol],
        (quotes) => {
          if (live === undefined && quotes.has(symbol)) update(true)
        },
        update,
      )
    } catch {
      return
    }
    const timer = setInterval(() => update(live), 1000)
    return () => {
      stop()
      clearInterval(timer)
    }
  }, [source, symbol])
  return (
    <GaugeBar
      label={label}
      share={ratio}
      value={ratio === null ? t`尚无状态` : pct(ratio * 100)}
      unavailable={ratio === null}
    />
  )
}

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
  const during = data.prices(section?.rows ?? [], ['venue', 'symbol'])
  const leaves = scoped.filter((r) => !r.children.length)
  const quality = venueQuality(scoped)
  const priced = data.prices(section?.rows ?? [])
  const showGaps = page === 'market' && gapsOnly && priced.some(feeGap)
  const prices = showGaps ? priced.filter(feeGap) : priced
  const stats = executionTotals(prices)
  const volume = volumeMetric(section?.rows ?? [])
  const venues = Array.from(
    new Set([...rows.map((r) => r.venue), ...(section?.rows ?? []).map((p) => venueOf(p.fill.instrument))]),
  )
  const chart = marketBreakdown(during, unknown, venues, volume)
  const bars = volumeBins(data.prices(section?.rows ?? [], ['range']), venues, unknown, zone, volume)
  const first = period ? bars.findIndex((b) => b.end > period[0] && b.start < period[1]) : -1
  const last = period ? bars.findLastIndex((b) => b.start < period[1]) : -1
  const selectPeriod = (range: readonly [number, number] | null) => {
    setPeriod(range ? [bars[range[0]].start, bars[range[1] - 1].end] : null)
  }
  const brush = useDistributionBrush(bars, first < 0 ? null : [first, last + 1], selectPeriod)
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
            {filter && (
              <Button size="sm" onClick={() => change(null)}>
                {t`全部场所`} / {filter.symbol ?? venueLabel(filter.venue, unknown)} ×
              </Button>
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
                onClick={() => selectPeriod(null)}
              >
                {formatTime(period[0], false, zone)} – {formatTime(period[1], false, zone)} ×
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
      {detail ? (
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
              <section>
                <strong>
                  {volume.countOnly ? t`分场所成交笔数` : t`分场所成交额`}
                  {!volume.countOnly && section?.currency && ` · ${section.currency}`} ·{' '}
                  {zoneOffsetLabel(zone, bars[0]?.start ?? view.now)}
                </strong>
                <div className="kc-market-volume">
                  <Sunburst
                    variant="compact"
                    labels="auto"
                    nodes={chart}
                    label={t`场所 / 品种`}
                    empty={volume.countOnly ? t`没有成交` : t`缺成交额`}
                    format={(v) => compact.format(v)}
                    selected={
                      filter ? JSON.stringify(filter.symbol ? [filter.venue, filter.symbol] : [filter.venue]) : null
                    }
                    onSelect={(id) => {
                      if (id === null) return change(null)
                      for (const node of chart) {
                        const child = node.children.find((c) => c.id === id)
                        if (child || id === node.id) return change(JSON.parse(node.id)[0], child?.label)
                      }
                    }}
                  />
                  <div className="kc-volume-bars">
                    <DistributionBars
                      bins={{ items: bars, brush, countPosition: 'axis' }}
                      label={volume.countOnly ? t`分时成交笔数` : t`分时成交额`}
                      height="fill"
                      formatCount={(n) => compact.format(n)}
                      empty={t`未记录成交时间`}
                    />
                  </div>
                </div>
              </section>
              <section>
                <strong title={t`本次查看期间的行情连接在线时长占比，缺状态不计。`}>{t`行情可用率`}</strong>
                <div className="kc-venue-bars">
                  {quality.map((q) => {
                    const symbol = leaves.find((r) => r.venue === q.venue)!.order.instrumentId
                    const source = liveSourceFor(symbol, ids)
                    return (
                      <button
                        type="button"
                        key={q.venue}
                        aria-pressed={filter?.venue === q.venue}
                        style={{ color: marketColor(venues.indexOf(q.venue)) }}
                        onClick={() => change(q.venue === filter?.venue ? null : q.venue)}
                      >
                        <MarketUptime
                          key={JSON.stringify([symbol, source?.id])}
                          source={source}
                          symbol={symbol}
                          label={venueLabel(q.venue, unknown)}
                        />
                      </button>
                    )
                  })}
                  {!quality.length && <span>{t`尚无状态`}</span>}
                </div>
                <div className="kc-exec-axis" aria-hidden="true">
                  <span>0%</span>
                  <span>25%</span>
                  <span>50%</span>
                  <span>75%</span>
                  <span>100%</span>
                </div>
              </section>
              <section>
                <strong title={t`只计末级单。部分成交后撤单，成交和撤单各计一次。`}>{t`子单与独立单结果`}</strong>
                <VenueResults
                  quality={quality}
                  prices={prices}
                  measured={section?.basis !== 'none'}
                  venue={filter?.venue}
                  onSelect={change}
                />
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
              <p>{t`本次查看期间的行情连接在线时长占比，缺状态不计。`}</p>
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
                          {r.problem ? problems[r.problem] : orderStatus(r.order.orderStatus)}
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
              ]}
              onValue={(id) => {
                if (id) setInspection(id)
              }}
            />
            {current && inspection === 'check' ? (
              <ExecutionCheck ctx={ctx} view={view} current={current} orders={rows} />
            ) : current && inspection === 'journey' ? (
              <OrderJourney rows={rows} current={current} view={view} />
            ) : current ? (
              <IntervalDetail
                key={JSON.stringify([selectedKey, current.key])}
                rows={rows}
                row={current}
                view={view}
                source={liveSourceFor(current.order.instrumentId, ids)}
                lookup={pricesByWindow.lookup}
                comparison={comparing ? comparison.selected : undefined}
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
