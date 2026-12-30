// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { ComparisonMatrix, type ComparisonColumn, type ComparisonGroup } from '@katana-ui/react/blocks'
import { parseDec } from '@katanaview/ledger'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { Select } from '../../../ui/Select'
import { usePanelHost } from '../../kit/host'
import type { TargetPortfolio } from '../../kit/order/targets'
import type { RebalanceRow } from '../../ledger-tables/rebalance'
import { codeOf, driftText, stateTag, venueOf } from '../../ledger-tables/rebalance-rows'
import { byKey } from './market-breakdown'
import './portfolio-matrix.css'

const weight = (percent: string | null) => parseDec(percent)?.div(100).toNumber() ?? null

export function PortfolioMatrix({
  target,
  rows,
  picked,
  inspect,
}: {
  target: TargetPortfolio
  rows: readonly RebalanceRow[]
  picked?: string
  inspect: (instrument: string) => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const targets = useSelector(host.store, (state) => state.prefs.targets)
  const [referenceId, setReferenceId] = useState<string>()
  // 只允许主动选择范围完全一致的另一份权重计划。数量计划没有可直接拿来比较的权重。
  const eligible = new Set(rows.filter((row) => row.state === 'ok').map((row) => row.instrument))
  const choices = targets.filter(
    (plan) =>
      plan.id !== target.id &&
      plan.mode === 'weights' &&
      plan.currency === target.currency &&
      plan.accountIds.length === target.accountIds.length &&
      target.accountIds.every((id) => plan.accountIds.includes(id)) &&
      plan.items.some((item) => eligible.has(item.instrument)),
  )
  const reference = choices.find((plan) => plan.id === referenceId)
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
          const drift = driftText(row.drift)
          hint.push(t`含在途偏离 ${drift} 个百分点`)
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
    <div className="kc-portfolio-matrix">
      {choices.length > 0 && (
        <div className="kc-cost-chips">
          <span>{t`参考组合`}</span>
          <Select
            label={t`参考组合`}
            width={196}
            value={reference?.id ?? target.id}
            onValue={(id) => setReferenceId(id === target.id ? undefined : id)}
            options={[[target.id, t`不设参考`], ...choices.map((plan) => [plan.id, plan.name] as const)]}
          />
        </div>
      )}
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
  )
}
