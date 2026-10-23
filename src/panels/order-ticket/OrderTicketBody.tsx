// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { appDefaultQty } from '../../execution/replay-port'
import type { OrderType } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import { formatAmount } from '../ledger-tables/journal-view'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { useTrading } from '../kit/use-trading'
import { FormMessage } from '../ledger-tables/FormMessage'
import { FormRow } from '../ledger-tables/FormRow'
import { instrumentCode } from '../ledger-tables/ledger-view'
import {
  describeRequest,
  isOrderType,
  needsPrice,
  needsStop,
  ORDER_TYPES,
  ticketRequest,
  type TicketDraft,
} from '../kit/order-ticket-model'
import '../../styles/replay-trading.css'
import { EstimateBadge } from '../kit/EstimateBadge'

// 下单面板（#253，照 TradingView 的下单面板，2026-10-11 读自帮助中心 support/solutions/43000691889）：
// 订单类型 市价 / 限价 / 止损 / 止损限价，数量默认 1（外汇 1000），可以随入场单设止盈止损；买、卖两个按钮。
// 只在回放交易里能下单：账户是回放账户，所有订单经 Execution Gateway（host.execution.place，唯一入口，决策记录 0016），
// 面板不写台账的订单和成交。类型和数量存成面板设置（下次打开还在）；价格、止盈止损只在这次表单里。
// 买卖按钮上的价是回放到的最新价（只读参考，成交价由撮合定）。按 K 线估算的回放账户在买卖按钮上面那行标「按 K 线估算」（决策记录 0032）。TradingView 下单面板的其余细节（保证金、手数换算）：待核对。

type Prices = Pick<TicketDraft, 'price' | 'stopPrice' | 'takeProfit' | 'stopLoss'>
const BLANK: Prices = { price: '', stopPrice: '', takeProfit: '', stopLoss: '' }

export function OrderTicketBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const trading = useTrading(host)
  const [prices, setPrices] = useState<Prices>(BLANK)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const account = trading.account
  const instrument = account?.replay?.instrument ?? null
  if (!account || !instrument)
    return (
      <PanelState tag="不能下单" title={trading.replaying ? '还没有回放账户' : '没有在回放'}>
        <p>
          {trading.replaying
            ? '先在「回放交易」面板里设好初始资金和佣金，点「开始回放交易」。'
            : '下单只在回放交易里可用：在图表上开始回放，再到「回放交易」面板开始。'}
        </p>
      </PanelState>
    )

  const type: OrderType = isOrderType(ctx.settings.type) ? ctx.settings.type : 'market'
  const typed = typeof ctx.settings.qty === 'string' ? ctx.settings.qty : ''
  const fallbackQty = appDefaultQty(instrument)
  const set = (key: keyof Prices) => (event: { target: { value: string } }) =>
    setPrices((current) => ({ ...current, [key]: event.target.value }))
  const submit = (side: 'buy' | 'sell') => {
    const request = ticketRequest(account.id, instrument, {
      side,
      type,
      qty: typed.trim() === '' ? fallbackQty : typed,
      ...prices,
    })
    if (typeof request === 'string') return setMessage({ text: request, bad: true })
    const result = host.execution.place(request, 'ui')
    setMessage(
      result.ok ? { text: `已提交：${describeRequest(request)}`, bad: false } : { text: result.message, bad: true },
    )
  }
  const last = trading.last === null ? '—' : formatAmount(trading.last)
  const field = (label: string, key: keyof Prices, hint?: string) => (
    <FormRow label={label} hint={hint}>
      <TextInput
        inputMode="decimal"
        aria-label={label}
        placeholder={trading.last ?? ''}
        value={prices[key]}
        onChange={set(key)}
      />
    </FormRow>
  )
  return (
    <div className="kc-ot">
      <p className="kc-rt-note">
        {instrumentCode(instrument)} · 最新价 <b>{last}</b> · {account.name}
        {account.replay?.fidelity === 'bar' && (
          <>
            {' '}
            <EstimateBadge />
          </>
        )}
        {trading.locked && <span className="is-down"> · 交易已锁定，不能下单</span>}
      </p>
      <div className="kc-ot-type">
        <Segmented
          label="订单类型"
          value={type}
          options={ORDER_TYPES}
          onValue={(value) => ctx.dispatch({ type: 'set', key: 'type', value })}
        />
      </div>
      <div className="kc-lt-form">
        <FormRow label="数量" hint={`默认 ${fallbackQty}`}>
          <TextInput
            inputMode="decimal"
            aria-label="数量"
            placeholder={fallbackQty}
            value={typed}
            onChange={(event) => ctx.dispatch({ type: 'set', key: 'qty', value: event.target.value })}
          />
        </FormRow>
        {needsPrice(type) && field('限价', 'price')}
        {needsStop(type) && field('触发价', 'stopPrice')}
        {field('止盈', 'takeProfit', '可不填；入场单成交后挂出')}
        {field('止损', 'stopLoss', '可不填；和止盈二选一成交')}
      </div>
      <div className="kc-ot-actions">
        <Button variant="danger" onClick={() => submit('sell')}>
          卖 · {last}
        </Button>
        <Button variant="primary" onClick={() => submit('buy')}>
          买 · {last}
        </Button>
      </div>
      <FormMessage text={message?.text ?? null} bad={message?.bad} />
    </div>
  )
}
