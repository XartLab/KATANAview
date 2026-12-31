// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { ListTable } from '../../kit/table/ListTable'
import { pct } from '../../ledger-tables/rebalance-rows'
import { covariance, factorRisk } from './portfolio-optimizer'
import { formatDate } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'

type Props = {
  symbols: string[]
  series: number[][]
  periods: { start: number; end: number }[]
  cov: number[][]
  current: number[]
  goal: number[]
  proposal: number[]
  rounded: number[]
  inspect: (symbol: string) => void
}
const bp = (value: number | null) => (value === null ? '—' : (value * 10000).toFixed(2))
const beta = (value: number | null) => (value === null ? '—' : value.toFixed(3))

export function PortfolioRisk({ symbols, series, periods, cov, current, goal, proposal, rounded, inspect }: Props) {
  const { t } = useLingui()
  const [mode, setMode] = useState('current')
  const [factor, setFactor] = useState('')
  const [other, setOther] = useState('')
  const zone = useDisplayZone()
  const weights = mode === 'current' ? current : mode === 'rounded' ? rounded : proposal
  const chosen = symbols.includes(factor) ? factor : ''
  const proxy = chosen ? symbols.map((s) => (s === chosen ? 1 : 0)) : goal
  const extra = other !== chosen && symbols.includes(other) ? other : ''
  const second = extra ? symbols.map((s) => Number(s === extra)) : undefined
  const report = factorRisk(series, cov, weights, proxy, second, goal)
  const half = Math.floor(periods.length / 2)
  const spans = second
    ? [
        [0, half],
        [half, periods.length],
      ].map(([a, b]) => {
        const samples = series.map((r) => r.slice(a, b))
        return {
          label: formatDate(periods[a].start, zone) + ' – ' + formatDate(periods[b - 1].end, zone),
          ...factorRisk(samples, covariance(samples), weights, proxy, second, goal),
        }
      })
    : []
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
        {t`第二因子`}
        <Select
          label={t`第二因子`}
          width={162}
          value={extra || 'none'}
          options={[['none', t`不加入`], ...symbols.filter((s) => s !== chosen).map((s) => [s, s] as const)]}
          onValue={(s) => setOther(s === 'none' ? '' : s)}
        />
      </div>
      <StatStrip
        label={t`风险拆分汇总`}
        items={[
          { id: 'beta', label: t`基准敏感度`, value: beta(report.beta) },
          {
            id: 'share',
            label: second ? t`联合解释的方差` : t`基准解释的方差`,
            value: pct(report.explained),
            hint: second ? t`第二因子敏感度` + ' ' + beta(report.beta2) : undefined,
          },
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
      {report.beta === null && (
        <div className="kc-gate-missing">
          {second ? t`两个因子没有独立波动，请更换参考因子` : t`基准没有波动，请更换参考因子`}
        </div>
      )}
      {second && (
        <>
          <div className="kc-cost-note">
            {t`因子方差贡献`} · {chosen || t`组合目标`} {pct(report.factorShares[0])} · {extra}{' '}
            {pct(report.factorShares[1])} · {t`日跟踪误差`} {bp(report.tracking)} bp
          </div>
          <ListTable
            label={t`分段因子暴露`}
            rows={spans}
            rowId={(r) => r.label}
            columns={[
              { id: 'period', label: t`同期区间`, width: 193, cell: (r) => r.label },
              { id: 'first', label: chosen || t`组合目标`, width: 128, align: 'end', cell: (r) => beta(r.beta) },
              { id: 'second', label: extra, width: 128, align: 'end', cell: (r) => beta(r.beta2) },
              { id: 'share', label: t`联合解释的方差`, width: 119, align: 'end', cell: (r) => pct(r.explained) },
              { id: 'residual', label: t`剩余波动 · bp`, width: 103, align: 'end', cell: (r) => bp(r.residual) },
            ]}
          />
        </>
      )}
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
          { id: 'active', label: t`跟踪误差贡献 bp`, width: 136, align: 'end', cell: (r) => bp(r.active) },
          ...(second
            ? [
                {
                  id: 'factor2',
                  label: t`第二因子敏感度`,
                  width: 126,
                  align: 'end' as const,
                  cell: (r: (typeof rows)[number]) => beta(r.beta2),
                },
              ]
            : []),
          { id: 'loss', label: t`尾部损失贡献 bp`, width: 135, align: 'end', cell: (r) => bp(r.loss) },
        ]}
      />
    </>
  )
}
