import { currentReplay, replayFollows } from '../../connections/replay'
import { exitLegOf, EXIT_LEG_TEXT } from '../../execution'
import type { Order } from '../../ledger/types'
import type { PanelHost } from '../kit/host'
import type { MenuEntry, PanelContext } from '../kit/types'
import { closeLine, placeAt, tradeQty, type TradeScope } from './trade-actions'
import { noteResult } from './trade-note'
import { isLive, parseTradeLine, priceText } from './trade-overlay'
import { tradeScopeOf } from './use-trade-scope'

// 图上菜单里的交易项（#253，照 TradingView）：右键图表的「交易」子菜单与「+」菜单，在指针那一价挂限价单、止损单；右键在委托线、
// 持仓线上弹的线菜单（取消订单、平仓、反手、取消止盈止损）。菜单在打开那一刻读台账现状（不是组件，不订阅），
// 选中时才经 Execution Gateway 做，结果（被拒的原因）记进图上的交易条（trade-note.ts）。

const NO_TRADE = '没有在回放交易'

/** 现在这张图的回放交易（不订阅，读一次）：账户与品种；不在回放交易是 null。 */
export function tradeScopeNow(host: PanelHost, ctx: PanelContext): TradeScope | null {
  const account = host.execution.replayAccount()
  return tradeScopeOf(
    account?.id ?? null,
    account?.replay?.instrument ?? null,
    replayFollows(currentReplay(), ctx.instance.id),
    ctx.instance.symbol,
  )
}

/** 「交易」子菜单：在 price 这一价买入 / 卖出限价、买入 / 卖出止损，数量是图头数量框的（没填用默认）。 */
export function tradeOrderEntries(host: PanelHost, ctx: PanelContext, price: number | null): MenuEntry[] {
  const scope = tradeScopeNow(host, ctx)
  const qty = scope ? tradeQty(ctx.settings.orderQty, scope.instrument) : ''
  const where = price === null ? '' : ` @ ${priceText(price)}`
  return (
    [
      ['买入限价', 'buy', 'limit'],
      ['卖出限价', 'sell', 'limit'],
      ['买入止损', 'buy', 'stop'],
      ['卖出止损', 'sell', 'stop'],
    ] as const
  ).map(([label, side, type]): MenuEntry => ({
    type: 'item',
    label: scope ? `${label} ${qty}${where}` : label,
    hint: scope ? (price === null ? '指针不在价格上' : undefined) : NO_TRADE,
    disabled: scope === null || price === null,
    onSelect: () => {
      if (scope && price !== null) noteResult(ctx.instance.id, placeAt(host.execution, scope, side, type, qty, price))
    },
  }))
}

/** 右键点在交易线上的菜单：委托线取消订单（出场单写取消止盈 / 止损），持仓线平仓、反手、取消止盈止损。不是交易线是 null。 */
export function tradeLineEntries(host: PanelHost, ctx: PanelContext, hit: string | null): MenuEntry[] | null {
  const target = parseTradeLine(hit)?.target
  const scope = tradeScopeNow(host, ctx)
  if (!target || !scope) return null
  const orders = host.ledger.queryAll({ kind: 'orders', account: scope.accountId }) as Order[]
  const note = (result: Parameters<typeof noteResult>[1]) => noteResult(ctx.instance.id, result)
  if (target.kind === 'order') {
    const order = orders.find((item) => item.id === target.orderId)
    const leg = order ? exitLegOf(order) : null
    return [
      {
        type: 'item',
        label: leg ? `取消${EXIT_LEG_TEXT[leg.leg]}` : '取消订单',
        onSelect: () => note(closeLine(host.execution, scope, target)),
      },
    ]
  }
  const protection = orders.filter(
    (order) => order.instrument === scope.instrument && isLive(order) && exitLegOf(order)?.protection === true,
  )
  return [
    { type: 'item', label: '平仓', onSelect: () => note(closeLine(host.execution, scope, target)) },
    {
      type: 'item',
      label: '反手',
      onSelect: () => note(host.execution.reverse(scope.accountId, scope.instrument, 'ui')),
    },
    ...protection.flatMap((order): MenuEntry[] => {
      const leg = exitLegOf(order)
      return leg
        ? [
            {
              type: 'item',
              label: `取消${EXIT_LEG_TEXT[leg.leg]}`,
              onSelect: () => note(host.execution.cancel(order.id, 'ui')),
            },
          ]
        : []
    }),
  ]
}
