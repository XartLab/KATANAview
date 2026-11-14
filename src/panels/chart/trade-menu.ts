// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { currentReplay, replayFollows } from '../../connections/replay'
import { exitLegOf, type Order } from '@katanaview/ledger'
import type { PanelHost } from '../kit/host'
import type { MenuEntry, PanelContext } from '../kit/types'
import { rescaledHint } from './adjust-mode'
import { closeLine, placeAt, tradeQty, type TradeScope } from './trade-actions'
import { requestPositionAction } from '../kit/position-action'
import { noteResult } from '../kit/trade-note'
import { priceLabel } from './copy-price'
import { isLive, parseTradeLine } from './trade-overlay'
import { readAccounts } from '../ledger-tables/ledger-view'
import { chartPickedAccount, chartScopeOf } from './use-trade-scope'

// 图上菜单里的交易项（#253，照 TradingView）：右键图表里平铺的买卖两项与「+」菜单，在指针那一价挂限价单、止损单；右键在委托线、
// 持仓线上弹的线菜单（取消订单、平仓、反手、取消止盈止损）。菜单在打开那一刻读台账现状（不是组件，不订阅），
// 选中时才经执行客户端发给服务里的网关，结果（被拒的原因）记进图上的交易条（trade-note.ts）。

const noAccount = () => t`没有账户`

/** 现在这张图的回放交易（不订阅，读一次）：账户与品种；不在回放交易是 null。 */
export function tradeScopeNow(host: PanelHost, ctx: PanelContext): TradeScope | null {
  return chartScopeOf({
    replayAccount: host.execution.replayAccount(),
    following: replayFollows(currentReplay(), ctx.instance.id),
    symbol: ctx.instance.symbol,
    picked: chartPickedAccount(host, readAccounts(host.ledger), host.store.get().prefs.tradeAccount),
  })
}

/**
 * 在 price 这一价能挂的两张单，随价在现价的哪一边变（照 TradingView 图表右键的两项：指针在现价下方是「买入限价 / 卖出止损」，
 * 2026-10-10 在 tradingview.com 的图上读到；在现价上方反过来是「卖出限价 / 买入止损」，是推断，没在上方点过）。
 * last：现价（最新一根的收盘价，读不到按下方算）。数量是买卖条数量框的（没填用品种的默认）。
 * 没有回放账户时灰着，写「没有账户」；指针不在价格上也灰着。
 * rescaled：图上的价乘了复权因子（后复权，adjust-mode.ts 的 rescaledNow / useRescaled）：price 不是成交价，灰着写原因。
 */
export function tradeOrderEntries(
  host: PanelHost,
  ctx: PanelContext,
  price: number | null,
  last: number | null,
  rescaled: boolean,
): MenuEntry[] {
  const scope = tradeScopeNow(host, ctx)
  const qty = tradeQty(ctx.settings.orderQty, scope?.instrument ?? ctx.instance.symbol ?? '')
  const where = price === null ? '' : ` @ ${priceLabel(price)}`
  const above = price !== null && last !== null && price > last
  const orders = (
    above
      ? [
          [t`卖出`, 'sell', 'limit'],
          [t`买入`, 'buy', 'stop'],
        ]
      : [
          [t`买入`, 'buy', 'limit'],
          [t`卖出`, 'sell', 'stop'],
        ]
  ) as readonly (readonly [string, 'buy' | 'sell', 'limit' | 'stop'])[]
  return orders.map(([label, side, type]): MenuEntry => ({
    type: 'item',
    label: type === 'limit' ? t`${label} ${qty}${where} 限价` : t`${label} ${qty}${where} 止损`,
    hint: rescaled ? rescaledHint() : scope ? (price === null ? t`指针不在价格上` : undefined) : noAccount(),
    disabled: rescaled || scope === null || price === null,
    onSelect: () => {
      if (scope && price !== null && !rescaled)
        void noteResult(ctx.instance.id, placeAt(host.execution, scope, side, type, qty, price))
    },
  }))
}

/** 「在 ‹价› 下单…」（TradingView 的 Add order）：下单窗还没做，一直灰着；后复权、没有账户时写原因，有账户写「未实装」。 */
export function orderTicketEntry(
  host: PanelHost,
  ctx: PanelContext,
  price: number | null,
  rescaled: boolean,
): MenuEntry {
  return {
    type: 'item',
    label: price === null ? t`下单…` : t`在 ${priceLabel(price)} 下单…`,
    hint: rescaled ? rescaledHint() : tradeScopeNow(host, ctx) ? t`未实装` : noAccount(),
    disabled: true,
    onSelect: () => {},
  }
}

/** 右键点在交易线上的菜单：委托线取消订单（出场单写取消止盈 / 止损），持仓线平仓、反手、取消止盈止损。不是交易线是 null。 */
export function tradeLineEntries(host: PanelHost, ctx: PanelContext, hit: string | null): MenuEntry[] | null {
  const target = parseTradeLine(hit)?.target
  const scope = tradeScopeNow(host, ctx)
  if (!target || !scope) return null
  const orders = host.ledger.queryAll({ kind: 'orders', account: scope.accountId }) as Order[]
  const note = (result: Parameters<typeof noteResult>[1]) => void noteResult(ctx.instance.id, result)
  if (target.kind === 'order') {
    const order = orders.find((item) => item.id === target.orderId)
    const leg = order ? exitLegOf(order) : null
    return [
      {
        type: 'item',
        label: leg ? (leg.leg === 'takeProfit' ? t`取消止盈` : t`取消止损`) : t`取消订单`,
        onSelect: () => note(closeLine(host.execution, scope, target)),
      },
    ]
  }
  const protection = orders.filter(
    (order) => order.instrument === scope.instrument && isLive(order) && exitLegOf(order)?.protection === true,
  )
  return [
    { type: 'item', label: t`平仓`, onSelect: () => requestPositionAction(host, ctx, scope, 'close') },
    {
      type: 'item',
      label: t`反手`,
      onSelect: () => requestPositionAction(host, ctx, scope, 'reverse'),
    },
    ...protection.flatMap((order): MenuEntry[] => {
      const leg = exitLegOf(order)
      return leg
        ? [
            {
              type: 'item',
              label: leg.leg === 'takeProfit' ? t`取消止盈` : t`取消止损`,
              onSelect: () => note(host.execution.cancel(order.id)),
            },
          ]
        : []
    }),
  ]
}
