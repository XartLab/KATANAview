// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { ComparisonMatrix, type ComparisonColumn, type ComparisonGroup } from '@katana-ui/react/blocks'
import { GaugeBar } from '@katana-ui/react/quotes'
import { formatMoneyAmount, formatQty, formatSignedMoney, parseDec } from '@katanaview/ledger'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { Select } from '../../../ui/Select'
import { StatStrip } from '../../../ui/StatStrip'
import { usePanelHost } from '../../kit/host'
import type { TargetPortfolio } from '../../kit/order/targets'
import type { Rebalance, RebalanceRow } from '../../ledger-tables/rebalance'
import { useRebalance } from '../../ledger-tables/use-rebalance'
import { codeOf, driftText, pct, stateTag, targetPct, tradeText, venueOf } from '../../ledger-tables/rebalance-rows'
import { byKey } from './market-breakdown'
import { comparablePortfolios, portfolioDrift, rebalanceGaps, type GapReason } from './portfolio-drift'
import './portfolio-matrix.css'

const weight = (percent: string | null) => parseDec(percent)?.div(100).toNumber() ?? null

export function PortfolioMatrix({
  target,
  rows,
  result,
  drift,
  picked,
  inspect,
  inspectReference,
}: {
  target: TargetPortfolio
  rows: readonly RebalanceRow[]
  result: Rebalance
  drift: boolean
  inspectReference: (id: string, instrument: string) => void
  picked?: string
  inspect: (instrument: string) => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const targets = useSelector(host.store, (state) => state.prefs.targets)
  const [referenceId, setReferenceId] = useState<string>()
  const choices = comparablePortfolios(target, targets, rows)
  const reference = choices.find((plan) => plan.id === referenceId)
  const unavailable = referenceId !== undefined && !reference
  const benchmark = new Map(reference?.items.map((item) => [item.instrument, weight(item.value)] as const))
  const columns: ComparisonColumn[] = [
    { id: 'actual', label: t`实际权重` },
    { id: 'projected', label: t`含在途权重` },
    ...(reference ? [{ id: 'reference', label: t`参考权重`, hint: reference.name }] : []),
    { id: 'target', label: t`目标权重`, featured: true },
  ]
  const format = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 4 })
  const groups: ComparisonGroup[] = byKey(rows, (row) => parseSymbolRef(row.instrument).venue?.id ?? '').map(
    ([venue, entries]) => ({
      id: venue,
      label: venueOf(entries[0].instrument) || venue || t`场所未知`,
      rows: entries.map((row) => {
        const ref = benchmark.get(row.instrument) ?? null
        const targetWeight = row.targetWeight ?? (target.mode === 'weights' ? weight(row.targetItem) : null)
        // 偏离单位是百分点，只在行说明里展示，避免“只看差异”把偏离值和仓位权重互比。
        const hint: string[] = []
        if (row.state !== 'ok') hint.push(stateTag(row.state).text)
        if (!row.inTarget) hint.push(t`未设目标`)
        if (row.drift !== null) {
          const gap = driftText(row.drift)
          hint.push(t`含在途偏离 ${gap} 个百分点`)
        }
        if (ref !== null && row.actualWeight !== null) {
          const delta = driftText(row.actualWeight - ref)
          hint.push(t`实际较参考 ${delta} 个百分点`)
        }
        return {
          id: row.instrument,
          label: codeOf(row.instrument),
          hint: hint.length ? hint.join(' · ') : undefined,
          values: { actual: row.actualWeight, projected: row.projectedWeight, reference: ref, target: targetWeight },
        }
      }),
    }),
  )
  return (
    <div className={drift ? 'kc-portfolio-drift' : 'kc-portfolio-matrix'}>
      {unavailable && (
        <div className="kc-cost-chips">
          <span className="kc-gate-missing">{t`所选参考组合已不可比`}</span>
          <Button size="sm" onClick={() => setReferenceId(undefined)}>{t`返回当前目标`}</Button>
        </div>
      )}
      {drift && !unavailable && choices.length === 0 && (
        <span title={t`没有同账户、同币种且品种可比的参考权重计划`}>{t`无可比参考组合`}</span>
      )}
      {choices.length > 0 && (
        <div className="kc-cost-chips">
          <span>{drift ? t`比较组合` : t`参考组合`}</span>
          <Select
            label={drift ? t`比较组合` : t`参考组合`}
            width={196}
            value={unavailable ? null : (reference?.id ?? target.id)}
            onValue={(id) => setReferenceId(id === target.id ? undefined : id)}
            options={[
              [target.id, drift ? t`当前目标` : t`不设参考`],
              ...choices.map((plan) => [plan.id, plan.name] as const),
            ]}
          />
        </div>
      )}
      <div hidden={drift}>
        <ComparisonMatrix
          label={t`组合权重矩阵`}
          labels={{ feature: t`品种`, differences: t`只看差异`, empty: t`当前各列权重相同` }}
          columns={columns}
          groups={groups}
          selection={{ row: picked ?? null }}
          format={(value) => (typeof value === 'number' ? format.format(value) : '—')}
          onSelect={inspect}
        />
      </div>
      {drift &&
        !unavailable &&
        (reference ? (
          <ReferenceDrift
            plan={reference}
            base={result.summary.base}
            inspect={(instrument) => inspectReference(reference.id, instrument)}
          />
        ) : (
          <DriftTable plan={target} result={result} inspect={inspect} />
        ))}
    </div>
  )
}

type DriftProps = { plan: TargetPortfolio; inspect: (instrument: string) => void }

// 参考计划可能有当前目标里没有的新建仓品种。选中时才读该计划的完整行情、规格与账户约束。
function ReferenceDrift({ plan, base, inspect }: DriftProps & { base: string | null }) {
  const { t } = useLingui()
  const { result } = useRebalance(plan)
  if (!result || result.summary.base !== base)
    return <span className="kc-gate-missing">{t`参考组合估值基数尚未对齐`}</span>
  return <DriftTable plan={plan} result={result} inspect={inspect} />
}

function DriftTable({ plan, result, inspect }: DriftProps & { result: Rebalance }) {
  const { t } = useLingui()
  const { currency, base } = result.summary
  const { totals, entries, excluded } = portfolioDrift(result.rows, base)
  const [trial, setTrial] = useState(false)
  const preview = rebalanceGaps(entries, base, plan.accountIds)
  const remainingBySymbol = new Map(preview.items.map(({ row, outcome }) => [row.instrument, outcome?.remaining]))
  const gaps = {
    noTarget: t`未设目标`,
    noBase: t`暂无估值基数`,
    noWeight: t`权重缺失`,
  }
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 })
  const points = (weight: number, signed = true) => {
    const value = Math.abs(weight) * 100
    const sign = weight < 0 ? '−' : signed && weight > 0 ? '+' : ''
    return sign + (value > 0 && value < 0.0001 ? '<0.0001' : number.format(value))
  }
  const count = entries.length + '/' + result.rows.length
  return (
    <>
      <div className="kc-cost-chips">
        <strong>{plan.name}</strong>
        {totals && (
          <Segmented
            label={t`偏离阶段`}
            size="sm"
            value={trial ? 'trial' : 'pending'}
            options={[
              ['pending', t`在途偏离`],
              ['trial', t`试算缺口`],
            ]}
            onValue={(value) => {
              if (value) setTrial(value === 'trial')
            }}
          />
        )}
        <span className={excluded.length ? 'kc-gate-missing' : undefined}>{t`可比品种 ${count}`}</span>
        {totals && (
          <span>
            {t`占已估值持仓`} {pct(totals.covered)}
          </span>
        )}
        <span>{trial ? t`假设在途和已分配数量全成，偏离按百分点计` : t`假设在途全成，偏离按百分点计，正值为超配`}</span>
      </div>
      {totals && trial ? (
        <TrialGaps
          key={plan.id}
          mode={plan.mode}
          preview={preview}
          currency={currency}
          inspect={inspect}
          points={points}
        />
      ) : totals ? (
        <>
          <StatStrip
            label={t`可比品种偏离汇总`}
            items={[
              { id: 'before', label: t`实际绝对偏离之和`, value: points(totals.before, false) },
              { id: 'after', label: t`含在途绝对偏离之和`, value: points(totals.after, false) },
              {
                id: 'improvement',
                label: t`在途净改善`,
                value: points(totals.improvement),
                tone: totals.improvement < 0 ? 'warn' : 'neutral',
                hint: totals.improvement < 0 ? t`偏离扩大` : totals.improvement > 0 ? t`偏离收窄` : t`偏离不变`,
              },
              {
                id: 'residual',
                label: t`试算后绝对偏离之和`,
                value: preview.totals ? points(preview.totals.drift, false) : '—',
                hint: preview.unknown ? t`分配待核对` : t`仍有缺口 ${preview.open} 项`,
                onSelect: () => setTrial(true),
              },
              {
                id: 'increase',
                label: t`待增配估值`,
                value: formatMoneyAmount(totals.increase, currency),
                hint: currency,
              },
              {
                id: 'decrease',
                label: t`待减配估值`,
                value: formatMoneyAmount(totals.decrease, currency),
                hint: currency,
              },
            ]}
          />
          <div className="kc-exec-scroll">
            <table aria-label={t`持仓偏离归因`}>
              <thead>
                <tr>
                  <th>{t`品种`}</th>
                  <th title={t`单项含在途绝对偏离除以可比项含在途绝对偏离之和`}>{t`偏离占比`}</th>
                  <th>{t`实际偏离`}</th>
                  <th>{t`含在途偏离`}</th>
                  <th title={t`实际绝对偏离减去含在途绝对偏离`}>{t`在途改善`}</th>
                  <th title={t`正数增配，负数减配。未扣整手、可卖限制和费用`}>
                    {t`调整金额`} · {currency}
                  </th>
                  <th title={t`目标数量减去含在途数量，未取整`}>{t`调整数量`}</th>
                  <th title={t`假设再平衡试算中已分配至账户的数量全部成交，仍需调整的数量`}>{t`试算余量`}</th>
                  <th>{t`再平衡试算`}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map(({ row, actual, projected, improvement, share, adjustment }) => {
                  const detail = tradeText(row, plan.accountIds.length > 1)
                  const symbol = row.instrument
                  const remaining = remainingBySymbol.get(symbol) ?? null
                  return (
                    <tr key={symbol}>
                      <td>
                        <Button
                          variant="link"
                          size="sm"
                          aria-label={t`查看 ${symbol} 权重明细`}
                          onClick={() => inspect(symbol)}
                        >
                          {codeOf(symbol)} · {venueOf(symbol)}
                        </Button>
                      </td>
                      <td>
                        {share === null ? '—' : <GaugeBar label={t`偏离占比`} value={pct(share)} share={share} />}
                      </td>
                      <td>{points(actual)}</td>
                      <td>{points(projected)}</td>
                      <td>{points(improvement)}</td>
                      <td>{formatSignedMoney(adjustment, currency)}</td>
                      <td title={row.delta ?? undefined}>{row.delta === null ? '—' : formatQty(row.delta, null)}</td>
                      <td title={remaining ?? undefined}>{remaining === null ? '—' : formatQty(remaining, null)}</td>
                      <td title={detail}>{detail}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="kc-gate-missing">{t`暂无可比品种`}</div>
      )}
      {excluded.length > 0 && (
        <div className="kc-cost-chips" role="group" aria-label={t`未计入偏离的品种`}>
          <strong>{t`未计入`}</strong>
          {excluded.map(({ row, reason }) => {
            const symbol = row.instrument
            const detail =
              reason === 'noTarget' || reason === 'noBase' || reason === 'noWeight'
                ? gaps[reason]
                : stateTag(reason).text
            const label = symbol + ' · ' + detail
            if (row.state === 'otherCurrency' || (!row.inTarget && row.state === 'notional'))
              return <span key={symbol}>{label}</span>
            return (
              <Button key={symbol} variant="link" size="sm" onClick={() => inspect(symbol)}>
                {label}
              </Button>
            )
          })}
        </div>
      )}
    </>
  )
}

function TrialGaps({
  mode,
  preview,
  currency,
  inspect,
  points,
}: {
  mode: TargetPortfolio['mode']
  preview: ReturnType<typeof rebalanceGaps<RebalanceRow>>
  currency: string
  inspect: DriftProps['inspect']
  points: (value: number, signed?: boolean) => string
}) {
  const { t } = useLingui()
  const [filter, setFilter] = useState('all')
  const { totals, items, open, unknown } = preview
  const labels: Record<GapReason, string> = {
    within: t`阈值内不调整`,
    lot: t`整手或申报量限制`,
    sellable: t`可卖量受限`,
    unassigned: t`待分配账户`,
    precision: t`数量精度限制`,
    up: t`涨停买入可能不成`,
    down: t`跌停卖出可能不成`,
    unknown: t`分配待核对`,
  }
  const options: [string, string][] = [
    ['all', t`全部品种`],
    ['open', t`仍有缺口`],
  ]
  for (const reason of Object.keys(labels) as GapReason[]) {
    if (items.some((item) => item.reasons.includes(reason))) options.push([reason, labels[reason]])
  }
  const active = options.some(([key]) => key === filter) ? filter : 'all'
  const visible = items.filter((item) =>
    active === 'all' ? true : active === 'open' ? item.open : item.reasons.some((reason) => reason === active),
  )
  const money = (value?: string) => (value === undefined ? '—' : formatMoneyAmount(value, currency))
  return (
    <>
      <StatStrip
        label={t`试算缺口汇总`}
        items={[
          {
            id: 'trial-drift',
            label: t`试算后绝对偏离之和`,
            value: totals ? points(totals.drift, false) : '—',
            hint: t`百分点`,
          },
          {
            id: 'trial-increase',
            label: t`仍需增配` + ' · ' + currency,
            value: money(totals?.increase),
            hint: t`已分配买入` + ' ' + money(totals?.buys),
          },
          {
            id: 'trial-decrease',
            label: t`仍需减配` + ' · ' + currency,
            value: money(totals?.decrease),
            hint: t`已分配卖出` + ' ' + money(totals?.sells),
          },
          {
            id: 'trial-open',
            label: t`仍有缺口`,
            value: open + '/' + (items.length - unknown),
            hint: unknown ? t`另有 ${unknown} 项待核对` : t`已核对品种`,
            tone: unknown ? 'warn' : 'neutral',
            onSelect: () => setFilter(active === 'open' ? 'all' : 'open'),
          },
        ]}
      />
      <div className="kc-cost-chips">
        <Select label={t`试算缺口筛选`} width={176} value={active} options={options} onValue={setFilter} />
        <span>
          {currency} · {t`正数增配，负数减配，估值未扣费用`}
        </span>
      </div>
      <div className="kc-exec-scroll">
        <table aria-label={t`再平衡试算缺口`}>
          <thead>
            <tr>
              <th>{t`品种`}</th>
              <th title={t`单项剩余绝对偏离占全部可比项的比例`}>{t`缺口占比`}</th>
              <th>{t`含在途偏离`}</th>
              <th>{t`试算后偏离`}</th>
              <th>{t`试算权重`}</th>
              <th>{t`目标权重`}</th>
              <th>{t`已分配数量`}</th>
              <th>{t`试算余量`}</th>
              <th>
                {t`剩余金额`} · {currency}
              </th>
              <th>{t`缺口原因与成交限制`}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(({ row, projected, outcome, open: hasGap, reasons, share }) => {
              const symbol = row.instrument
              const allocation = row.trade?.allocations
                .map((part) => part.name + ' ' + formatQty(part.qty, row.qtyPlaces))
                .join(' · ')
              return (
                <tr
                  key={symbol}
                  data-trial-instrument={symbol}
                  data-gap-open={outcome ? hasGap : undefined}
                  data-gap-reasons={reasons.join(' ')}
                >
                  <td>
                    <Button
                      size="sm"
                      variant="link"
                      aria-label={t`查看 ${symbol} 权重明细`}
                      onClick={() => inspect(symbol)}
                    >
                      {codeOf(symbol)} · {venueOf(symbol)}
                    </Button>
                  </td>
                  <td>{share === null ? '—' : <GaugeBar label={t`缺口占比`} value={pct(share)} share={share} />}</td>
                  <td>{points(projected)}</td>
                  <td>{outcome ? points(outcome.drift) : '—'}</td>
                  <td>{pct(outcome?.weight ?? null)}</td>
                  <td>{targetPct(row, mode)}</td>
                  <td title={allocation}>{outcome ? formatQty(outcome.assigned, null) : '—'}</td>
                  <td title={outcome?.remaining}>{outcome ? formatQty(outcome.remaining, null) : '—'}</td>
                  <td>{outcome ? formatSignedMoney(outcome.amount, currency) : '—'}</td>
                  <td>
                    {reasons.length > 0
                      ? reasons.map((reason) => {
                          const qty = outcome?.quantities[reason]
                          return (
                            <Button
                              key={reason}
                              variant="link"
                              size="sm"
                              aria-pressed={active === reason}
                              onClick={() => setFilter(active === reason ? 'all' : reason)}
                            >
                              {labels[reason]}
                              {qty && ' ' + formatQty(qty, null)}
                            </Button>
                          )
                        })
                      : t`已到目标`}
                  </td>
                </tr>
              )
            })}
            {!visible.length && (
              <tr>
                <td colSpan={10}>{t`当前筛选下没有品种`}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}
