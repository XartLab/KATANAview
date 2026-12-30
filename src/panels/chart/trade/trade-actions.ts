// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { ExecutionClient, ExecutionResult } from '../../../execution/client'
import { defaultQty } from '../../kit/order/order-qty'
import { dec, type ExitLegName, type OrderType, type Side } from '@katanaview/ledger'
import { dragOutLeg, priceText, type TradeLineSpec, type TradeTarget } from './trade-overlay'

// 图上的交易操作（#253）：买卖按钮、「+」菜单与右键菜单下单，拖线改价，✕ 与右键撤单、平仓、反手，从持仓线拖出止盈止损。
// 全部经执行客户端（host.execution，唯一入口，决策记录 0016、0029）发给服务里的网关；锁、校验、拒绝的原因都由服务给，这里只把图上的动作翻成命令，返回 Promise。

/** 图上要下单的账户与品种（这张图正在回放交易的那一个）。 */
export type TradeScope = { accountId: string; instrument: string }

/** 下单数量：买卖条中间的数量框（设置 orderQty）填了正数就用它，没填（0）用品种的默认数量（跟下单面板同一个）。单位是基础币。 */
export function tradeQty(orderQty: unknown, instrument: string): string {
  const typed = typeof orderQty === 'number' ? orderQty : Number(orderQty)
  return Number.isFinite(typed) && typed > 0 ? priceText(typed) : defaultQty(instrument)
}

export function placeMarket(
  execution: ExecutionClient,
  scope: TradeScope,
  side: Side,
  qty: string,
): Promise<ExecutionResult> {
  return execution.place({ account: scope.accountId, instrument: scope.instrument, side, type: 'market', qty })
}

/** 「+」菜单、右键菜单里的限价单、止损单：限价挂在 price，止损的触发价是 price。 */
export function placeAt(
  execution: ExecutionClient,
  scope: TradeScope,
  side: Side,
  type: Extract<OrderType, 'limit' | 'stop'> | { stopLimit: string },
  qty: string,
  price: number,
): Promise<ExecutionResult> {
  return execution.place({
    account: scope.accountId,
    instrument: scope.instrument,
    side,
    qty,
    ...(typeof type === 'object'
      ? { type: 'stop_limit' as const, stopPrice: priceText(price), price: type.stopLimit }
      : type === 'limit'
        ? { type, price: priceText(price) }
        : { type, stopPrice: priceText(price) }),
  })
}

/** 模拟持仓可能有多对子单，改单须按原单号定位。回放的持仓保护沿用 setProtection。 */
export function moveLine(
  execution: ExecutionClient,
  scope: TradeScope,
  line: TradeLineSpec,
  price: number,
): Promise<ExecutionResult> {
  if (line.target.kind !== 'order') return Promise.resolve({ ok: false, code: 'invalid', message: t`仓位线不能改价` })
  if (line.protection && !line.paperExit && !line.bracket && line.leg)
    return execution.setProtection(scope.accountId, scope.instrument, { [line.leg]: priceText(price) })
  return execution.amend(line.target.orderId, { [line.target.field]: priceText(price) })
}

/** 点 ✕：委托线撤这张委托，持仓线平仓。 */
export function closeLine(
  execution: ExecutionClient,
  scope: TradeScope,
  target: TradeTarget,
): Promise<ExecutionResult> {
  return target.kind === 'position'
    ? execution.close(scope.accountId, scope.instrument)
    : execution.cancel(target.orderId)
}

/** 从持仓线拖出止盈止损，松手在 price：按它在均价的哪一边设止盈或止损。 */
export function dropProtection(
  execution: ExecutionClient,
  scope: TradeScope,
  heldQty: string,
  entry: number,
  price: number,
): Promise<ExecutionResult> {
  const leg = dragOutLeg(heldQty, entry, price)
  if (leg === null) return Promise.resolve({ ok: false, code: 'invalid', message: t`止盈止损不能正好在开仓均价上` })
  return execution.setProtection(scope.accountId, scope.instrument, { [leg]: priceText(price) })
}

/** 把手拖出来的止盈或止损（照 TradingView 新版：拖 TP 就是止盈，不按落在均价哪一边猜），松手在 price。 */
export function setLeg(
  execution: ExecutionClient,
  scope: TradeScope,
  leg: ExitLegName,
  price: number | null,
): Promise<ExecutionResult> {
  return execution.setProtection(scope.accountId, scope.instrument, { [leg]: price === null ? null : priceText(price) })
}

/**
 * 拖着的止盈 / 止损价现在放下去网关会不会收：多头的止盈要在最新价上方、止损在下方，空头反过来（跟网关 setProtection 的校验同一条）；
 * 没有最新价不判（交给网关）。拖的时候据此把预览线调淡、写原因，松手在错的一边就弹回去，不发单。
 */
export function legSideOk(heldQty: string, leg: ExitLegName, price: number, last: number | null): boolean {
  if (last === null || !Number.isFinite(last)) return true
  const long = dec(heldQty).gt(0)
  const wantAbove = leg === 'takeProfit' ? long : !long
  return wantAbove ? price > last : price < last
}

/** 预览线放在错的一边时写的原因。 */
export function sideHint(leg: ExitLegName, held: string): string {
  const long = dec(held).gt(0)
  const above = leg === 'takeProfit' ? long : !long
  return above ? t`要高于现价` : t`要低于现价`
}

/** 挂单上的止盈止损放在入场价对的一边：买单的止盈在入场价上方、止损在下方，卖单反过来（跟网关 setBrackets 的校验同一条）。 */
export function entrySideOk(entry: { side: 'buy' | 'sell'; price: number }, leg: ExitLegName, price: number): boolean {
  const above = leg === 'takeProfit' ? entry.side === 'buy' : entry.side === 'sell'
  return above ? price > entry.price : price < entry.price
}

/** 挂单上的止盈止损放在错的一边时写的原因。 */
export function entrySideHint(entry: { side: 'buy' | 'sell' }, leg: ExitLegName): string {
  const above = leg === 'takeProfit' ? entry.side === 'buy' : entry.side === 'sell'
  return above ? t`要高于入场价` : t`要低于入场价`
}

/** 已挂的腿拖着改价，沿用拖出时的方向校验。缺少参照价时仍由网关判断。 */
export function legMoveHint(
  line: TradeLineSpec,
  price: number,
  lines: readonly TradeLineSpec[],
  position: { held: string; last: number | null } | null,
): string | null {
  const { leg, bracket } = line
  if (!leg) return null
  if (bracket && !line.protection) {
    const matches = (item: TradeLineSpec) => item.entry?.orderId === bracket.entry
    // 止损限价入场单的把手在限价线上，普通止损单只有触发线。
    const host =
      lines.find((item) => matches(item) && item.target.kind === 'order' && item.target.field === 'price') ??
      lines.find(matches)
    const entry = host?.entry
    return entry && !entrySideOk(entry, leg, price) ? entrySideHint(entry, leg) : null
  }
  return line.protection && position && !legSideOk(position.held, leg, price, position.last)
    ? sideHint(leg, position.held)
    : null
}

/** 从委托药丸上拖出来的止盈止损（挂、改；null 撤）：经网关的 setBrackets，挂在这张入场单上。 */
export function attachLeg(
  execution: ExecutionClient,
  orderId: string,
  leg: ExitLegName,
  price: number | null,
  nativeAttach = false,
): Promise<ExecutionResult> {
  return execution.setBrackets(orderId, { [leg]: price === null ? null : priceText(price), nativeAttach })
}
