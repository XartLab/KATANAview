// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { ListTable } from '../../kit/table/ListTable'
import { pct, tradeText } from '../../ledger-tables/rebalance-rows'
import type { Rebalance, RebalanceInput } from '../../ledger-tables/rebalance'
import type { Asset, Constraints } from './portfolio-optimizer'
import { fitLots, lotChoices, lotFees } from './portfolio-lots'

type Props = {
  input: RebalanceInput
  original: Rebalance
  assets: Asset[]
  cov: number[][]
  weights: number[]
  rules: Constraints
  inspect: (symbol: string) => void
}
export function PortfolioLots({ input, original, assets, cov, weights, rules, inspect }: Props) {
  const { t } = useLingui()
  const [role, setRole] = useState<'maker' | 'taker' | 'custom'>('taker')
  const groups = lotChoices(input, original, weights, rules.limit)
  const fees = role === 'custom' ? null : lotFees(input, groups, original.summary.base!, role)
  const fit = fitLots(
    groups.map((g) => [...g.keys()]),
    assets,
    weights,
    cov,
    rules,
    fees,
  )
  const rates = (
    <div className="kc-cost-chips">
      <Button size="sm" aria-pressed={role === 'maker'} onClick={() => setRole('maker')}>{t`模拟挂单费率`}</Button>
      <Button size="sm" aria-pressed={role === 'taker'} onClick={() => setRole('taker')}>{t`模拟吃单费率`}</Button>
      <Button size="sm" aria-pressed={role === 'custom'} onClick={() => setRole('custom')}>{t`使用假设成本`}</Button>
      {!fees && role !== 'custom' && t`缺账户费率或没有可分配交易，沿用假设单边成本`}
    </div>
  )
  const blocked = input.target.items.filter((_, i) => !groups[i].size)
  if (!fit)
    return (
      <>
        {rates}
        <div role="status" aria-label={t`整手约束结果`} className="kc-gate-missing">
          {t`相邻申报量中未找到满足现金、锁定项、可卖量、换手和跟踪误差的方案`}{' '}
          {blocked.map((item) => item.instrument).join(' · ')}
        </div>
      </>
    )
  const rows = fit.weights.map((w, i) => ({ row: groups[i].get(w)!, weight: w, continuous: weights[i] }))
  return (
    <>
      {rates}
      <div role="status" aria-label={t`整手约束结果`} className="kc-cost-chips">
        {t`日跟踪误差`} {(fit.after.tracking * 10000).toFixed(3)} bp · {t`双向换手`} {pct(fit.traded)} · {t`剩余现金`}{' '}
        {pct(fit.cash)} · {fees ? t`账户费率试算` : t`假设换手成本`}{' '}
        {fees || rules.feeBp
          ? dec(original.summary.base!).times(String(fit.cost)).toFormat(2) + ' ' + input.target.currency
          : t`未计成本`}
      </div>
      <div className="kc-cost-note">{t`在连续解与目标附近交换整手，保留目标现金，比较余款、风险与成本。按已有挂单、可卖量和涨跌停核对，仅供试算。`}</div>
      <ListTable
        label={t`整手分配`}
        rows={rows}
        rowId={(r) => r.row.instrument}
        columns={[
          {
            id: 'instrument',
            label: t`品种`,
            width: 135,
            cell: (r) => (
              <Button size="sm" onClick={() => inspect(r.row.instrument)}>
                {r.row.instrument}
              </Button>
            ),
          },
          { id: 'inflight', label: t`在途增减`, width: 85, align: 'end', cell: (r) => r.row.inflight },
          { id: 'projected', label: t`含在途`, width: 91, align: 'end', cell: (r) => r.row.projected },
          { id: 'desired', label: t`求解权重`, width: 90, align: 'end', cell: (r) => pct(r.continuous) },
          { id: 'actual', label: t`整手权重`, width: 90, align: 'end', cell: (r) => pct(r.weight) },
          { id: 'gap', label: t`剩余偏离`, width: 90, align: 'end', cell: (r) => pct(r.weight - r.continuous) },
          {
            id: 'trade',
            label: t`调整量`,
            width: 150,
            cell: (r) => tradeText(r.row, input.target.accountIds.length > 1),
          },
          {
            id: 'allocations',
            label: t`分到账户`,
            width: 145,
            cell: (r) => r.row.trade?.allocations.map((a) => a.code + ' × ' + a.qty).join(' · ') || '—',
          },
        ]}
      />
    </>
  )
}
