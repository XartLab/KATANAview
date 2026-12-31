// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import { useDisplayZone } from '../../../time/use-display-zone'
import { formatDate } from '../../../time/format'
import { NumberInput } from '../../../ui/NumberInput'
import { ListTable } from '../../kit/table/ListTable'
import { pct } from '../../ledger-tables/rebalance-rows'
import type { Asset, Constraints, alignedReturns } from './portfolio-optimizer'
import { dayLiquidity, replayAllocation, trainPortfolio } from './portfolio-replay'

type Props = ReturnType<typeof alignedReturns> & {
  assets: Asset[]
  rules: Constraints
  prices: Parameters<typeof dayLiquidity>[1]
  currency: string
  base: string
  knownUnits: boolean
}
const money = (n: number) => dec(String(n)).toFormat(2)
export function PortfolioReplay({ series, periods, assets, rules, prices, currency, base, knownUnits }: Props) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [size, setSize] = useState<number>()
  const [participation, setParticipation] = useState(100)
  const capital = size ?? Number(base)
  const fit = trainPortfolio(assets, series, periods, rules)
  if (fit.issue)
    return (
      <div role="status" className="kc-gate-missing">
        {fit.issue === 'history'
          ? t`样本内至少需要 20 段同步收益`
          : fit.issue === 'gap'
            ? t`样本外收盘时段不连续，无法接续持仓`
            : t`样本内约束没有可用解，请调整权重或上限`}
      </div>
    )
  const goals = assets.map((a) => a.goal)
  const flow = knownUnits ? dayLiquidity(fit.periods, prices) : null
  const first = formatDate(periods[0].start, zone)
  const split = formatDate(fit.periods[0].start, zone)
  const end = formatDate(fit.periods[fit.periods.length - 1].end, zone)
  const baseline = replayAllocation(goals, goals, fit.returns, capital, rules.feeBp)
  const model = replayAllocation(goals, fit.weights, fit.returns, capital, rules.feeBp)
  if (!baseline || !model) return <div className="kc-gate-missing" role="status">{t`请核对资金、费用与收益序列`}</div>
  const scales = flow
    ? [1, 10, 100].flatMap((multiplier) => {
        const amount = capital * multiplier
        const scenario = replayAllocation(goals, fit.weights, fit.returns, amount, rules.feeBp, { flow, participation })
        return scenario ? [{ label: multiplier + '×', amount, ...scenario }] : []
      })
    : []
  const rows = [
    { label: t`目标组合`, amount: capital, ...baseline },
    { label: t`求解组合`, amount: capital, ...model },
    ...scales,
  ]
  return (
    <>
      <div className="kc-cost-chips">
        {t`起始资金`}{' '}
        <NumberInput label={t`起始资金`} value={capital} min={0.01} step={1} width={145} size="sm" onValue={setSize} />{' '}
        {currency}
        {t`日成交参与上限`}{' '}
        <NumberInput
          label={t`日成交参与上限`}
          value={participation}
          min={0.01}
          max={100}
          step={0.1}
          width={95}
          unit="%"
          size="sm"
          onValue={setParticipation}
        />
      </div>
      <div className="kc-cost-note">
        {t`样本内 70%`} {first} – {split} · {fit.cut} {t`段`} · {t`样本外 30%`} {split} – {end} · {fit.periods.length}{' '}
        {t`段`}
      </div>
      <ListTable
        label={t`资金规模与可成交量`}
        rows={rows}
        rowId={(r) => r.label}
        columns={[
          { id: 'scale', label: t`方案`, width: 105, cell: (r) => r.label },
          { id: 'capital', label: currency, width: 123, align: 'end', cell: (r) => money(r.amount) },
          { id: 'ret', label: t`样本外收益`, width: 110, align: 'end', cell: (r) => pct(r.change) },
          { id: 'drawdown', label: t`最大回撤`, width: 96, align: 'end', cell: (r) => pct(r.drawdown) },
          { id: 'fee', label: t`试算成本`, width: 101, align: 'end', cell: (r) => money(r.cost) },
          { id: 'volume', label: t`拟成交额`, width: 112, align: 'end', cell: (r) => money(r.traded) },
          { id: 'cover', label: t`需求覆盖`, width: 98, align: 'end', cell: (r) => pct(r.covered) },
          { id: 'capped', label: t`未足额天数`, width: 105, align: 'end', cell: (r) => String(r.constrained) },
        ]}
      />
      {!flow && <div role="status" className="kc-gate-missing">{t`缺同期成交量或数量单位，无法比较放大后的容量`}</div>}
      <div className="kc-cost-note">{t`样本内拟合后固定权重，样本外从目标持仓出发。每日收盘计算调整量，下一收盘先卖后买，使用假设单边成本。前两行不限制日量，倍数行用日成交量乘收盘价估算参与额。未模拟整手、盘口冲击、分红或涨跌停。`}</div>
    </>
  )
}
