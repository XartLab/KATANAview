// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec, paperRouteCheck, type Ledger, type Order, type Trade } from '@katanaview/ledger'
import type { PaperRouteQuote } from '@katanaview/market/wire/trading'
import { Button } from '../../ui/Button'
import { SearchSelect } from '../../ui/SearchSelect'
import { ListTable } from '../kit/table/ListTable'
import { useLedgerRead } from '../ledger-tables/use-ledger'

export type SubmittedRoute = { ticket: PaperRouteQuote; ids: readonly string[] }

// 从已入账的模拟委托归集同一条路由的所有腿，独立于台账表格的分页。
function readRoutes(ledger: Ledger) {
  const orders = (ledger.queryAll({ kind: 'orders', order: 'desc' }) as Order[]).filter((row) =>
    /^SOR [a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(row.comment),
  )
  const ids = new Set(orders.map((o) => o.id))
  const trades =
    ids.size === 0
      ? []
      : (ledger.queryAll({ kind: 'trades', order: 'desc' }) as Trade[]).filter(
          (r) => r.kind === 'fill' && r.orderId && ids.has(r.orderId),
        )
  return { orders, trades }
}

export function RouteReceipts({
  instrument,
  accounts,
  submitted,
}: {
  instrument: string
  accounts: ReadonlyMap<string, string>
  submitted: ReadonlyMap<string, SubmittedRoute>
}) {
  const { t } = useLingui()
  const { orders, trades } = useLedgerRead(readRoutes)
  const [picked, setPicked] = useState<string>()
  const [filter, setFilter] = useState<string>()
  const recent = orders.filter((o) => accounts.has(o.accountId) && o.instrument === instrument)
  const newest = [...submitted.keys()].reverse()
  const history = [...new Set(newest.concat(recent.map((r) => r.comment.slice(4))))]
  const reference = picked && history.includes(picked) ? picked : history[0]
  if (!reference) return null
  const ack = submitted.get(reference)
  const ids = ack?.ids.length
    ? new Set(ack.ids)
    : new Set(orders.filter((o) => accounts.has(o.accountId) && o.comment === 'SOR ' + reference).map((o) => o.id))
  const receipts = trades.filter((r) => r.orderId && ids.has(r.orderId) && accounts.has(r.accountId))
  const check = ack && paperRouteCheck(ack.ticket, ack.ids, receipts)
  const issueText = {
    pending: t`等待成交回报`,
    identity: t`成交归属不符`,
    currency: t`费用币种不符`,
    quantity: t`数量不符`,
    cost: t`金额不符`,
  }
  const label = (id: string) => accounts.get(id) ?? id
  return (
    <>
      {history.length > 1 && (
        <div className="kc-book-tools">
          <SearchSelect
            label={t`历史路由回报`}
            value={reference}
            onValue={(id) => {
              setPicked(id)
              setFilter(undefined)
            }}
            options={history.map((id) => ({ id, text: id }))}
            placeholder={t`选择路由`}
            searchPlaceholder={t`搜索路由号`}
            empty={t`没有匹配的路由`}
            width={250}
          />
        </div>
      )}
      {check ? (
        <>
          <ListTable
            label={t`报价与入账核对`}
            rows={check}
            rowId={(r) => r.id}
            columns={[
              {
                id: 'status',
                label: t`核对`,
                width: 118,
                cell: (r) => (
                  <Button
                    size="sm"
                    aria-pressed={filter === r.id}
                    onClick={() => setFilter(filter === r.id ? undefined : r.id)}
                  >
                    {r.issue ? issueText[r.issue] : t`已核平`}
                  </Button>
                ),
              },
              { id: 'account', label: t`场所`, width: 128, cell: (r) => label(r.leg.account) },
              { id: 'instrument', label: t`品种`, width: 142, cell: (r) => r.leg.instrument },
              { id: 'side', label: t`方向`, width: 66, cell: (r) => (r.side === 'buy' ? t`买入` : t`卖出`) },
              {
                id: 'qty',
                label: t`报价量 / 入账量`,
                width: 146,
                cell: (r) => r.leg.qty + ' / ' + (r.qty?.toFixed() ?? '—'),
              },
              { id: 'price', label: t`报价`, width: 88, cell: (r) => r.leg.price },
              { id: 'priceCost', label: t`价格多付`, width: 95, cell: (r) => r.priceCost?.toFixed() ?? '—' },
              {
                id: 'fees',
                label: t`报价费用 / 实收`,
                width: 157,
                cell: (r) => r.leg.fee + ' / ' + (r.fees?.toFixed() ?? '—'),
              },
              { id: 'feeCost', label: t`费用多付`, width: 95, cell: (r) => r.feeCost?.toFixed() ?? '—' },
              { id: 'order', label: t`委托号`, width: 234, cell: (r) => r.id },
            ]}
          />
          <div className="kc-book-tools">
            {t`金额按报价币计，负数为节省`} · {ack?.ticket.quote}
            {filter && <Button size="sm" onClick={() => setFilter(undefined)}>{t`全部回报`}</Button>}
          </div>
        </>
      ) : (
        <p role="status">{t`缺原报价或委托号，仅列已收回报`}</p>
      )}
      {!!receipts.length && (
        <ListTable
          label={t`路由成交回报`}
          rows={filter ? receipts.filter((r) => r.orderId === filter) : receipts}
          rowId={(r) => r.id}
          columns={[
            { id: 'account', label: t`场所`, width: 120, cell: (r) => label(r.accountId) },
            { id: 'instrument', label: t`品种`, width: 140, cell: (r) => r.instrument },
            { id: 'side', label: t`方向`, width: 60, cell: (r) => (r.side === 'buy' ? t`买入` : t`卖出`) },
            { id: 'price', label: t`成交价`, width: 80, cell: (r) => r.price },
            { id: 'qty', label: t`成交量`, width: 75, cell: (r) => r.qty },
            {
              id: 'fee',
              label: t`实收费用`,
              width: 110,
              cell: (r) => r.fees.map((f) => dec(f.amount).toFixed() + ' ' + f.currency).join(' + ') || '0',
            },
            { id: 'id', label: t`成交号`, width: 230, cell: (r) => r.id },
          ]}
        />
      )}
    </>
  )
}
