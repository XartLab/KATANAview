// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { GaugeBar } from '@katana-ui/react/quotes'
import { lineMoney } from '../watch-model'
import { Select } from '../../../ui/Select'
import { Segmented } from '../../../ui/Segmented'
import { useLingui } from '@lingui/react/macro'
import { AttributionBars } from '@katana-ui/react/blocks'
import { dec, parseDec, ZERO } from '@katanaview/ledger'
import { useDirectoryView } from '../../../connections/sources/data-sources'
import { formatDate, formatDateTime, formatTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { pnlTone, sideName } from '../run-center-model'
import { reconcilePositionPnl, strategyPositionRows } from './strategy-positions'
import { byKey, venueLabel } from './market-breakdown'
import { executionMethodLabel, feeItemsText } from '../../ledger-tables/ledger-view'
import { dailyBreakdown, dailyCosts, feeGap, statsOf, type DailyDimension, type CostSection } from './execution-cost'
import { useCostBasisLabels } from './use-cost-exclusions'
import type { StrategyInstance, StrategyView } from './types'

import './strategy-positions.css'

type ContributionProps = {
  instances: StrategyInstance[]
  select: (id: string, symbol?: string) => void
}

export type CostSlice = { dimension: DailyDimension | 'strategy'; group?: string; day?: number }

type ComparisonProps = {
  slice: CostSlice
  onSlice: (next: CostSlice) => void
  view: StrategyView
  openCosts: (
    id: string,
    section: CostSection,
    period: readonly [number, number],
    filter?: { symbol?: string; venue?: string; method?: string; gaps?: boolean },
  ) => void
}

// 只汇总引擎明确给出的日盈亏。同账号也保留实例编号，未知币种的行不并入合计。
export function StrategyContributions({
  view,
  openCosts,
  slice,
  onSlice,
  select,
  monitor,
}: ComparisonProps & Pick<ContributionProps, 'select'> & { monitor: (id: string) => void }) {
  const [risk, setRisk] = useState(false)
  const instances = view.instances ?? []
  const { t } = useLingui()
  const grouped = byKey(instances, (x) => (x.daily?.currency && parseDec(x.daily.value) ? x.daily.currency : ''))
  const formatter = Intl.NumberFormat(undefined, { maximumFractionDigits: 8, signDisplay: 'exceptZero' })
  return (
    <div className="kc-exec-contributions">
      <div className="kc-cost-chips">
        <Segmented
          size="sm"
          label={t`策略比较`}
          options={[
            ['pnl', t`盈亏贡献`],
            ['risk', t`限额与回撤`],
          ]}
          value={risk ? 'risk' : 'pnl'}
          onValue={(v) => {
            if (v) setRisk(v === 'risk')
          }}
        />
        {risk && <span className="kc-cost-note">{t`盈亏按 UTC 日统计，回撤从盈亏高点算。`}</span>}
      </div>
      {risk ? (
        <StrategyLimits instances={instances} monitor={monitor} />
      ) : (
        <div className="kc-daily-groups">
          {grouped.map(([currency, rows]) => {
            if (!currency)
              return (
                <div key="missing" className="kc-cost-chips">
                  <span>{t`未计入合计`}</span>
                  {rows.map((x) => (
                    <Button key={x.id} size="sm" onClick={() => select(x.id)}>
                      {x.id} · {x.daily?.value ?? '—'} {x.daily?.currency ?? t`币种未知`}
                    </Button>
                  ))}
                </div>
              )
            const items = rows.map((x) => ({
              key: x.id,
              label: x.id,
              value: Number(x.daily!.value),
              detail: [
                { label: t`账户`, value: x.account },
                { label: t`状态`, value: x.state },
              ],
            }))
            const sum = (sign: number) =>
              rows.reduce((v, x) => {
                const n = dec(x.daily!.value!)
                return !sign || n.times(sign).gt(0) ? v.plus(n) : v
              }, ZERO)
            return (
              <AttributionBars
                key={currency}
                title={t`今日盈亏` + ' · ' + currency}
                items={items}
                maxItems={items.length}
                label={t`策略盈亏归因`}
                formatValue={(n) => formatter.format(n)}
                formatShare={(n) => (n * 100).toFixed(1) + '%'}
                labels={{ other: (n) => t`其他` + ' ×' + n, share: t`占总绝对值` }}
                heads={{ index: '#', item: t`策略实例`, value: t`今日盈亏`, share: t`占比`, shareTitle: t`占总绝对值` }}
                footer={{ count: String(items.length), source: t`引擎日报 · UTC` }}
                actionLabels={{ group: t`视图`, table: t`表格`, exportCsv: t`导出`, fullscreen: t`全屏` }}
                readouts={[t`合计`, t`盈利`, t`亏损`].map((label, i) => {
                  const n = sum([0, 1, -1][i]!)
                  return { key: label, label, text: n.toFormat(2), value: n.toNumber() }
                })}
                onSelect={(id) => select(id)}
              />
            )
          })}
        </div>
      )}
      <StrategyCosts view={view} openCosts={openCosts} slice={slice} onSlice={onSlice} />
      <StrategyPositions instances={instances} select={select} positionAccount={view.positionAccount} />
    </div>
  )
}

function StrategyLimits({ instances, monitor }: { instances: StrategyInstance[]; monitor: (id: string) => void }) {
  const { t } = useLingui()
  return (
    <section className="kc-asset-group kc-strategy-positions">
      <div className="kc-exec-scroll">
        <table aria-label={t`策略限额与回撤`}>
          <thead>
            <tr>
              <th>{t`策略实例`}</th>
              <th>{t`账户`}</th>
              <th>{t`状态`}</th>
              <th>{t`今日盈亏`}</th>
              <th>{t`成交笔数`}</th>
              <th>{t`仓位上限`}</th>
              <th>{t`当前回撤 / 上限`}</th>
              <th>{t`已用`}</th>
              <th>{t`距回撤线`}</th>
            </tr>
          </thead>
          <tbody>
            {instances.map((x) => {
              const line = x.drawdownLine
              const gap = x.drawdownGap
              const pct = gap?.usedPct ?? null
              const cap = x.limits?.maxPositionNotional
              const currency = x.daily?.currency ?? t`币种未知`
              return (
                <tr key={x.id}>
                  <td>
                    <Button size="sm" aria-label={t`查看 ${x.id} 的监控`} onClick={() => monitor(x.id)}>
                      {x.id}
                    </Button>
                  </td>
                  <td>{x.account}</td>
                  <td title={x.monitorReasons?.join(' · ')}>{x.state}</td>
                  <td className={'kc-run-pnl is-' + (pnlTone(x.daily?.value ?? null) ?? 'flat')}>
                    {x.daily?.value != null ? x.daily.value + ' ' + currency : '—'}
                  </td>
                  <td>{x.fillsToday ?? '—'}</td>
                  <td>{cap != null ? lineMoney(cap) + ' ' + currency : x.limits ? t`未设` : '—'}</td>
                  <td>
                    {line && pct != null
                      ? lineMoney(line.used) + ' / ' + lineMoney(line.stop) + ' ' + (line.currency ?? t`币种未知`)
                      : '—'}
                  </td>
                  <td className="kc-order-bar">
                    {pct === null ? '—' : <GaugeBar label={t`回撤额度已用`} value={pct + '%'} share={pct / 100} />}
                  </td>
                  <td className={gap?.hot ? 'kc-gate-missing' : undefined}>{gap?.text ?? '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function StrategyCosts({ view, openCosts, slice, onSlice }: ComparisonProps) {
  const { t } = useLingui()
  const labels = useCostBasisLabels()
  const { dimension, group: drill, day } = slice
  const setDrill = (group?: string) => onSlice({ ...slice, group })
  if (!view.instanceCosts || view.now === undefined) return null
  const { rows, period, untimed, days } = dailyCosts(view.instanceCosts, view.now, day)
  const title = day === undefined ? t`今日执行损耗` : t`当日执行损耗`
  const groups = dailyBreakdown(rows, period, dimension === 'strategy' ? 'venue' : dimension)
  const active = groups.find((g) => g.key === drill)
  const options = {
    strategy: t`策略实例`,
    venue: t`场所`,
    instrument: t`品种`,
    method: t`执行方式`,
    hour: t`时段` + ' · UTC',
  }
  const name = (value: string) =>
    dimension === 'method'
      ? executionMethodLabel(value)
      : dimension === 'instrument'
        ? value
        : dimension === 'hour'
          ? value + ' UTC'
          : venueLabel(value, t`未知场所`)
  const grouped = dimension !== 'strategy' && !active
  const shown = active?.members ?? rows
  const basisName = ({ currency, basis }: Pick<CostSection, 'currency' | 'basis'>) =>
    (currency || t`币种未知`) + ' · ' + labels[basis]
  function metrics({ basis, stats, currency }: Pick<CostSection, 'basis' | 'stats' | 'currency'>, partial: boolean) {
    const measured = basis !== 'none'
    return (
      <>
        <td>{basisName({ currency, basis })}</td>
        <td>
          {stats.count} {partial && t`仅部分`}
        </td>
        <td>
          {stats.missingFees ? t`缺 ${stats.missingFees} 笔手续费` : currency ? dec(stats.fee).toFormat(2) : '—'}
          {stats.otherFees.length > 0 && ' + ' + feeItemsText(stats.otherFees)}
        </td>
        <td>{measured ? dec(stats.slippage).toFormat(2) : '—'}</td>
        <td>{measured && stats.feesComplete ? dec(stats.cost).toFormat(2) : '—'}</td>
        <td>
          {measured && stats.feesComplete && stats.costBps !== null ? dec(stats.costBps).toFormat(2) + ' bp' : '—'}
        </td>
      </>
    )
  }
  return (
    <section className="kc-asset-group kc-strategy-positions">
      <div className="kc-cost-chips">
        <strong>{title} · UTC</strong>
        {(days.length > 0 || day !== undefined) && (
          <Select
            label={t`成交日（UTC）`}
            value={day === undefined ? 'today' : String(day)}
            options={[
              ['today', t`今天`],
              ...days.map((ms) => [String(ms), new Date(ms).toISOString().slice(0, 10)] as const),
            ]}
            onValue={(date) => onSlice({ dimension, day: date === 'today' ? undefined : Number(date) })}
          />
        )}
        {rows.length > 0 && (
          <Segmented
            size="sm"
            label={t`损耗分组`}
            value={dimension}
            options={Object.entries(options)}
            onValue={(value) => {
              if (value) {
                onSlice({ dimension: value as keyof typeof options, day })
              }
            }}
          />
        )}
        {view.costPending ? (
          <span>{t`读取成交前价`}</span>
        ) : (
          !rows.length && <span>{day === undefined ? t`今日暂无带时刻的成交` : t`该日暂无带时刻的成交`}</span>
        )}
        {untimed > 0 && <span>{t`缺成交时刻，未计入 ${untimed} 笔`}</span>}
        {view.instances?.some((x) => x.fillsTruncated) && <span>{t`仅含已知成交`}</span>}
      </div>
      {!active &&
        byKey(groups, (g) => JSON.stringify([g.currency, g.basis])).map(([key, bucket]) => {
          const top = bucket[0]
          const same = rows.filter(({ section }) => section.currency === top.currency && section.basis === top.basis)
          const gaps = same.filter(({ section }) => section.rows.some(feeGap))
          if (gaps.length) {
            const all = same.flatMap(({ section }) => section.rows)
            const known = statsOf(all.filter((row) => !feeGap(row)))
            return (
              <div key={key} className="kc-cost-chips">
                <strong>{basisName(top)}</strong>
                <span>{t`已计 ${known.count}/${all.length} 笔`}</span>
                {known.count > 0 && top.currency && (
                  <span>
                    {top.basis === 'none' ? t`手续费小计` : t`损耗小计`} {dec(known.cost).toFormat(2)} {top.currency}
                  </span>
                )}
                {gaps.map(({ instance, section }) => (
                  <Button
                    key={JSON.stringify([instance.account, instance.id])}
                    size="sm"
                    onClick={() => openCosts(instance.id, section, period, { gaps: true })}
                  >
                    {instance.id} · {section.stats.missingFees > 0 && t`缺 ${section.stats.missingFees} 笔手续费`}
                    {section.stats.missingFees > 0 && section.rows.some((r) => r.otherFees.length) && ' · '}
                    {section.rows.some((r) => r.otherFees.length) && t`异币手续费`}
                  </Button>
                ))}
              </div>
            )
          }
          const total = same.reduce((n, { section }) => n.plus(section.stats.cost), ZERO)
          const worst = same.reduce((a, b) => (dec(a.section.stats.cost).gte(b.section.stats.cost) ? a : b))
          const group = dimension === 'strategy' ? 'venue' : dimension
          return (
            <div key={key} className="kc-cost-chips">
              <strong>{basisName(top)}</strong>
              <span>
                {top.basis === 'none' ? t`仅手续费` : t`合计`} {top.currency ? total.toFormat(2) : '—'}
              </span>
              {top.currency && dec(top.stats.cost).gt(0) && (
                <Button
                  size="sm"
                  onClick={() => {
                    onSlice({ dimension: group, group: top.key, day })
                  }}
                >
                  {options[group]} · {name(top.value)} {dec(top.stats.cost).toFormat(2)}
                </Button>
              )}
              {top.currency && dec(worst.section.stats.cost).gt(0) && (
                <Button size="sm" onClick={() => openCosts(worst.instance.id, worst.section, period)}>
                  {t`损耗最高`} · {worst.instance.id} {dec(worst.section.stats.cost).toFormat(2)}
                </Button>
              )}
            </div>
          )
        })}
      {active && (
        <div className="kc-cost-chips">
          <Button size="sm" onClick={() => setDrill(undefined)}>{t`返回分组`}</Button>
          <strong>
            {name(active.value)} · {basisName(active)}
          </strong>
          <span>
            {t`成交订单`} {active.stats.orders} · {t`成交笔数`} {active.stats.count}
          </span>
        </div>
      )}
      {rows.length > 0 && (
        <div className="kc-exec-scroll">
          <table aria-label={title}>
            <thead>
              <tr>
                <th>{grouped ? options[dimension] : t`策略实例`}</th>
                <th>{grouped ? t`成交订单` : t`账户`}</th>
                <th>{t`基准`}</th>
                <th>{t`成交笔数`}</th>
                <th>{t`手续费`}</th>
                <th>{t`滑点`}</th>
                <th>{t`执行损耗`}</th>
                <th>{t`损耗率`}</th>
              </tr>
            </thead>
            <tbody>
              {grouped
                ? groups.map((g) => (
                    <tr key={g.key}>
                      <td>
                        <Button
                          size="sm"
                          aria-label={name(g.value) + ' · ' + basisName(g)}
                          onClick={() => setDrill(g.key)}
                        >
                          {name(g.value)}
                        </Button>
                      </td>
                      <td>{g.stats.orders}</td>
                      {metrics(
                        g,
                        g.members.some((m) => !!m.instance.fillsTruncated),
                      )}
                    </tr>
                  ))
                : shown.map(({ instance, section }) => (
                    <tr key={JSON.stringify([instance.account, instance.id, section.currency, section.basis])}>
                      <td>
                        <Button
                          size="sm"
                          aria-label={t`${instance.id} 成交明细` + ' · ' + basisName(section)}
                          onClick={() =>
                            openCosts(instance.id, section, active?.range ?? period, {
                              symbol: dimension === 'instrument' ? active?.value : undefined,
                              venue: dimension === 'venue' ? active?.value : undefined,
                              method: dimension === 'method' ? active?.value : undefined,
                            })
                          }
                        >
                          {t`查看 ${instance.id}`}
                        </Button>
                      </td>
                      <td>{instance.account}</td>
                      {metrics(section, !!instance.fillsTruncated)}
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function PositionCheck({
  positionAccount,
  rows,
}: Pick<StrategyView, 'positionAccount'> & {
  rows: ReturnType<typeof strategyPositionRows>
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  if (!positionAccount) return null
  const checks = reconcilePositionPnl(positionAccount, rows)
  const { accountId, pnl } = positionAccount.account
  const reason = {
    account: t`账户归属不明确`,
    total: t`缺账户浮盈`,
    unattributed: t`未报未归属浮盈`,
    duplicate: t`同币种重复回报`,
    positions: t`无对应策略持仓`,
    aggregate: t`仅有品种合计`,
    currency: t`有持仓结算币未知`,
    price: t`缺估值价格`,
    time: t`缺估值时间`,
    mixed: t`估值时刻不一致`,
  }
  const stamp = (ts: number | null) => (ts === null ? '—' : formatDate(ts, zone) + ' ' + formatTime(ts, true, zone))
  return (
    <>
      <div className="kc-cost-chips">
        <strong>{t`账户浮盈核对`}</strong>
        <span>
          {!checks.length ? (pnl ? t`账户无持仓` : t`引擎未报账户浮盈`) : t`待核差额 = 账户浮盈 − 策略已归属 − 未归属`}
        </span>
      </div>
      {checks.length > 0 && (
        <div className="kc-exec-scroll">
          <table aria-label={t`账户浮盈核对`}>
            <thead>
              <tr>
                <th>{t`账户`}</th>
                <th>{t`结算币`}</th>
                <th>{t`账户浮盈`}</th>
                <th>{t`策略已归属`}</th>
                <th>{t`未归属`}</th>
                <th>{t`待核差额`}</th>
                <th>{t`账户估值时间`}</th>
                <th>{t`核对结果`}</th>
              </tr>
            </thead>
            <tbody>
              {checks.map((row) => (
                <tr key={row.currency} data-pnl-currency={row.currency}>
                  <td>{accountId || t`账户未知`}</td>
                  <td>{row.currency}</td>
                  {(['account', 'assigned', 'unattributed', 'difference'] as const).map((key) => {
                    const value = row[key]
                    const at =
                      key === 'assigned' ? row.assignedTs : key === 'unattributed' ? row.unattributedTs : row.priceTs
                    return (
                      <td
                        key={key}
                        data-pnl={key}
                        className={'kc-run-pnl is-' + (pnlTone(value) ?? 'flat')}
                        title={value !== null && at !== null ? stamp(at) : undefined}
                      >
                        {value ?? '—'}
                        {value !== null && at !== row.priceTs && (
                          <div className="kc-cost-note">{at === null ? reason.time : stamp(at)}</div>
                        )}
                      </td>
                    )
                  })}
                  <td>{stamp(row.priceTs)}</td>
                  <td>{row.issue ? reason[row.issue] : row.difference === '0' ? t`已核平` : t`待核对`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

function StrategyPositions({
  instances,
  select,
  positionAccount,
}: ContributionProps & Pick<StrategyView, 'positionAccount'>) {
  const { t } = useLingui()
  const { byRef } = useDirectoryView()
  const zone = useDisplayZone()
  const rows = strategyPositionRows(instances, byRef)
  const amount = (value: string | null, currency: string | null) =>
    value === null ? '—' : value + ' ' + (currency || t`币种未知`)
  return (
    <section className="kc-asset-group kc-strategy-positions">
      <PositionCheck positionAccount={positionAccount} rows={rows} />
      <div className="kc-cost-chips">
        <strong>{t`策略持仓归属`}</strong>
        <span>{rows.length ? t`持仓期盈亏单列，不计入上方日盈亏` : t`暂无已归属持仓`}</span>
      </div>
      {rows.length > 0 && (
        <div className="kc-exec-scroll">
          <table aria-label={t`策略持仓归属`}>
            <thead>
              <tr>
                <th>{t`账户`}</th>
                <th>{t`品种`}</th>
                <th>{t`策略实例`}</th>
                <th>{t`方向`}</th>
                <th>{t`持仓数量`}</th>
                <th>{t`成本价`}</th>
                <th>{t`浮动盈亏`}</th>
                <th>{t`持仓期已实现`}</th>
                <th>{t`估值时间`}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const { strategy, instrument } = row
                const inspect = () => select(strategy, instrument)
                const size =
                  row.size?.text ??
                  (row.quantity === null ? '—' : row.quantity + ' ' + (row.unit || (row.shares ? t`股` : t`原量`)))
                return (
                  <tr key={row.key}>
                    <td title={row.ledgerAccountId}>{row.account ?? t`账户未知`}</td>
                    <td>
                      <Button size="sm" variant="link" onClick={inspect}>
                        {instrument}
                      </Button>
                    </td>
                    <td>
                      <Button size="sm" variant="link" onClick={inspect}>{t`查看 ${strategy}`}</Button>
                    </td>
                    <td>{sideName(row.side)}</td>
                    <td title={row.size?.hint}>{size}</td>
                    <td>{amount(row.cost, row.quote)}</td>
                    <td className={'kc-run-pnl is-' + (pnlTone(row.unrealized) ?? 'flat')}>
                      {row.aggregateOnly ? (
                        <span title={t`旧引擎只返回品种浮盈合计，无法按策略拆分`}>{t`仅品种合计`}</span>
                      ) : (
                        amount(row.unrealized, row.currency)
                      )}
                    </td>
                    <td className={'kc-run-pnl is-' + (pnlTone(row.realized) ?? 'flat')}>
                      {amount(row.realized, row.currency)}
                    </td>
                    <td>{row.priceTs == null ? '—' : formatDateTime(row.priceTs, zone)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
