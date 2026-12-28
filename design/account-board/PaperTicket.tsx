// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useSelector } from '@tanstack/react-store'
import { Button, Tag, ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import { OrderTicket, type OrderDraft } from '@katana-ui/react/blocks'
import { canon, dec, type Order } from '@katanaview/ledger'
import { BTC_PERP, ETH_PERP } from '@katanaview/ledger/testing'
import { PAPER_DEFAULTS } from '@katanaview/execution'
import { boardPrices, checkResult, type BoardBook } from './book'
import { TICKET_LABELS } from './unused-examples'

export function PaperTicket({ book }: { book: BoardBook }) {
  const { gateway, ledger, accounts, selected } = book
  const id = useSelector(selected, (s) => s.id)
  useSelector(ledger.store, (s) => s.version)
  const locked = useSelector(gateway.store, (s) => s.locked)
  const [ref, setRef] = useState<string>(BTC_PERP.ref)
  const spec = ref === ETH_PERP.ref ? ETH_PERP : BTC_PERP
  const [message, setMessage] = useState({ id: '', ref: '', text: '', order: '' })
  const account = accounts.find((a) => a.id === id)
  const setting = gateway.margin.setting(id, ref)
  const margin = gateway.margin.account(id)
  const price = boardPrices.get(ref)
  if (!account || !setting || !margin || !price) return <p role="status">模拟盘尚未就绪</p>
  const held = ledger
    .derive()
    .positions(id)
    .find((p) => p.instrument === ref && !dec(p.qty).isZero())
  const fees = Number(PAPER_DEFAULTS.crypto.commissionRate)
  const lastOrder = message.id === id && ref === message.ref ? message.order : ''
  const order =
    lastOrder && (ledger.queryAll({ kind: 'orders', account: id }) as Order[]).find((o) => o.id === lastOrder)
  const notify = (text: string, order = '') => setMessage({ id, ref, text, order })
  function submit(draft: OrderDraft) {
    if (selected.state.id !== id || gateway.isLocked() || !setting || !price) return
    try {
      if (!draft.reduceOnly) {
        if (draft.marginMode && draft.marginMode !== setting.mode)
          checkResult(gateway.setMarginMode(id, ref, draft.marginMode, 'ui'))
        if (draft.leverage !== setting.leverage) checkResult(gateway.setLeverage(id, ref, draft.leverage, 'ui'))
      }
      const qty = canon(dec(String(draft.contracts)).times(spec.contractSize))
      const order = checkResult(
        gateway.place(
          {
            account: id,
            instrument: ref,
            side: draft.side,
            type: draft.type,
            qty,
            reduceOnly: draft.reduceOnly,
            ...(draft.price !== undefined ? { price: String(draft.price) } : {}),
            ...(draft.takeProfit !== undefined ? { takeProfit: String(draft.takeProfit) } : {}),
            ...(draft.stopLoss !== undefined ? { stopLoss: String(draft.stopLoss) } : {}),
          },
          'ui',
        ),
      )
      book.print(ref, price, Number(qty))
      notify((draft.side === 'buy' ? '买入 ' : '卖出 ') + qty + ' ' + spec.base, order)
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <div className="board-ticket">
      <div className="board-ticket-bar">
        <Tag>模拟盘 · {account.name}</Tag>
        <ToggleGroup
          aria-label="模拟合约"
          value={ref}
          size="sm"
          onValueChange={(v) => {
            if (v) setRef(v)
          }}
        >
          {[BTC_PERP, ETH_PERP].map((s) => (
            <ToggleGroupItem key={s.ref} value={s.ref}>
              {s.base}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button size="sm" onClick={() => gateway.setLocked(!locked)}>
          {locked ? '解锁模拟盘' : '锁定模拟盘'}
        </Button>
      </div>
      <div className="board-ticket-bar">合成行情 · {price.toLocaleString('en-US')} USDT · 刷新后重置</div>
      <OrderTicket
        key={id + ref}
        instrument={{
          symbol: ref,
          base: spec.base,
          quote: spec.quote,
          contractValue: Number(spec.contractSize),
          lotSize: Number(spec.qtyStep),
          minSize: Number(spec.qtyStep),
          tickSize: Number(spec.tickSize),
          sizeUnit: spec.base,
        }}
        account={{
          available: Number(margin.available ?? 0),
          fees: { open: fees, close: fees },
          maintenanceMarginRate: Number(setting.brackets[0].rate),
          ...(held?.avgPrice
            ? {
                position: {
                  side: dec(held.qty).isPositive() ? 'buy' : 'sell',
                  size: Math.abs(Number(held.qty)),
                  entryPrice: Number(held.avgPrice),
                },
              }
            : {}),
        }}
        market={{ last: price, bid: price, ask: price }}
        maxLeverage={setting.maxLeverage}
        defaultLeverage={setting.leverage}
        marginModes={setting.mode === 'cross' ? ['cross', 'isolated'] : ['isolated', 'cross']}
        defaultSizingMode="quantity"
        defaultAmount={spec.qtyStep}
        labels={{ ...TICKET_LABELS, size: '数量' }}
        locale="zh-CN"
        locked={locked}
        lockedReason="模拟盘已锁定"
        onSubmit={submit}
      />
      <div className="board-ticket-bar" role="status">
        {message.id === id && message.ref === ref && message.text}
        {order && (
          <Tag>
            {
              {
                filled: '已成交',
                working: '已挂单',
                partial: '部分成交',
                canceled: '已撤销',
                rejected: '已拒绝',
                expired: '已过期',
              }[order.state]
            }
          </Tag>
        )}
        {order && (order.state === 'working' || order.state === 'partial') && (
          <Button
            size="sm"
            onClick={() => {
              try {
                checkResult(gateway.cancel(order.id, 'ui'))
              } catch (e) {
                notify(String(e))
              }
            }}
          >
            撤销委托
          </Button>
        )}
      </div>
    </div>
  )
}
