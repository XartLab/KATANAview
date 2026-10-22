// SPDX-License-Identifier: AGPL-3.0-only
import { appDefaultQty } from '../../execution/replay-port'
import type { ExecutionGateway, GatewayResult } from '@katanaview/execution'
import type { OrderType, Side } from '@katanaview/ledger'
import { dragOutLeg, priceText, type TradeLineSpec, type TradeTarget } from './trade-overlay'

// 图上的交易操作（#253）：买卖按钮、「+」菜单与右键菜单下单，拖线改价，✕ 与右键撤单、平仓、反手，从持仓线拖出止盈止损。
// 全部经 Execution Gateway（host.execution，唯一入口，决策记录 0016）；锁、校验、拒绝的原因都由它给，这里只把图上的动作翻成它的调用。

/** 图上要下单的账户与品种（这张图正在回放交易的那一个）。 */
export type TradeScope = { accountId: string; instrument: string }

/** 下单数量：买卖条中间的数量框（设置 orderQty）填了正数就用它，没填（0）用品种的默认数量（1，外汇 1000，照 TradingView）。 */
export function tradeQty(orderQty: unknown, instrument: string): string {
  const typed = typeof orderQty === 'number' ? orderQty : Number(orderQty)
  return Number.isFinite(typed) && typed > 0 ? priceText(typed) : appDefaultQty(instrument)
}

export function placeMarket(execution: ExecutionGateway, scope: TradeScope, side: Side, qty: string): GatewayResult {
  return execution.place({ account: scope.accountId, instrument: scope.instrument, side, type: 'market', qty }, 'ui')
}

/** 「+」菜单、右键菜单里的限价单、止损单：限价挂在 price，止损的触发价是 price。 */
export function placeAt(
  execution: ExecutionGateway,
  scope: TradeScope,
  side: Side,
  type: Extract<OrderType, 'limit' | 'stop'>,
  qty: string,
  price: number,
): GatewayResult {
  return execution.place(
    {
      account: scope.accountId,
      instrument: scope.instrument,
      side,
      type,
      qty,
      ...(type === 'limit' ? { price: priceText(price) } : { stopPrice: priceText(price) }),
    },
    'ui',
  )
}

/** 拖线松手：持仓上的保护单走 setProtection（它会按最新价检查止盈止损在不在对的一边），别的委托改价。 */
export function moveLine(
  execution: ExecutionGateway,
  scope: TradeScope,
  line: TradeLineSpec,
  price: number,
): GatewayResult {
  if (line.target.kind !== 'order') return { ok: false, code: 'invalid', message: '持仓线不能改价' }
  if (line.protection && line.leg)
    return execution.setProtection(scope.accountId, scope.instrument, { [line.leg]: priceText(price) }, 'ui')
  return execution.amend(line.target.orderId, { [line.target.field]: priceText(price) }, 'ui')
}

/** 点 ✕：委托线撤这张委托，持仓线平仓。 */
export function closeLine(execution: ExecutionGateway, scope: TradeScope, target: TradeTarget): GatewayResult {
  return target.kind === 'position'
    ? execution.close(scope.accountId, scope.instrument, 'ui')
    : execution.cancel(target.orderId, 'ui')
}

/** 从持仓线拖出止盈止损，松手在 price：按它在均价的哪一边设止盈或止损。 */
export function dropProtection(
  execution: ExecutionGateway,
  scope: TradeScope,
  heldQty: string,
  entry: number,
  price: number,
): GatewayResult {
  const leg = dragOutLeg(heldQty, entry, price)
  if (leg === null) return { ok: false, code: 'invalid', message: '止盈止损不能正好在开仓均价上' }
  return execution.setProtection(scope.accountId, scope.instrument, { [leg]: priceText(price) }, 'ui')
}
