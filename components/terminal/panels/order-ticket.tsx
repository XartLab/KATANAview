'use client'

import { useMemo, useState } from 'react'
import { fmtChange, fmtPct, fmtPrice, type Quote } from '@/lib/market-data'
import { INITIAL_POSITIONS } from '@/lib/terminal-data'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

export function OrderTicketPanel({
  quote,
  quotes,
  onClose,
}: {
  quote: Quote
  quotes: Quote[]
  onClose?: () => void
}) {
  const [side, setSide] = useState<'buy' | 'sell'>('buy')
  const [qty, setQty] = useState('100')
  const [flash, setFlash] = useState<string | null>(null)

  const priceOf = (sym: string) =>
    quotes.find((q) => q.symbol === sym)?.price

  const positions = useMemo(() => {
    return INITIAL_POSITIONS.map((p) => {
      const last = priceOf(p.symbol) ?? p.avgCost
      const pnl = (last - p.avgCost) * p.qty
      const pnlPct = ((last - p.avgCost) / p.avgCost) * 100
      return { ...p, last, pnl, pnlPct, value: last * p.qty }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotes])

  const totalValue = positions.reduce((a, p) => a + p.value, 0)
  const totalPnl = positions.reduce((a, p) => a + p.pnl, 0)

  const estCost = (Number(qty) || 0) * quote.price

  function submit() {
    setFlash(
      `${side === 'buy' ? '创建草稿' : '模拟成交'}：${qty} ${quote.symbol} @ ${fmtPrice(quote.price)}`,
    )
    setTimeout(() => setFlash(null), 2600)
  }

  function clear() {
    setQty('100')
    setFlash(null)
  }

  return (
    <PanelShell
      icon="swap_horiz"
      title="ORDER TICKET · PAPER DRAFT"
      hint="多资产"
      onClose={onClose}
      bodyClassName="order-body"
    >
      <div className="kd-order-safety-block no-drag" role="note">
        <md-icon aria-hidden="true">block</md-icon>
        <span>Broker: 未连接 · Live Trading Disabled · AI Execution Forbidden</span>
      </div>
      <div className="order-ticket no-drag">
        <div className="order-symbol md-typescale-label-large">
          {quote.symbol}
          <span className="md-typescale-body-small">{fmtPrice(quote.price)}</span>
        </div>
        <div className="order-side">
          <button
            type="button"
            className={`order-side-btn ${side === 'buy' ? 'side-buy-active' : ''}`}
            onClick={() => setSide('buy')}
          >
            多
          </button>
          <button
            type="button"
            className={`order-side-btn ${side === 'sell' ? 'side-sell-active' : ''}`}
            onClick={() => setSide('sell')}
          >
            空
          </button>
        </div>
        <div className="order-qty">
          <label className="md-typescale-label-small" htmlFor="order-qty-input">
            数量
          </label>
          <input
            id="order-qty-input"
            className="order-input md-typescale-body-medium"
            inputMode="numeric"
            value={qty}
            onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ''))}
          />
        </div>
        <div className="order-est md-typescale-label-small">
          预估金额 <b>{fmtPrice(estCost)}</b>
        </div>
        <div className="kd-order-actions">
          <button
            type="button"
            className={`order-submit md-typescale-label-large ${side === 'buy' ? 'submit-buy' : 'submit-sell'}`}
            onClick={submit}
          >
            {side === 'buy' ? '创建草稿' : '模拟成交'}
          </button>
          <button type="button" className="kd-order-clear-btn md-typescale-label-large" onClick={clear}>
            清空
          </button>
        </div>
        {flash && <div className="order-flash md-typescale-label-small">{flash}</div>}
      </div>

      <div className="positions-head md-typescale-label-medium">
        <span>持仓</span>
        <span className={totalPnl >= 0 ? 'value-up' : 'value-down'}>
          总盈亏 {fmtChange(totalPnl)}
        </span>
      </div>
      <div className="positions-scroll">
        <table className="data-table">
          <thead>
            <tr className="md-typescale-label-small">
              <th scope="col">代码</th>
              <th scope="col" className="num">数量</th>
              <th scope="col" className="num">现价</th>
              <th scope="col" className="num">盈亏</th>
            </tr>
          </thead>
          <tbody>
            {positions.map((p) => (
              <tr key={p.symbol}>
                <td>
                  <span className="cell-symbol md-typescale-label-medium">{p.symbol}</span>
                  <span className="cell-name md-typescale-body-small">{p.asset}</span>
                </td>
                <td className="num md-typescale-body-small">{p.qty}</td>
                <td className="num md-typescale-body-small">{fmtPrice(p.last)}</td>
                <td className={`num md-typescale-body-small ${p.pnl >= 0 ? 'value-up' : 'value-down'}`}>
                  <span>{fmtChange(p.pnl)}</span>
                  <span className="cell-pct">{fmtPct(p.pnlPct)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="positions-total md-typescale-label-small">
        总市值 {fmtPrice(totalValue)}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const ORDER_TICKET_SPEC: PanelSpec<'order'> = {
  type: 'order',
  component: OrderTicketPanel,
  meta: {
    label: '交易/持仓',
    icon: 'swap_horiz',
    w: 4,
    h: 10,
    minW: 3,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' },
  },
  commands: ['PORT', 'TRADE'],
  quoteBound: true,
  multiInstance: false,
  settings: [],
}
