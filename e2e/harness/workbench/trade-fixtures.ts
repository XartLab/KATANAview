// SPDX-License-Identifier: AGPL-3.0-only
// 图上下单两页的夹具：K 线是模拟行情的纯函数算的（时间固定），委托与持仓是手写的台账行，只在工作台里用。
import {
  BRACKET_TAG,
  legComment,
  PROTECTION_TAG,
  type ExitLegName,
  type InstrumentSpec,
  type Order,
  type OrderType,
  type PositionRow,
  type Side,
} from '@katanaview/ledger'
import { simBars } from '@katanaview/market/sim'
import { FIXED_NOW, MAIN } from './fixtures'

export const SYMBOL = MAIN.ref
export const BARS = simBars(MAIN, 'M5', { limit: 160, now: FIXED_NOW })
export const LAST = BARS.at(-1)!.close
export const TICK = 10 ** -MAIN.precision
/** 离最新价 n 格（一格是最新价的千分之一），对齐到最小价位。 */
export const STEP = Math.round(LAST / 1000)
export const away = (steps: number) => Number((LAST + steps * STEP).toFixed(MAIN.precision))
/** 图上的价格范围：委托、止盈止损都在里面。 */
export const RANGE = { low: away(-40), high: away(36) }
export const ACCOUNT = 'wb-paper'

const BASE = { rev: 1, deletedAt: null, accountId: ACCOUNT, instrument: SYMBOL, tif: 'gtc', state: 'working' as const }

export function fixtureOrder(id: string, side: Side, type: OrderType, price: number, comment = ''): Order {
  const text = price.toFixed(MAIN.precision)
  const stopText = (side === 'buy' ? price + STEP * 3 : price - STEP * 3).toFixed(MAIN.precision)
  return {
    ...BASE,
    id,
    side,
    type,
    qty: '0.5',
    price: type === 'stop' ? null : text,
    stopPrice: type === 'stop' ? text : type === 'stop_limit' ? stopText : null,
    filledQty: '0',
    avgPrice: null,
    createdAt: FIXED_NOW,
    endedAt: null,
    exchangeOrderId: null,
    comment,
  } as Order
}

export const legOrder = (leg: ExitLegName, held: number, price: number) =>
  fixtureOrder(
    `wb-${leg}`,
    held > 0 ? 'sell' : 'buy',
    leg === 'takeProfit' ? 'limit' : 'stop',
    price,
    legComment(PROTECTION_TAG, leg),
  )

/** 挂在入场单 entry 上的止盈止损（括号单的腿）：方向与入场相反，委托号记成 bracket:<入场单>。 */
export const bracketOrder = (entry: Order, leg: ExitLegName, price: number): Order => ({
  ...fixtureOrder(
    `wb-bracket-${leg}`,
    entry.side === 'buy' ? 'sell' : 'buy',
    leg === 'takeProfit' ? 'limit' : 'stop',
    price,
    legComment(BRACKET_TAG, leg),
  ),
  qty: entry.qty,
  exchangeOrderId: `bracket:${entry.id}`,
  parentId: entry.id,
})

export const positionRow = (qty: number, avgPrice: number): PositionRow => ({
  accountId: ACCOUNT,
  instrument: SYMBOL,
  leg: 'net',
  qty: String(qty),
  avgPrice: avgPrice.toFixed(MAIN.precision),
  lots: [],
  realizedPnl: [],
  fees: [],
})

/** 模拟网关：等 latency 毫秒，按 accept 回答。 */
export const answerLater = (latency: number, accept: boolean) =>
  new Promise<{ ok: boolean }>((resolve) => setTimeout(() => resolve({ ok: accept }), latency))

export const SPEC: InstrumentSpec = {
  rev: 1,
  deletedAt: null,
  ref: SYMBOL,
  kind: 'linear',
  base: 'SIM1',
  quote: 'USDT',
  tickSize: String(TICK),
  contractSize: '1',
  qtyStep: '0.001',
  allowShort: true,
}
