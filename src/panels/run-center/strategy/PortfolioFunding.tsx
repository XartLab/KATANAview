// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { parseDec, type BookInput, type BookLeaf, type Dec } from '@katanaview/ledger'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import { Select } from '../../../ui/Select'
import { StatStrip } from '../../../ui/StatStrip'
import { ListTable } from '../../kit/table/ListTable'
import { orderOwner, ownerText, readIntentStrategies } from '../../ledger-tables/attribution'
import { ORDER_TYPE_NAMES } from '../../ledger-tables/ledger-view'
import { sellableNow } from '../../ledger-tables/position-book'
import { useLedgerRead } from '../../ledger-tables/use-ledger'
import { fundingBreakdown, remainingOrder } from './portfolio-capital'

const show = (v: Dec | null) => v?.toFormat(2) ?? '—'
export function PortfolioFunding({
  account,
  margin,
  leaves,
  input,
}: {
  account: string
  margin?: AccountMarginView | null
  leaves: BookLeaf[]
  input: BookInput
}) {
  const { t, i18n } = useLingui()
  const [picked, setPicked] = useState('')
  const strategies = useLedgerRead(readIntentStrategies)
  const balances = margin && fundingBreakdown(margin)
  const orders = input.liveOrders.filter((r) => r.accountId === account)
  const instruments = [
    ...new Set([
      ...leaves.map((l) => l.instrument),
      ...orders.map((r) => r.instrument),
      ...(margin?.positions.map((p) => p.ref) ?? []),
    ]),
  ].sort()
  const chosen = instruments.includes(picked) ? picked : ''
  const visible = (instrument: string) => !chosen || chosen === instrument
  const commitments = orders
    .filter((o) => visible(o.instrument))
    .map((order) => ({
      order,
      owner: orderOwner(order, strategies),
      ...remainingOrder(order, input.specs.get(order.instrument)),
    }))
  const positions = margin?.positions.filter((p) => visible(p.ref)) ?? []
  const physical = leaves.filter(
    (l) => visible(l.instrument) && ['stock', 'spot'].includes(input.specs.get(l.instrument)?.kind ?? ''),
  )
  return (
    <>
      {balances && margin && (
        <StatStrip
          label={t`账户资金占用核对`}
          items={[
            { id: 'settle', label: t`计价币`, value: margin.currency },
            { id: 'wallet', label: t`余额`, value: show(parseDec(margin.balance)) },
            { id: 'cost', label: t`现货占用成本`, value: show(balances.spot) },
            { id: 'margin', label: t`可抵押权益`, value: show(parseDec(margin.collateral)) },
            { id: 'occupied', label: t`仓位保证金与预留`, value: show(balances.used) },
            {
              id: 'adjustment',
              label: t`可用调整`,
              value: show(balances.adjustment),
              hint: t`网关可用扣除保证金钱包未占用部分，包含全仓浮亏等调整`,
            },
            { id: 'available', label: t`网关可用`, value: show(parseDec(margin.available)) },
          ]}
        />
      )}
      {balances && !balances.ready && (
        <div className="kc-cost-note">
          {t`资金或行情不全，暂停汇总占用`} {margin?.missingPrice.join(' / ')}
        </div>
      )}
      {instruments.length > 0 && (
        <div className="kc-cost-chips">
          <Select
            label={t`占用品种`}
            width={195}
            value={chosen || 'all'}
            options={[['all', t`全部占用品种`], ...instruments.map((s) => [s, s] as const)]}
            onValue={(v) => setPicked(v === 'all' ? '' : v)}
          />
          {t`明细按品种筛选，账户汇总保持不变`}
        </div>
      )}
      {positions.length > 0 && (
        <ListTable
          label={t`逐品种保证金占用`}
          rows={positions}
          rowId={(p, i) => p.ref + String(i)}
          maxHeight={182}
          columns={[
            { id: 'instrument', label: t`品种`, width: 154, cell: (p) => p.ref },
            { id: 'mode', label: t`模式`, width: 82, cell: (p) => (p.mode === 'isolated' ? t`逐仓` : t`全仓`) },
            { id: 'lev', label: t`杠杆`, width: 76, cell: (p) => p.leverage + '×' },
            { id: 'qty', label: t`数量`, width: 101, cell: (p) => p.qty },
            { id: 'mark', label: t`估值价`, width: 100, cell: (p) => p.mark ?? '—' },
            { id: 'im', label: t`初始保证金`, width: 117, cell: (p) => show(parseDec(p.initialMargin)) },
            { id: 'mm', label: t`维持保证金`, width: 112, cell: (p) => show(parseDec(p.maintenanceMargin)) },
            {
              id: 'distance',
              label: t`距强平`,
              width: 98,
              cell: (p) =>
                p.priceStoppedAt !== null ? t`行情已停` : p.distancePercent === null ? '—' : p.distancePercent + '%',
            },
          ]}
        />
      )}
      {physical.length > 0 && (
        <ListTable
          label={t`持仓可卖与交收占用`}
          rows={physical}
          rowId={(p) => p.id}
          maxHeight={182}
          columns={[
            { id: 'symbol', label: t`品种`, width: 151, cell: (p) => p.instrument },
            { id: 'held', label: t`持仓`, width: 103, cell: (p) => p.qty },
            { id: 'locked', label: t`交收锁定`, width: 105, cell: (p) => p.t1Locked },
            { id: 'reserved', label: t`挂卖占用`, width: 108, cell: (p) => p.reserved },
            {
              id: 'free',
              label: t`当前可卖`,
              width: 109,
              cell: (p) => (parseDec(p.qty)?.gte(0) ? (sellableNow(p) ?? '—') : '—'),
            },
            { id: 'pending', label: t`在途净量`, width: 108, cell: (p) => p.inflight },
          ]}
        />
      )}
      {commitments.length > 0 && (
        <>
          <div className="kc-cost-note">{t`按未成交数量和委托价列名义金额。冻结额取账户回报，互撤委托不累加。`}</div>
          <ListTable
            label={t`在途委托与剩余敞口`}
            rows={commitments}
            rowId={(r) => r.order.id}
            maxHeight={206}
            columns={[
              { id: 'order', label: t`委托编号`, width: 157, cell: (r) => r.order.id },
              { id: 'instrument', label: t`品种`, width: 146, cell: (r) => r.order.instrument },
              {
                id: 'owner',
                label: t`来源`,
                width: 135,
                cell: (r) => (r.owner.kind === 'unknown' ? t`未归属` : ownerText(r.owner)),
              },
              { id: 'side', label: t`方向`, width: 66, cell: (r) => (r.order.side === 'buy' ? t`买入` : t`卖出`) },
              { id: 'type', label: t`类型`, width: 94, cell: (r) => i18n._(ORDER_TYPE_NAMES[r.order.type]) },
              { id: 'filled', label: t`已成交`, width: 93, cell: (r) => r.order.filledQty },
              { id: 'open', label: t`剩余数量`, width: 101, cell: (r) => r.remaining?.toFixed() ?? '—' },
              { id: 'price', label: t`委托价`, width: 93, cell: (r) => r.order.price ?? '—' },
              {
                id: 'amount',
                label: t`剩余名义金额`,
                width: 142,
                cell: (r) => (r.nominal ? show(r.nominal) + ' ' + r.currency : '—'),
              },
              { id: 'oco', label: t`互撤组`, width: 112, cell: (r) => r.order.ocoGroupId ?? '—' },
            ]}
          />
        </>
      )}
      {!positions.length && !physical.length && !commitments.length && (
        <div className="kc-cost-note">{t`当前没有可核对的仓位占用或在途委托`}</div>
      )}
    </>
  )
}
