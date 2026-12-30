// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { ComparisonMatrix, type ComparisonColumn, type ComparisonGroup } from '@katana-ui/react/blocks'
import { GaugeBar } from '@katana-ui/react/quotes'
import { formatMoneyAmount, formatQty, formatSignedMoney, parseDec } from '@katanaview/ledger'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { StatStrip } from '../../../ui/StatStrip'
import { usePanelHost } from '../../kit/host'
import type { TargetPortfolio } from '../../kit/order/targets'
import type { Rebalance, RebalanceRow } from '../../ledger-tables/rebalance'
import { useRebalance } from '../../ledger-tables/use-rebalance'
import { codeOf, driftText, pct, stateTag, tradeText, venueOf } from '../../ledger-tables/rebalance-rows'
import { byKey } from './market-breakdown'
import { comparablePortfolios, portfolioDrift, remainingQuantity } from './portfolio-drift'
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
        <span className={excluded.length ? 'kc-gate-missing' : undefined}>{t`可比品种 ${count}`}</span>
        {totals && (
          <span>
            {t`占已估值持仓`} {pct(totals.covered)}
          </span>
        )}
        <span>{t`假设在途全成，偏离按百分点计，正值为超配`}</span>
      </div>
      {totals ? (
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
                  <th title={t`按当前估值基数，正值需增配，负值需减配。未扣整手、可卖限制与费用`}>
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
                  const remaining = remainingQuantity(row.delta, row.trade)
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
          {excluded.map(({ row, reason }) => (
            <span key={row.instrument}>
              {row.instrument} ·{' '}
              {reason === 'noTarget' || reason === 'noBase' || reason === 'noWeight'
                ? gaps[reason]
                : stateTag(reason).text}
            </span>
          ))}
        </div>
      )}
    </>
  )
}
