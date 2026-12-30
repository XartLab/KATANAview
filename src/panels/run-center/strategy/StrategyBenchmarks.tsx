// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { feeItemsText } from '../../ledger-tables/ledger-view'
import type { CostStats } from './execution-cost'
import type { ExecutionSample } from './interval-cost'
import { compareBenchmarks } from './strategy-benchmarks'
import type { useExecutionPrices } from './use-strategy-benchmarks'
import { useCostBasisLabels } from './use-cost-exclusions'

type Props = {
  samples: ExecutionSample[]
  prices: ReturnType<typeof useExecutionPrices>['prices']
  current?: string
  select: (row: ExecutionSample['row']) => void
}

function Numbers({ stats }: { stats: CostStats }) {
  return (
    <>
      <td>{dec(stats.slippage).toFormat(2)}</td>
      <td>{dec(stats.bps).toFormat(2)}</td>
      <td>{dec(stats.fee).toFormat(2)}</td>
      <td>{dec(stats.cost).toFormat(2)}</td>
    </>
  )
}

export function StrategyBenchmarks({ samples, prices, current, select }: Props) {
  const { t } = useLingui()
  const labels = useCostBasisLabels()
  const [basis, setBasis] = useState<'recorded' | 'vwap' | 'twap'>('vwap')
  const { pending, retry, lookup } = prices
  const entries = samples.map((sample) => ({ sample, value: lookup(sample.window) }))
  const { groups, missing } = compareBenchmarks(entries, basis)
  const why = {
    quantity: t`成交量不符`,
    identity: t`成交编号冲突`,
    limit: t`成交超出限价`,
    ambiguous: t`改价顺序不明`,
    empty: t`未成交`,
    window: t`成交与委托不符`,
    spec: t`缺适用合约规格`,
    invalid: t`缺母单、时段或限价记录`,
    incomplete: t`筛选未包含母单`,
    running: t`仍在执行`,
    pending: t`正在读取逐笔`,
    failed: t`逐笔读取失败`,
    offline: t`缺存档且行情离线`,
    duration: t`超过七天`,
    unsupported: t`未提供历史逐笔`,
    coverage: t`逐笔覆盖不全`,
    emptyMarket: t`区间内无逐笔`,
    limitOnly: t`限价内无成交`,
    tooMany: t`超出逐笔读取上限`,
    noDuration: t`缺持续时间`,
    inconsistent: t`基准缺失或不一致`,
  }
  const open = ({ row }: ExecutionSample) => (
    <td>
      <Button size="sm" onClick={() => select(row)}>
        {row.order.clientOrderId}
      </Button>
      <div className="kc-cost-note">{row.order.instrumentId}</div>
    </td>
  )
  const n = samples.length - missing.length
  const total = samples.length
  return (
    <>
      <div className="kc-cost-chips">
        <Segmented
          size="sm"
          label={t`策略对照价`}
          value={basis}
          options={[
            ['recorded', t`原始基准`],
            ['vwap', t`区间均价 · 按量`],
            ['twap', t`区间均价 · 按时`],
          ]}
          onValue={(value) => {
            if (value === 'recorded' || value === 'vwap' || value === 'twap') setBasis(value)
          }}
        />
        <span role="status">{t`已计入 ${n}/${total} 单`}</span>
        {!pending && missing.some(({ issue }) => ['failed', 'offline', 'coverage'].includes(issue)) && (
          <Button size="sm" onClick={retry}>{t`重试行情`}</Button>
        )}
      </div>
      <div className="kc-exec-scroll kc-order-list">
        <table aria-label={t`策略基准对照`}>
          <thead>
            <tr>
              <th>{t`委托 / 基准`}</th>
              <th>{t`滑点金额`}</th>
              <th>{t`滑点`} · bp</th>
              <th>{t`手续费`}</th>
              <th>{t`损耗`}</th>
            </tr>
          </thead>
          {groups.map(({ currency, basis: label, items, stats }) => (
            <tbody key={JSON.stringify([currency, label])}>
              <tr data-total="">
                <th scope="row">
                  {labels[label]} · {currency} · {items.length} {t`单`}
                </th>
                <Numbers stats={stats} />
              </tr>
              {!!stats.otherFees.length && (
                <tr>
                  <td colSpan={5}>
                    {t`异币手续费单列`} · {feeItemsText(stats.otherFees)}
                  </td>
                </tr>
              )}
              {items.map(({ sample, section }) => (
                <tr key={sample.row.key} data-selected={current === sample.row.key}>
                  {open(sample)}
                  <Numbers stats={section.stats} />
                </tr>
              ))}
            </tbody>
          ))}
          {!!missing.length && (
            <tbody>
              <tr>
                <th colSpan={5} scope="rowgroup">
                  {t`未计入`} · {missing.length}
                </th>
              </tr>
              {missing.map(({ sample, issue }, i) => (
                <tr key={JSON.stringify([sample.row.key, i])} data-selected={current === sample.row.key}>
                  {open(sample)}
                  <td colSpan={4}>{why[issue]}</td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
        {!total && <p>{t`当前筛选没有订单`}</p>}
      </div>
      <span className="kc-cost-note">{t`按已结束母单和独立单的完整执行期计算，每笔成交只算一次。正数多付，负数节省。基点按基准金额加权。`}</span>
    </>
  )
}
