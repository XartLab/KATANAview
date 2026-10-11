import { useMemo } from 'react'
import type { Account, Order } from '../../ledger/types'
import { PanelState } from '../kit/PanelState'
import {
  codeOf,
  exchangeOf,
  formatAmount,
  formatDateTime,
  orderDirection,
  orderPrice,
  ORDER_STATE_NAMES,
} from './journal-view'
import { VirtualTable, type TableColumn } from './VirtualTable'

// 委托页（照 ATAS X Trading Journal 的 Orders 页，#232 实测：Account、Instrument、Exchange、Direction、Price、Volume、State、Time、Comment）：
// 台账里的原始委托记录，用来核对。Price 写「限价 / 触发价」，没有的那个写 0（照 ATAS）。台账只记已经发生的事，所以这里只有终态的委托
// （已成交、已撤、拒绝、过期），挂单中的要等适配器接上。委托没有剧本，剧本过滤对这一页不起作用。

export function OrdersPage({ orders, accounts }: { orders: readonly Order[]; accounts: readonly Account[] }) {
  const names = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts])
  const sorted = useMemo(
    () => [...orders].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1)),
    [orders],
  )
  if (sorted.length === 0)
    return (
      <PanelState tag="空" title="没有委托记录">
        <p>
          台账里还没有符合过滤条件的委托。委托跟着成交一起导入（有些交易所的导出只有成交，没有委托），或者由 Agent
          补录。
        </p>
      </PanelState>
    )
  const columns: TableColumn<Order>[] = [
    { id: 'account', label: '账户', width: 96, render: (o) => names.get(o.accountId) ?? '—' },
    { id: 'instrument', label: '品种', width: 120, render: (o) => codeOf(o.instrument) },
    { id: 'exchange', label: '交易所', width: 84, render: (o) => exchangeOf(o.instrument) || '—' },
    {
      id: 'direction',
      label: '方向',
      width: 96,
      render: (o) => <span className={o.side === 'buy' ? 'is-up' : 'is-down'}>{orderDirection(o)}</span>,
    },
    {
      id: 'price',
      label: '价格',
      width: 130,
      align: 'end',
      render: (o) => <span className="kc-jr-num">{orderPrice(o)}</span>,
    },
    {
      id: 'qty',
      label: '数量',
      width: 84,
      align: 'end',
      render: (o) => <span className="kc-jr-num">{formatAmount(o.qty)}</span>,
    },
    { id: 'state', label: '状态', width: 84, render: (o) => ORDER_STATE_NAMES[o.state] },
    {
      id: 'time',
      label: '时间',
      width: 156,
      render: (o) => <span className="kc-jr-num">{formatDateTime(o.createdAt)}</span>,
    },
    { id: 'comment', label: '备注', width: 160, grow: true, render: (o) => o.comment },
  ]
  return (
    <VirtualTable
      label="委托"
      columns={columns}
      rows={sorted}
      rowKey={(o) => o.id}
      rowClass={(o) => (o.state === 'filled' || o.state === 'working' || o.state === 'partial' ? '' : 'is-dim')}
    />
  )
}
