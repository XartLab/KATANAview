// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { StatStrip } from '../../../ui/StatStrip'
import { NumberInput } from '../../../ui/NumberInput'
import { ListTable } from '../../kit/table/ListTable'
import { buildRebalance, type RebalanceInput, type Rebalance } from '../../ledger-tables/rebalance'
import { pct, tradeText } from '../../ledger-tables/rebalance-rows'
import { useManyDayCloses } from '../../ledger-tables/use-day-closes'
import { settleKey } from '../../ledger-tables/nav-view'
import { PortfolioOverview } from './PortfolioOverview'
import { PortfolioRisk } from './PortfolioRisk'
import { PortfolioLots } from './PortfolioLots'
import { PortfolioReplay } from './PortfolioReplay'
import { PortfolioPlan } from './PortfolioPlan'
import type { PlanFunding } from './portfolio-plan'
import { alignedReturns, MIN_RETURNS, checkRounded, solveWeights } from './portfolio-optimizer'

const daily = (x: number) => (x * 100).toFixed(3) + '%'
type Props = {
  funding: PlanFunding
  input: RebalanceInput
  result: Rebalance
  now: number
  inspect: (symbol: string) => void
}

export function PortfolioOptimizer({ funding, input, result, now, inspect }: Props) {
  const { t } = useLingui()
  const { target } = input
  const [detail, setDetail] = useState<'weights' | 'risk' | 'lots' | 'replay' | 'plan'>('weights')
  const [limit, setLimit] = useState(100)
  const [turnover, setTurnover] = useState(200)
  const [risk, setRisk] = useState(50)
  const [feeBp, setFeeBp] = useState(0)
  const [trackingBp, setTrackingBp] = useState<number | null>(null)
  const maxTracking = trackingBp === null ? undefined : trackingBp / 10000
  const symbols = target.items.map((item) => item.instrument)
  const history = useManyDayCloses(symbols, now - 120 * 86400000, now, symbols.map((s) => settleKey(now, s)).join('/'))
  const waiting = symbols.some((s) => {
    const item = history.get(s)
    return item?.state === 'pending' && item.reason === 'loading'
  })
  const prices = symbols.map((s) => {
    const item = history.get(s)
    return item?.state === 'ready' ? item.closes : []
  })
  const { series, periods } = alignedReturns(prices, now)
  const observations = series[0]?.length ?? 0
  const blocked = result.rows.filter((r) =>
    r.inTarget ? r.state !== 'ok' || r.projectedWeight === null || r.targetWeight === null : Number(r.projected) !== 0,
  )
  if (blocked.length || !result.summary.base || !now)
    return (
      <div className="kc-gate-missing">
        {t`需要完整估值，持仓和在途品种都要在目标内`} {blocked.map((r) => r.instrument).join(' · ')}
      </div>
    )
  const bySymbol = new Map(result.rows.map((r) => [r.instrument, r]))
  const assets = symbols.map((instrument) => {
    const row = bySymbol.get(instrument)
    return { current: row?.projectedWeight ?? NaN, goal: row?.targetWeight ?? NaN, locked: !!row?.locked }
  })
  const rules = {
    limit: limit / 100,
    turnover: turnover / 100,
    risk: risk / 100,
    feeBp,
    maxTracking,
  }
  const reason = {
    input: t`请检查权重、持仓方向和约束范围`,
    turnover: t`双向换手上限不足，至少需要`,
    tracking: t`当前约束下，日跟踪误差上限至少需要`,
    limit: t`按单项上限无法分完目标权重，请提高上限`,
    locked: t`锁定权重超过单项上限，请提高上限`,
    history: waiting ? t`读取已收盘行情中` : t`至少需要 ${MIN_RETURNS} 段同期收盘收益，目前有 ${observations} 段`,
    unstable: t`求解未收敛，未生成权重`,
  }
  const controls = (
    <div className="kc-cost-chips">
      {t`单项上限`}
      <NumberInput
        size="sm"
        label={t`单项上限`}
        width={85}
        unit="%"
        value={limit}
        min={0}
        max={100}
        step={1}
        onValue={setLimit}
      />
      {t`双向换手上限`}
      <NumberInput
        size="sm"
        label={t`双向换手上限`}
        width={85}
        unit="%"
        value={turnover}
        min={0}
        max={300}
        step={1}
        onValue={setTurnover}
      />
      {t`降波动权重`}
      <NumberInput
        size="sm"
        label={t`降波动权重`}
        width={85}
        unit="%"
        value={risk}
        min={0}
        max={100}
        step={5}
        onValue={setRisk}
      />
      {t`假设单边成本`}
      <NumberInput
        size="sm"
        label={t`假设单边成本`}
        width={90}
        unit="bp"
        value={feeBp}
        min={0}
        step={0.1}
        onValue={setFeeBp}
      />
      <Button
        size="sm"
        aria-pressed={trackingBp !== null}
        onClick={() => setTrackingBp(trackingBp === null ? 10 : null)}
      >{t`限制日跟踪误差`}</Button>
      {trackingBp !== null && (
        <NumberInput
          size="sm"
          label={t`日跟踪误差上限`}
          width={90}
          unit="bp"
          value={trackingBp}
          min={0}
          step={0.1}
          onValue={setTrackingBp}
        />
      )}
    </div>
  )
  const modes = (
    <div className="kc-cost-chips">
      <Button
        size="sm"
        aria-pressed={detail === 'risk'}
        onClick={() => setDetail(detail === 'risk' ? 'weights' : 'risk')}
      >{t`风险拆分`}</Button>
      <Button
        size="sm"
        aria-pressed={detail === 'lots'}
        onClick={() => setDetail(detail === 'lots' ? 'weights' : 'lots')}
      >{t`整手约束`}</Button>
      <Button
        size="sm"
        aria-pressed={detail === 'replay'}
        onClick={() => setDetail(detail === 'replay' ? 'weights' : 'replay')}
      >{t`样本外回测`}</Button>
      <Button
        size="sm"
        aria-pressed={detail === 'plan'}
        onClick={() => setDetail(detail === 'plan' ? 'weights' : 'plan')}
      >{t`模拟再平衡`}</Button>
    </div>
  )
  if (detail === 'replay')
    return (
      <>
        {controls}
        {modes}
        <PortfolioReplay
          target={target}
          symbols={symbols}
          inspect={inspect}
          assets={assets}
          rules={rules}
          series={series}
          periods={periods}
          prices={prices}
          base={result.summary.base}
          currency={target.currency}
          knownUnits={symbols.every((s) => {
            const spec = input.book.specs.get(s)
            return !!spec && (spec.kind === 'stock' || spec.kind === 'spot') && Number(spec.contractSize) === 1
          })}
        />
      </>
    )
  const solution = solveWeights(assets, series, rules)
  if (solution.issue)
    return (
      <>
        {controls}
        {modes}
        <div role="status" className="kc-gate-missing">
          {reason[solution.issue]}{' '}
          {solution.issue === 'turnover' ? Math.ceil(solution.minimum * 10000) / 100 + '%' : ''}
          {solution.issue === 'tracking' ? Math.ceil(solution.minimum * 100000) / 10 + ' bp' : ''}
        </div>
      </>
    )

  const { weights, after, before, cov } = solution
  if (detail === 'lots')
    return (
      <>
        {controls}
        {modes}
        <PortfolioLots
          input={input}
          original={result}
          assets={assets}
          cov={cov}
          weights={weights}
          rules={rules}
          inspect={inspect}
        />
      </>
    )
  // 在同一批行情与可卖头寸上重新试算，不向目标编辑器或下单通道派发动作。
  const trial = buildRebalance({
    ...input,
    target: {
      ...target,
      items: target.items.map((item, i) =>
        item.locked ? item : { ...item, value: dec(String(weights[i])).times(100).toFixed(10) },
      ),
    },
  })
  if (detail === 'plan')
    return (
      <>
        {controls}
        {modes}
        <PortfolioPlan
          input={input}
          funding={funding}
          original={result}
          trial={trial}
          assets={assets}
          cov={cov}
          periods={periods}
          series={series}
          weights={weights}
          rules={rules}
          inspect={inspect}
        />
      </>
    )
  const byId = new Map(trial.rows.map((r) => [r.instrument, r]))
  const rows = symbols.map((s, i) => ({
    row: byId.get(s)!,
    asset: assets[i],
    weight: weights[i],
    contribution: after.shares[i],
  }))
  const rounded = checkRounded(
    cov,
    assets,
    rows.map(({ row }) => row.afterWeight),
    rules,
  )
  if (!rounded)
    return (
      <>
        {controls}
        {modes}
        <div role="status">{t`试算后权重不全，无法核对约束`}</div>
      </>
    )
  const unfinished = rows.filter(
    ({ row }) =>
      row.trade?.capped ||
      row.trade?.limit ||
      row.noTrade === 'noAvail' ||
      row.noTrade === 'lessThanLot' ||
      (row.afterWeight ?? 0) > limit / 100 + 1e-8,
  )
  return (
    <>
      {controls}
      {modes}
      {maxTracking !== undefined && (
        <>
          <div
            role="status"
            aria-label={t`整手后约束核对`}
            className="kc-cost-note"
            data-continuous-bp={after.tracking * 10000}
            data-rounded-bp={rounded.tracking * 10000}
            data-cap-bp={trackingBp}
            data-over-bp={rounded.excess * 10000}
          >
            {t`整手后日跟踪误差`} {(rounded.tracking * 10000).toFixed(3)} / {trackingBp} bp
            {rounded.excess > 1e-9 && (
              <>
                {' '}
                · {t`超出`} {(rounded.excess * 10000).toFixed(3)} bp
              </>
            )}
            {' · '}
            {t`双向换手`} {pct(rounded.traded)} / {pct(rules.turnover)}
            {rounded.overTurnover && t`换手超限`} · {t`扣费后现金与目标`} {pct(rounded.cash)} /{' '}
            {pct(rounded.cashTarget)}
            {rounded.shortCash && t`现金不足`}
          </div>
          <ListTable
            label={t`整手后跟踪误差归因`}
            rows={rounded.attribution.map((a, i) => ({ ...a, symbol: symbols[i] }))}
            rowId={(r) => r.symbol}
            columns={[
              { id: 'instrument', label: t`品种`, width: 154, cell: (r) => r.symbol },
              { id: 'active', label: t`相对目标偏差`, width: 114, align: 'end', cell: (r) => pct(r.active) },
              {
                id: 'contribution',
                label: t`日跟踪误差贡献`,
                width: 130,
                align: 'end',
                cell: (r) => (
                  <span data-active={r.active} data-marginal={r.marginal} data-contribution-bp={r.contribution * 10000}>
                    {(r.contribution * 10000).toFixed(3)} bp
                  </span>
                ),
              },
              {
                id: 'check',
                label: t`逐项约束`,
                width: 154,
                cell: (r) =>
                  [r.outside ? t`权重超限` : '', r.moved ? t`锁定项偏离` : ''].filter(Boolean).join(' · ') || '—',
              },
            ]}
          />
        </>
      )}
      {rounded.excess > 1e-9 && (
        <div role="status" className="kc-gate-missing">
          {t`按交易规则复算后超出日跟踪误差上限`} · {(rounded.tracking * 10000).toFixed(2)} bp
        </div>
      )}
      {detail === 'risk' ? (
        <PortfolioRisk
          periods={periods}
          symbols={symbols}
          inspect={inspect}
          series={series}
          cov={cov}
          current={assets.map((a) => a.current)}
          goal={assets.map((a) => a.goal)}
          proposal={weights}
          rounded={rows.map((r) => r.row.afterWeight!)}
        />
      ) : (
        <>
          <StatStrip
            label={t`权重试算汇总`}
            items={[
              {
                id: 'vol',
                label: t`日波动率`,
                value: daily(after.volatility),
                hint: t`含在途` + ' ' + daily(before.volatility),
              },
              {
                id: 'tracking',
                label: t`日跟踪误差`,
                value: daily(after.tracking),
                hint: t`按交易规则` + ' ' + daily(rounded.tracking),
              },
              {
                id: 'turnover',
                label: t`双向换手`,
                value: pct(solution.traded),
                hint: t`按交易规则` + ' ' + pct(trial.summary.turnover),
              },
              {
                id: 'cost',
                label: t`假设换手成本`,
                value: feeBp ? solution.costBp.toFixed(2) + ' bp' : t`未计成本`,
                hint: feeBp
                  ? dec(result.summary.base).times(String(solution.costBp)).div(10000).toFormat(2) +
                    ' ' +
                    target.currency
                  : undefined,
              },
            ]}
          />
          <PortfolioOverview
            periods={periods}
            series={series}
            inspect={inspect}
            holdings={rows.map(({ row, asset, weight }) => ({
              symbol: row.instrument,
              actual: bySymbol.get(row.instrument)?.actualWeight ?? null,
              current: asset.current,
              goal: asset.goal,
              rounded: row.afterWeight!,
              proposal: weight,
            }))}
          />
          <div className="kc-cost-note">{t`用 ${observations} 段同期收盘收益试算 20 期风险。降波动权重为零时只跟踪目标，现金和锁定项保持目标比例。结果不写入组合。`}</div>
          {(unfinished.length > 0 || trial.summary.unallocatedRows > 0) && (
            <div role="status" className="kc-gate-missing">
              {t`交易规则或账户分配会限制执行，请核对试算后权重`} {unfinished.map((r) => r.row.instrument).join(' · ')}
            </div>
          )}
          <ListTable
            label={t`约束下的组合权重`}
            rows={rows}
            rowId={(r) => r.row.instrument}
            columns={[
              {
                id: 'asset',
                label: t`品种`,
                width: 155,
                cell: (r) => (
                  <Button size="sm" onClick={() => inspect(r.row.instrument)}>
                    {r.row.instrument}
                  </Button>
                ),
              },
              { id: 'current', label: t`含在途`, width: 76, align: 'end', cell: (r) => pct(r.asset.current) },
              {
                id: 'goal',
                label: t`目标`,
                width: 91,
                align: 'end',
                cell: (r) => (r.asset.locked ? t`锁定` + ' ' : '') + pct(r.asset.goal),
              },
              { id: 'weight', label: t`求解权重`, width: 86, align: 'end', cell: (r) => pct(r.weight) },
              { id: 'risk', label: t`风险贡献`, width: 86, align: 'end', cell: (r) => pct(r.contribution) },
              {
                id: 'trade',
                label: t`调整量`,
                width: 138,
                cell: (r) => tradeText(r.row, target.accountIds.length > 1),
              },
              { id: 'after', label: t`试算后权重`, width: 98, align: 'end', cell: (r) => pct(r.row.afterWeight) },
            ]}
          />
        </>
      )}
    </>
  )
}
