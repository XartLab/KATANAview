// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useRef, useState, useEffect, type ReactNode } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { dec } from '@katanaview/ledger'
import { Sunburst, useDistributionBrush } from '@katana-ui/react/blocks'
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
import { useCostExclusions } from './use-cost-exclusions'
import { feeItemsText } from '../../ledger-tables/ledger-view'
import { costReport, statsOf } from './execution-cost'
import { executionIssues, executionRows, venueOf, venueQuality } from './execution-monitor'
import { useDisplayZone } from '../../../time/use-display-zone'
import { zoneOffsetLabel } from '../../../time/zone'
import { formatDateTime, formatTime } from '../../../time/format'
import { ordersInWindow, venueLabel, volumeBins, marketColor, marketBreakdown, turnover } from './market-breakdown'
import { orderKey } from './selection'
import type { StrategyView } from './types'
import { StrategyContributions } from './StrategyContributions'
import { ExecutionIssues } from './ExecutionIssues'
import { ExecutionLatency } from './ExecutionLatency'
import { ExecutionFills } from './ExecutionFills'
import { PortfolioAssets } from './PortfolioAssets'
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
export function ExecutionAnalytics({
  view,
  pickInstance,
  controls,
  initialPage,
  monitor,
}: {
  monitor: (id: string) => void
  initialPage: string
  view: StrategyView
  pickInstance: (id: string, symbol?: string) => void
  controls: ReactNode
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const zone = useDisplayZone()
  const connections = useSelector(host.store, (s) => s.prefs.connections)
  const ids = openSourceIds(connections)
  useDirectory(ids)
  const [filter, setFilter] = useState<{ venue: string; symbol?: string } | null>(null)
  const [requestedPage, setPage] = useState(initialPage)
  const page = view.instances?.length ? requestedPage : 'assets'
  const [period, setPeriod] = useState<readonly [number, number] | null>(null)
  const [metric, setMetric] = useState('')
  const [sectionId, setSection] = useState('')
  const [threshold, setThreshold] = useState('')
  const deadline = threshold && Number(threshold) > 0 ? Number(threshold) * 1000 : null
  const { selected, costFills } = view
  const rows = executionRows(selected?.orders ?? [], view.now ?? 0, deadline)
  const report = useMemo(() => costReport(costFills), [costFills])
  const reasons = useCostExclusions(report.skipped)
  const sections = [...report.sections, ...report.feeSections]
  const key = (s: (typeof sections)[number]) => s.currency + ' / ' + s.basis
  const unknown = t`未知场所`
  const visible = (instrument: string) =>
    !filter || (venueOf(instrument) === filter.venue && (!filter.symbol || filter.symbol === instrument))
  const section =
    sections.find((s) => key(s) === sectionId) ??
    sections.find((s) => s.rows.some((p) => visible(p.fill.instrument))) ??
    sections[0]
  const scoped = (period ? ordersInWindow(rows, costFills, period) : rows).filter((r) => visible(r.order.instrumentId))
  const during = (section?.rows ?? []).filter(
    (r) => !period || (r.fill.time !== null && r.fill.time >= period[0] && r.fill.time < period[1]),
  )
  const leaves = scoped.filter((r) => !r.children.length)
  const quality = venueQuality(scoped)
  const prices = during.filter((r) => visible(r.fill.instrument))
  const stats = statsOf(prices)
  const amount =
    prices.length && prices.every((r) => r.fill.spec && r.fill.spec.kind !== 'inverse') ? turnover(prices) : null
  const venues = Array.from(
    new Set([...rows.map((r) => r.venue), ...(section?.rows ?? []).map((p) => venueOf(p.fill.instrument))]),
  )
  const chart = marketBreakdown(during, unknown, venues)
  const bars = volumeBins(
    (section?.rows ?? []).filter((r) => visible(r.fill.instrument)),
    venues,
    unknown,
    zone,
  )
  const first = period ? bars.findIndex((b) => b.end > period[0] && b.start < period[1]) : -1
  const last = period ? bars.findLastIndex((b) => b.start < period[1]) : -1
  const selectPeriod = (range: readonly [number, number] | null) => {
    setPeriod(range ? [bars[range[0]].start, bars[range[1] - 1].end] : null)
    view.pickOrder(null)
  }
  const brush = useDistributionBrush(bars, first < 0 ? null : [first, last + 1], selectPeriod)
  const current = view.order ? scoped.find((r) => r.key === orderKey(view.order!)) : undefined
  const selectedOrder = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    if (page === 'orders') selectedOrder.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [page, selected?.id, current?.key])
  const problems = {
    conflict: t`数量冲突`,
    rejected: t`被拒绝`,
    expired: t`已过期`,
    cancel: t`等待撤单确认`,
    stalled: t`超过未更新时长`,
  }
  const issues = executionIssues(view.instances ?? [], view.now ?? 0, deadline)
  const resetScope = () => {
    setMetric('')
    setSection('')
    setFilter(null)
    setPeriod(null)
  }
  const inspect = (id: string, symbol?: string) => {
    resetScope()
    pickInstance(id, symbol)
    if (symbol) setFilter({ venue: venueOf(symbol), symbol })
    setPage('market')
  }
  const change = (venue: string | null, symbol?: string) => {
    setFilter(venue === null ? null : { venue, symbol })
    view.pickOrder(null)
  }
  const money = (n: string) => dec(n).toFormat(2)
  const sectionPrices = section?.basis !== 'none' && prices.length > 0
  const items = [
    { id: 'volume', label: t`成交额`, value: amount?.toFormat(2) ?? '—', hint: section?.currency ?? '—' },
    { id: 'orders', label: t`成交订单`, value: String(stats.orders) },
    { id: 'average', label: t`平均每单`, value: amount && stats.orders ? amount.div(stats.orders).toFormat(2) : '—' },
    { id: 'fees', label: t`手续费`, value: prices.length ? money(stats.fee) : '—', hint: section?.currency ?? '—' },
    {
      id: 'slippage',
      label: t`滑点`,
      value: sectionPrices ? money(stats.slippage) : '—',
      hint: sectionPrices ? money(stats.bps) + ' bp' : '—',
    },
    {
      id: 'cost',
      label: t`执行损耗`,
      value: sectionPrices ? money(stats.cost) : '—',
      hint: sectionPrices && stats.costBps ? money(stats.costBps) + ' bp' : '—',
    },
  ]
  const detail = page === 'market' && prices.length ? items.find((x) => x.id === metric) : null
  return (
    <div className="kc-cost kc-analytics" data-view={detail ? 'fills' : page}>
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
                pickInstance(id)
              }}
            />
            {sections.map((s) => (
              <Button
                key={key(s)}
                aria-pressed={s === section}
                size="sm"
                onClick={() => {
                  setPeriod(null)
                  setSection(key(s))
                  change(null)
                }}
              >
                {s.currency} ·{' '}
                {
                  {
                    mid: t`到达中价`,
                    before_fill: t`成交前价`,
                    last: t`最新价`,
                    mark: t`标记价`,
                    none: t`手续费`,
                    vwap: 'VWAP',
                    twap: 'TWAP',
                  }[s.basis]
                }
              </Button>
            ))}
            {filter && (
              <Button size="sm" onClick={() => change(null)}>
                {t`全部场所`} / {filter.symbol ?? venueLabel(filter.venue, unknown)} ×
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
              {view.costPending ? t`读取成交前价` : t`实例可计价`} {report.usable}/{report.total}{' '}
              {selected?.fillsTruncated && t`引擎仅返回部分成交`}
            </span>
          </>
        )}
        <Button
          size="sm"
          className="kc-issues"
          aria-pressed={page === 'issues'}
          disabled={!view.instances?.length}
          onClick={() => {
            setMetric('')
            setPage('issues')
          }}
        >
          {t`异常订单`} · {issues.length}
        </Button>
        {controls}
      </div>
      {(page === 'issues' || page === 'orders') && (
        <div className="kc-cost-chips">
          <strong>
            {t`需核查的机器人`} · {new Set(issues.map((x) => x.instance.id)).size}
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
          {page === 'issues' && <span className="kc-cost-note">{t`全部实例 · 点订单查回报，点机器人看监控`}</span>}
        </div>
      )}
      {page === 'assets' ? (
        <PortfolioAssets view={view} inspect={inspect} />
      ) : page === 'strategy' ? (
        <StrategyContributions instances={view.instances ?? []} select={inspect} />
      ) : page === 'issues' ? (
        <ExecutionIssues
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
      ) : (
        <StatStrip
          items={items.map((item) => ({
            ...item,
            onSelect: prices.length
              ? () => {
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
          metric={detail.label}
          back={() => setMetric('')}
          open={() => {
            setMetric('')
            setPage('orders')
          }}
        />
      ) : (
        page === 'market' && (
          <>
            <div className="kc-market-matrix kc-execution-overview">
              <section>
                <strong>
                  {t`分场所成交额`} · {section?.currency} · {zoneOffsetLabel(zone, bars[0]?.start ?? view.now)}
                </strong>
                <div className="kc-market-volume">
                  <Sunburst
                    compact
                    nodes={chart}
                    label={t`场所 / 品种`}
                    empty={t`缺成交额`}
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
                      bins={bars}
                      label={t`分时成交额`}
                      height="fill"
                      countPosition="axis"
                      brush={brush}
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
                <strong
                  title={t`订单率按筛选范围内末级单统计。部分成交后撤单同时计入有成交和撤单。`}
                >{t`子单与独立单结果`}</strong>
                <div className="kc-exec-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>{t`场所`}</th>
                        <th>{t`单数`}</th>
                        <th>{t`成交额`}</th>
                        <th>{t`滑点`}</th>
                        <th>{t`有成交`}</th>
                        <th>{t`全成`}</th>
                        <th>{t`撤单率`}</th>
                        <th>{t`拒单率`}</th>
                        <th>P95</th>
                        <th>{t`结果`}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {quality.map((q) => {
                        const deal = prices.filter((r) => venueOf(r.fill.instrument) === q.venue)
                        return (
                          <tr key={q.venue} data-selected={filter?.venue === q.venue}>
                            <td>
                              <Button size="sm" onClick={() => change(q.venue === filter?.venue ? null : q.venue)}>
                                {venueLabel(q.venue, unknown)}
                              </Button>
                            </td>
                            <td>{q.orders}</td>
                            <td>
                              {deal.length && deal.every((r) => r.fill.spec && r.fill.spec.kind !== 'inverse')
                                ? turnover(deal).toFormat(2)
                                : '—'}
                            </td>
                            <td>{deal.length && section?.basis !== 'none' ? money(statsOf(deal).bps) + ' bp' : '—'}</td>
                            <td>{pct(q.fillRate)}</td>
                            <td>{pct(q.fullRate)}</td>
                            <td>{pct(q.cancelRate)}</td>
                            <td>{pct(q.rejectRate)}</td>
                            <td>{q.p95 === null ? '—' : q.p95 + ' ms'}</td>
                            <td className="kc-outcome">
                              <GaugeBar
                                label={t`结果`}
                                value={q.orders}
                                segments={[
                                  { tone: 'up', value: q.filled },
                                  { tone: 'muted', value: q.canceled },
                                  { tone: 'down', value: q.rejected },
                                  { tone: 'accent', value: q.open },
                                ]}
                              />
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
              <ExecutionLatency rows={leaves} fills={costFills} onSelect={change} />
            </div>
            <details className="kc-cost-note">
              <summary>{t`统计口径`}</summary>
              {reasons.length > 0 && <p>{reasons.join(' · ')}</p>}
              {stats.otherFees.length > 0 && (
                <p>
                  {t`异币手续费单列`} · {feeItemsText(stats.otherFees)}
                </p>
              )}
              <p>{t`拖选分时柱可筛选成交与该时段内提交的订单，保留关联母单。按 Esc 清除范围。`}</p>
              <p>{t`本次查看期间的行情连接在线时长占比，缺状态不计。`}</p>
              <p>{t`订单率按筛选范围内末级单统计。部分成交后撤单同时计入有成交和撤单。`}</p>
              <p>{t`最小值、四分位与最大值，右列为中位数`}</p>
              {section?.basis === 'before_fill' && <p>{t`按成交前最近价，不含等待成本`}</p>}
              {section?.basis === 'none' && <p>{t`只有费用，无法算滑点`}</p>}
            </details>
          </>
        )
      )}
      {page === 'orders' && (
        <div className="kc-market-matrix">
          <section>
            <strong>
              {t`父子单进度`} · {selected?.id}
            </strong>
            <div className="kc-exec-scroll kc-order-list">
              <table aria-label={t`父子单进度`}>
                <thead>
                  <tr>
                    <th>{t`订单`}</th>
                    <th>{t`品种`}</th>
                    <th>{t`已成 / 目标`}</th>
                    <th>{t`余量`}</th>
                    <th>{t`进度`}</th>
                    <th>{t`回报`}</th>
                  </tr>
                </thead>
                <tbody>
                  {scoped.map((r) => (
                    <tr key={r.key} ref={r === current ? selectedOrder : null} data-selected={r === current}>
                      <td>
                        <Button size="sm" onClick={() => view.pickOrder(r.order)}>
                          {r.children.length ? t`母单` : ''} {r.order.clientOrderId}
                        </Button>
                      </td>
                      <td>{r.order.instrumentId}</td>
                      <td>
                        {r.filled ?? '—'} / {r.order.quantity}
                      </td>
                      <td>{r.remaining ?? '—'}</td>
                      <td className="kc-order-bar">
                        {r.percent === null ? (
                          '—'
                        ) : (
                          <GaugeBar label={t`进度`} value={pct(r.percent)} share={r.percent / 100} />
                        )}
                      </td>
                      <td>{r.problem ? problems[r.problem] : r.order.orderStatus}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section>
            <strong>{t`订单执行偏差`}</strong>
            {current ? (
              <IntervalDetail
                key={current.key}
                rows={rows}
                row={current}
                view={view}
                source={liveSourceFor(current.order.instrumentId, ids)}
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
