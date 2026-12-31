// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { ListTable } from '../../kit/table/ListTable'
import { pct } from '../../ledger-tables/rebalance-rows'
import { factorRisk } from './portfolio-optimizer'

type Props = {
  symbols: string[]
  series: number[][]
  cov: number[][]
  current: number[]
  goal: number[]
  proposal: number[]
  rounded: number[]
  inspect: (symbol: string) => void
}
const bp = (value: number | null) => (value === null ? '—' : (value * 10000).toFixed(2))
const beta = (value: number | null) => (value === null ? '—' : value.toFixed(3))

export function PortfolioRisk({ symbols, series, cov, current, goal, proposal, rounded, inspect }: Props) {
  const { t } = useLingui()
  const [mode, setMode] = useState('current')
  const [factor, setFactor] = useState('')
  const weights = mode === 'current' ? current : mode === 'rounded' ? rounded : proposal
  const chosen = symbols.includes(factor) ? factor : ''
  const proxy = chosen ? symbols.map((s) => (s === chosen ? 1 : 0)) : goal
  const report = factorRisk(series, cov, weights, proxy)
  const rows = symbols.map((name, i) => ({ name, weight: weights[i], ...report.parts[i] }))
  return (
    <>
      <div className="kc-cost-chips">
        <Segmented
          label={t`分析哪组权重`}
          value={mode}
          size="sm"
          options={[
            ['current', t`含在途`],
            ['proposal', t`求解权重`],
            ['rounded', t`按交易规则`],
          ]}
          onValue={(v) => {
            if (v) setMode(v)
          }}
        />
        {t`参考因子`}
        <Select
          label={t`参考因子`}
          width={185}
          value={chosen || 'goal'}
          options={[['goal', t`组合目标`], ...symbols.map((s) => [s, s] as const)]}
          onValue={(v) => setFactor(v === 'goal' ? '' : v)}
        />
      </div>
      <StatStrip
        label={t`风险拆分汇总`}
        items={[
          { id: 'beta', label: t`基准敏感度`, value: beta(report.beta) },
          { id: 'share', label: t`基准解释的方差`, value: pct(report.explained) },
          {
            id: 'residual',
            label: t`剩余波动 · bp`,
            value: bp(report.residual),
            hint: t`组合波动` + ' ' + bp(report.risk) + ' bp',
          },
          { id: 'tail', label: t`尾部损失 · bp`, value: bp(report.loss), hint: t`最差的 ${report.count} 段` },
        ]}
      />
      <div className="kc-cost-note">{t`固定所选权重，比较同期收盘收益。尾部取最差 5% 的平均损失，负贡献表示抵消风险。剩余波动还包含其他共同因素。`}</div>
      {report.beta === null && <div className="kc-gate-missing">{t`基准没有波动，请更换参考因子`}</div>}
      <ListTable
        label={t`风险与尾部损失贡献`}
        rows={rows}
        rowId={(r) => r.name}
        columns={[
          {
            id: 'name',
            label: t`品种`,
            width: 155,
            cell: (r) => (
              <Button size="sm" onClick={() => inspect(r.name)}>
                {r.name}
              </Button>
            ),
          },
          { id: 'weight', label: t`权重`, width: 80, align: 'end', cell: (r) => pct(r.weight) },
          { id: 'beta', label: t`基准敏感度`, width: 110, align: 'end', cell: (r) => beta(r.beta) },
          { id: 'marginal', label: t`边际风险 bp`, width: 112, align: 'end', cell: (r) => bp(r.marginal) },
          { id: 'risk', label: t`波动贡献 bp`, width: 112, align: 'end', cell: (r) => bp(r.contribution) },
          { id: 'loss', label: t`尾部损失贡献 bp`, width: 135, align: 'end', cell: (r) => bp(r.loss) },
        ]}
      />
    </>
  )
}
