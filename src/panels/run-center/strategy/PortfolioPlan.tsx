// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../../ui/Button'
import { NumberInput } from '../../../ui/NumberInput'
import { StatStrip } from '../../../ui/StatStrip'
import { ListTable } from '../../kit/table/ListTable'
import { pct } from '../../ledger-tables/rebalance-rows'
import type { RebalanceInput, Rebalance } from '../../ledger-tables/rebalance'
import { fitLots, lotChoices } from './portfolio-lots'
import type { Asset, Constraints, alignedReturns } from './portfolio-optimizer'
import { simulatePlan, type PlanFunding } from './portfolio-plan'
import { copyPlan, type MatchingPlan } from './portfolio-matching'
import { PortfolioMatching } from './PortfolioMatching'
import { PortfolioRisk } from './PortfolioRisk'

type Props = ReturnType<typeof alignedReturns> & {
  input: RebalanceInput
  funding: PlanFunding
  original: Rebalance
  trial: Rebalance
  assets: Asset[]
  rules: Constraints
  weights: number[]
  cov: number[][]
  inspect: (instrument: string) => void
}

export function PortfolioPlan({
  input,
  funding,
  original,
  trial,
  assets,
  rules,
  weights,
  cov,
  periods,
  series,
  inspect,
}: Props) {
  const { t } = useLingui()
  const [coverage, setCoverage] = useState(100)
  const [fitMode, setFitMode] = useState(true)
  const [showRisk, setShowRisk] = useState(false)
  const [copy, setCopy] = useState<MatchingPlan | null>(null)
  if (copy) return <PortfolioMatching initial={copy} close={() => setCopy(null)} />
  const groups = lotChoices(input, original, weights, rules.limit)
  const symbols = input.target.items.map((item) => item.instrument)
  // 新建仓位可在模拟时按各户资金分配，不能因为原试算没有持仓比例就丢掉全部买入候选。
  const byId = new Map(trial.rows.map((row) => [row.instrument, row]))
  const direct = symbols.map((symbol) => byId.get(symbol)!)
  direct.forEach((row, i) => {
    const weight = row.afterWeight
    if (
      row.trade?.side === 'buy' &&
      !row.trade.limit &&
      weight !== null &&
      weight <= rules.limit &&
      (!assets[i].locked || Math.abs(weight - assets[i].goal) <= 1e-9)
    )
      groups[i].set(weight, row)
  })
  const fitted = fitMode
    ? fitLots(
        groups.map((g) => [...g.keys()]),
        assets,
        weights,
        cov,
        rules,
      )
    : null
  const rows = fitted ? fitted.weights.map((w, i) => groups[i].get(w)!) : direct
  const base = original.summary.base!
  const plan = simulatePlan(input, rows, funding, base, assets, cov, rules, coverage)
  if (!plan)
    return <div className="kc-gate-missing" role="status">{t`需要同币种、未归档的模拟账户和完整的组合估值`}</div>
  const isolated = copyPlan(input, plan, base, rules.feeBp)
  const unit = input.target.currency
  const accountFees = plan.accounts.some((w) => !w.account.paper)
  const reason = {
    funding: t`可用资金缺失或已失效`,
    quantity: t`部分交易受限`,
    locked: t`锁定项偏离`,
    limit: t`单项超限`,
    turnover: t`换手超限`,
    tracking: t`跟踪误差超限`,
    reserve: t`预留现金不足`,
  }
  const issues = {
    cash: t`现金不足`,
    account: t`无可用账户`,
    opposite: t`有反向挂单`,
    quantity: t`未达申报量`,
    unit: t`缺交易规格`,
    limit: t`触及涨跌停`,
    coverage: t`卖出未足额`,
    settlement: t`可卖受限`,
    stale: t`持仓或行情待核对`,
  }
  const failed = (Object.keys(reason) as (keyof typeof reason)[]).filter((key) => plan.failures[key])
  return (
    <>
      <div className="kc-cost-chips">
        <Button size="sm" aria-pressed={fitMode} onClick={() => setFitMode(!fitMode)}>{t`联立整手约束`}</Button>
        {t`卖出成交上限`}
        <NumberInput
          size="sm"
          label={t`卖出成交上限`}
          width={93}
          value={coverage}
          min={0}
          max={100}
          step={5}
          unit="%"
          onValue={setCoverage}
        />
        <Button size="sm" disabled={!isolated} onClick={() => setCopy(isolated)}>{t`隔离撮合`}</Button>
        {!isolated && <span>{t`需要可分配的模拟委托和独立账户映射`}</span>}
        <Button size="sm" aria-pressed={showRisk} onClick={() => setShowRisk(!showRisk)}>{t`核对模拟后风险`}</Button>
      </div>
      <div className="kc-cost-note">
        {t`只在本页模拟。含在途持仓作为起点，先卖后买，每户仅使用本户可用款与模拟卖出净额。纸盘按吃单费率和账户滑点计费，不写入台账或草稿。`}
        {accountFees && t`交易所模拟账户按现价与假设单边成本 ${rules.feeBp} bp 估算。`}
      </div>
      {fitMode && !fitted && (
        <div className="kc-gate-missing">{t`未找到联合整手解，以下核对按连续权重逐项取整的缺口`}</div>
      )}
      <div role="status" aria-label={t`模拟再平衡核对`} className={failed.length ? 'kc-gate-missing' : 'kc-cost-chips'}>
        {failed.length ? failed.map((key) => reason[key]).join(' · ') : t`模拟后满足当前约束`}
        {' · '}
        {t`模拟后可用 / 应留现金`} {plan.remaining?.toFormat(2) ?? '—'} / {plan.reserve.toFormat(2)} {unit}
      </div>
      <StatStrip
        label={t`模拟成交后`}
        items={[
          { id: 'plan-count', label: t`模拟成交笔数`, value: String(plan.orders.length) },
          { id: 'plan-cost', label: t`费用与滑点`, value: plan.cost.toFormat(2) + ' ' + unit },
          { id: 'plan-turnover', label: t`双向换手`, value: pct(plan.turnover) },
          { id: 'plan-tracking', label: t`日跟踪误差`, value: (plan.risk.tracking * 10000).toFixed(3) + ' bp' },
        ]}
      />
      {showRisk ? (
        <PortfolioRisk
          periods={periods}
          symbols={symbols}
          series={series}
          cov={cov}
          inspect={inspect}
          current={assets.map((a) => a.current)}
          goal={assets.map((a) => a.goal)}
          proposal={weights}
          rounded={plan.weights}
          simulated
        />
      ) : (
        <>
          <ListTable
            label={t`分账户模拟资金`}
            rows={plan.accounts}
            rowId={(w) => w.account.id}
            columns={[
              { id: 'account', label: t`账户`, width: 148, cell: (w) => w.account.name },
              {
                id: 'open',
                label: t`可用` + ' · ' + unit,
                width: 118,
                align: 'end',
                cell: (w) => (w.cash === null ? '—' : w.opening?.toFormat(2)),
              },
              { id: 'sale', label: t`卖出成交额`, width: 104, align: 'end', cell: (w) => w.sold.toFormat(2) },
              { id: 'buy', label: t`买入成交额`, width: 104, align: 'end', cell: (w) => w.bought.toFormat(2) },
              { id: 'fee', label: t`手续费`, width: 92, align: 'end', cell: (w) => w.fee.toFormat(2) },
              { id: 'slip', label: t`滑点损失`, width: 92, align: 'end', cell: (w) => w.slip.toFormat(2) },
              {
                id: 'close',
                label: t`模拟后可用`,
                width: 126,
                align: 'end',
                cell: (w) => w.cash?.toFormat(2) ?? t`缺资金快照`,
              },
            ]}
          />
          {!!plan.orders.length && (
            <ListTable
              label={t`模拟成交顺序`}
              rows={plan.orders}
              rowId={(r) => JSON.stringify([r.accountId, r.instrument])}
              columns={[
                { id: 'account', label: t`账户`, width: 119, cell: (r) => r.name },
                {
                  id: 'instrument',
                  label: t`品种`,
                  width: 128,
                  cell: (r) => (
                    <Button size="sm" onClick={() => inspect(r.instrument)}>
                      {r.instrument}
                    </Button>
                  ),
                },
                { id: 'pending', label: t`在途净量`, width: 85, align: 'end', cell: (r) => r.pending.toFixed() },
                {
                  id: 'sell',
                  label: t`挂卖占用 / 可卖`,
                  width: 126,
                  align: 'end',
                  cell: (r) => r.reserved.toFixed() + ' / ' + r.available.toFixed(),
                },
                {
                  id: 'qty',
                  label: t`模拟成交量`,
                  width: 104,
                  cell: (r) => (r.side === 'sell' ? t`卖` : t`买`) + ' ' + r.qty.toFixed(),
                },
                { id: 'price', label: t`模拟成交价`, width: 103, align: 'end', cell: (r) => r.price.toFixed() },
                { id: 'slip', label: t`滑点金额`, width: 105, align: 'end', cell: (r) => r.slip.toFormat(2) },
                { id: 'fee', label: t`手续费`, width: 85, align: 'end', cell: (r) => r.fee.toFormat(2) },
                { id: 'cash', label: t`本笔后可用`, width: 116, align: 'end', cell: (r) => r.after.toFormat(2) },
              ]}
            />
          )}
          <ListTable
            label={t`模拟后权重与缺口`}
            rows={plan.entries}
            rowId={(e) => e.row.instrument}
            columns={[
              {
                id: 'symbol',
                label: t`品种`,
                width: 148,
                cell: (e) => (
                  <Button size="sm" onClick={() => inspect(e.row.instrument)}>
                    {e.row.instrument}
                  </Button>
                ),
              },
              {
                id: 'before',
                label: t`调仓前权重`,
                width: 105,
                align: 'end',
                cell: (e) => pct(assets[symbols.indexOf(e.row.instrument)].current),
              },
              {
                id: 'projected',
                label: t`含在途权重`,
                width: 105,
                align: 'end',
                cell: (e) => pct(e.row.projectedWeight),
              },
              { id: 'position', label: t`含在途数量`, width: 103, align: 'end', cell: (e) => e.row.projected },
              {
                id: 'locked',
                label: t`挂卖占用 / 可卖`,
                width: 126,
                align: 'end',
                cell: (e) => e.reserved.toFixed() + ' / ' + e.sellable.toFixed(),
              },
              { id: 'traded', label: t`模拟净成交`, width: 103, align: 'end', cell: (e) => e.filled.toFixed() },
              { id: 'cap', label: t`单项限额余量`, width: 109, align: 'end', cell: (e) => pct(rules.limit - e.weight) },
              { id: 'after', label: t`模拟后权重`, width: 102, align: 'end', cell: (e) => pct(e.weight) },
              {
                id: 'drift',
                label: t`偏离目标`,
                width: 97,
                align: 'end',
                cell: (e) => pct(e.weight - assets[symbols.indexOf(e.row.instrument)].goal),
              },
              {
                id: 'why',
                label: t`主要限制`,
                width: 193,
                cell: (e) => [...e.issues].map((key) => issues[key]).join(' · ') || '—',
              },
            ]}
          />
        </>
      )}
    </>
  )
}
