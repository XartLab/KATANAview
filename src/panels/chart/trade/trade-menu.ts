// SPDX-License-Identifier: AGPL-3.0-only
import { formulaBlocked } from '../../kit/order/formula-blocked'
import { t } from '@lingui/core/macro'
import { FILL_MARKER_HIT } from '@katanaview/chart'
import { currentReplay, replayFollows } from '../../../connections/sources/replay'
import { knownInstrument } from '../../../connections/sources/data-sources'
import {
  bracketEntryOf,
  exitLegOf,
  TRIGGER_PX_TYPES,
  type InstrumentSpec,
  type Order,
  type Trade,
} from '@katanaview/ledger'
import type { ExecutionClient, ExecutionResult } from '../../../execution/client'
import { breakevenPrice } from '../../ledger-tables/position-protect'
import type { PanelHost } from '../../kit/host'
import { instanceFocus } from '../../kit/order/instance-focus'
import { instanceTraceIds } from './instance-trades'
import type { MenuEntry, PanelContext } from '../../kit/types'
import { rescaledHint } from '../appearance/adjust-mode'
import { qtyText } from '../../kit/order/order-qty'
import { closeLine, placeAt, tradeQty, type TradeScope } from './trade-actions'
import { confirmThen, notionalOf } from '../../kit/order/confirm-rule'
import { priceAtTicks, ticksFrom } from '../../kit/order/order-ticket-offset'
import { requestPositionAction } from '../../ledger-tables/position-action'
import { noteResult } from '../../kit/order/trade-note'
import { closeBlocked, noSellableNote, sellRejection, spotSellableNow } from '../../ledger-tables/spot-sellable'
import { triggerName } from '../../kit/alerts/trigger-names'
import { priceLabel } from '../copy-price'
import { isLive, parseTradeLine, priceText } from './trade-overlay'
import { accountText, instrumentCode, readAccounts, readSpecs } from '../../ledger-tables/ledger-view'
import { tradeStep } from './trade-inputs'
import { DEFAULT_CHART_SLIPPAGE, type CursorOrder } from './order-layer/cursor-order-preview'
import { chartPickedAccount, chartScopeOf } from './use-trade-scope'

// 图上菜单里的交易项（#253，照 TradingView）：右键图表里平铺的买卖两项与「+」菜单，在指针那一价挂限价单、止损单；右键在委托线、
// 持仓线上弹的线菜单（取消订单、平仓、反手、取消止盈止损）。菜单在打开那一刻读台账现状（不是组件，不订阅），
// 选中时才经执行客户端发给服务里的网关，结果（被拒的原因）记进图上的交易条（trade-note.ts）。

const noAccount = () => t`没有账户`

/** 当前图表能操作的账户与品种。回放优先，其他时候取当前交易账户。 */
export function tradeScopeNow(
  host: PanelHost,
  ctx: PanelContext,
  accounts = readAccounts(host.ledger),
): TradeScope | null {
  // 联动实例时图上不显示手动账户的委托，快捷键和菜单也不能操作它们。
  if (instanceFocus(host, ctx) !== undefined) return null
  return chartScopeOf({
    replayAccount: host.execution.replayAccount(),
    following: replayFollows(currentReplay(), ctx.instance.id),
    symbol: ctx.instance.symbol,
    picked: chartPickedAccount(host, accounts, host.store.get().prefs.tradeAccount, ctx.instance.symbol),
  })
}

/**
 * 买卖条没摆出来时的买卖快捷键：不下单（只有买卖条接这条消息下单），但一股都卖不了的卖出要写明原因。返回退订。
 */
export const noteHiddenSell = (host: PanelHost, ctx: PanelContext): (() => void) =>
  host.link.subscribe(ctx.instance.id, (message) => {
    if (message.type !== 'quickTrade') return
    const scope = tradeScopeNow(host, ctx)
    const rejected =
      scope && sellRejection(host, { account: scope.accountId, instrument: scope.instrument, side: message.side })
    if (rejected) void noteResult(ctx.instance.id, Promise.resolve(rejected))
  })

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
  rawPrice: number | null,
  last: number | null,
  rescaled: boolean,
): MenuEntry[] {
  const scope = tradeScopeNow(host, ctx)
  const step = scope ? chartTradeStep(host, scope.instrument) : undefined
  const price = rawPrice === null ? null : alignPrice(rawPrice, step)
  const above = price !== null && last !== null && price > last
  const stop = ctx.settings.chartStopType === 'stop_limit' ? 'stop_limit' : 'stop'
  return [
    tradeOrderEntry(host, ctx, scope, above ? 'sell' : 'buy', 'limit', price, step, rescaled),
    tradeOrderEntry(host, ctx, scope, above ? 'buy' : 'sell', stop, price, step, rescaled),
  ]
}

export function selectCursorOrder(
  host: PanelHost,
  ctx: PanelContext,
  order: CursorOrder,
  step: number,
  rescaled: boolean,
) {
  const scope = tradeScopeNow(host, ctx)
  tradeOrderEntry(host, ctx, scope, order.side, order.orderType, Number(order.price), step, rescaled).onSelect()
}

export function orderKind(type: CursorOrder['orderType']) {
  return type === 'limit' ? t`限价` : type === 'stop_limit' ? t`止损限价` : t`止损`
}

function tradeOrderEntry(
  host: PanelHost,
  ctx: PanelContext,
  scope: TradeScope | null,
  side: CursorOrder['side'],
  type: CursorOrder['orderType'],
  price: number | null,
  step: number | undefined,
  rescaled: boolean,
): Extract<MenuEntry, { type: 'item' }> {
  const instrument = scope?.instrument ?? ctx.instance.symbol ?? ''
  const qty = tradeQty(ctx.settings.orderQty, instrument)
  const amount = qtyText(qty, instrument)
  const where = price === null ? '' : ` @ ${priceLabel(price)}`
  const name = side === 'buy' ? t`买入` : t`卖出`
  const kind = orderKind(type)
  const ticks = Number(ctx.settings.chartSlippage ?? DEFAULT_CHART_SLIPPAGE)
  const limit =
    type === 'stop_limit' && price !== null && step !== undefined && Number.isSafeInteger(ticks) && ticks >= 0
      ? priceAtTicks(priceText(price), String(side === 'buy' ? ticks : -ticks), priceText(step))
      : null
  const invalidLimit = type === 'stop_limit' && !(Number(limit) > 0)
  const formula = formulaBlocked(ctx.instance.symbol)
  const noSell =
    side === 'sell' && scope ? (spotSellableNow(host, scope.accountId, scope.instrument)?.blocked ?? null) : null
  function select() {
    if (!scope || price === null || rescaled || invalidLimit || formula !== undefined) return
    const rejected = () => sellRejection(host, { account: scope.accountId, instrument: scope.instrument, side })
    const now = rejected()
    if (now) return void noteResult(ctx.instance.id, Promise.resolve(now))
    const code = instrumentCode(scope.instrument)
    const account = readAccounts(host.ledger).find((item) => item.id === scope.accountId)
    const command = type === 'stop_limit' ? { stopLimit: limit! } : type
    // 跟下单面板同一口径：止损限价单按限价估
    confirmThen(
      host,
      ctx,
      notionalOf(qty, limit === null ? price : Number(limit)),
      {
        side,
        title: t`确认${name} ${code}`,
        lines: [
          t`${name} ${code} · ${kind} ${amount}${where}`,
          ...(limit ? [t`限价 ${limit}`] : []),
          ...(account ? [accountText(account)] : []),
        ],
        run: () => {
          const late = rejected()
          void noteResult(
            ctx.instance.id,
            late ? Promise.resolve(late) : placeAt(host.execution, scope, side, command, qty, price),
          )
        },
      },
      account?.source,
    )
  }
  return {
    type: 'item',
    label: t`${name} ${amount}${where} ${kind}`,
    hint:
      formula ??
      (rescaled
        ? rescaledHint()
        : !scope
          ? noAccount()
          : price === null
            ? t`指针不在价格上`
            : invalidLimit
              ? t`无法确定止损限价`
              : noSell
                ? noSellableNote(noSell)
                : undefined),
    disabled: formula !== undefined || rescaled || scope === null || price === null || invalidLimit || noSell !== null,
    onSelect: select,
  }
}

/** 图表指针价只按显示精度取整。用票据现有的十进制跳数换算对齐品种最小价位。 */
function chartTradeStep(host: PanelHost, instrument: string) {
  return (
    tradeStep(knownInstrument(instrument) ?? null, undefined) ??
    tradeStep(null, readSpecs(host.ledger).get(instrument)?.tickSize)
  )
}

function alignPrice(price: number, step: number | undefined): number | null {
  if (step === undefined) return price
  const tick = priceText(step)
  const ticks = ticksFrom(priceText(price), '0', tick)
  if (ticks === null || !Number.isSafeInteger(ticks) || ticks <= 0) return null
  const aligned = Number(priceAtTicks('0', String(ticks), tick))
  return Number.isFinite(aligned) && aligned > 0 ? aligned : null
}

/** 「在 ‹价› 下单…」只带入限价。下单与确认仍在票据中完成。 */
export function orderTicketEntry(
  host: PanelHost,
  ctx: PanelContext,
  price: number | null,
  rescaled: boolean,
): MenuEntry {
  const accounts = readAccounts(host.ledger)
  const scope = tradeScopeNow(host, ctx, accounts)
  const accountId = scope?.accountId ?? host.store.get().prefs.tradeAccount
  const account = accounts.find((item) => item.id === accountId)
  const valid = price !== null && Number.isFinite(price) && price > 0 ? price : null
  const limit =
    scope && account?.source === 'paper' && valid !== null
      ? alignPrice(valid, chartTradeStep(host, scope.instrument))
      : valid
  const group = ctx.instance.group
  const hint =
    formulaBlocked(ctx.instance.symbol) ??
    (rescaled
      ? rescaledHint()
      : account && account.source !== 'paper'
        ? t`仅本机模拟盘支持从图上打开下单面板`
        : !scope || !account
          ? noAccount()
          : limit === null
            ? t`指针不在价格上`
            : undefined)
  return {
    type: 'item',
    label: limit === null ? t`下单…` : t`在 ${priceLabel(limit)} 下单…`,
    hint: hint ?? (group === null ? t`仅填入独立票据，不联动图上草稿` : undefined),
    disabled: hint !== undefined,
    onSelect: () => {
      if (hint !== undefined || !scope || limit === null) return
      const result = host.openOrderTicket(ctx.instance.id, {
        accountId: scope.accountId,
        instrument: scope.instrument,
        price: priceText(limit),
        group,
      })
      if (!result.ok)
        void noteResult(ctx.instance.id, Promise.resolve({ ok: false, code: 'invalid', message: result.message }))
    },
  }
}

/**
 * 撤一批挂单的三项（照 ATAS Chart Trader 的 Cancel Bids / Cancel Asks / Cancel All，#1732 F7）：这个账户这个品种上的买单、卖单、全部。
 * 没有那一方向的挂单就灰着。直接发（撤单不加确认，同委托线的 ✕）。
 */
export function cancelGroupEntries(
  execution: ExecutionClient,
  scope: TradeScope,
  live: readonly Order[],
  note: (result: Promise<ExecutionResult>) => void,
): MenuEntry[] {
  const mine = live.filter((order) => order.instrument === scope.instrument && isLive(order))
  const item = (label: string, side: 'buy' | 'sell' | null): MenuEntry => {
    const count = mine.filter((order) => side === null || order.side === side).length
    return {
      type: 'item',
      label,
      disabled: count === 0,
      hint: count === 0 ? t`没有挂单` : undefined,
      onSelect: () => note(execution.cancelAll(scope.accountId, scope.instrument, side ? { side } : {})),
    }
  }
  return [item(t`撤全部买单`, 'buy'), item(t`撤全部卖单`, 'sell'), item(t`撤全部挂单`, null)]
}

/**
 * 保本（ATAS Chart Trader 的 Breakeven，help.atas.net chart-trader-for-classical-markets，#1732 调研第 37 行）：把止损移到开仓均价
 * （按最小价位取整到不亏的一边），没有止损就新设一张。经网关 setProtection：持仓在亏时止损会落在现价错的一边，网关照常拒并写原因。
 */
export function breakevenEntry(
  execution: ExecutionClient,
  scope: TradeScope,
  held: { qty: string; avgPrice: string | null } | undefined,
  spec: Pick<InstrumentSpec, 'tickSize'> | undefined,
  note: (result: Promise<ExecutionResult>) => void,
): MenuEntry {
  const avg = held && held.qty !== '0' ? held.avgPrice : null
  return {
    type: 'item',
    label: t`保本（止损移到开仓价）`,
    disabled: avg === null,
    hint: avg === null ? t`没有仓位` : undefined,
    onSelect: () => {
      if (avg !== null && held)
        note(
          execution.setProtection(scope.accountId, scope.instrument, {
            stopLoss: breakevenPrice(avg, held.qty, spec?.tickSize),
          }),
        )
    },
  }
}

/** 止盈止损腿的「触发价」：最新价 / 标记价 / 指数价（场所有哪几种由网关报），选了就改这条腿；只有一种的场所没有这一项。 */
export function triggerEntries(
  host: PanelHost,
  accountId: string,
  order: Order,
  note: (result: Promise<ExecutionResult>) => void,
): MenuEntry[] {
  const account = readAccounts(host.ledger).find((item) => item.id === accountId)
  const options = account ? host.execution.triggerTypesOf(account) : ['last']
  if (options.length <= 1) return []
  const now = order.triggerPxType ?? 'last'
  return [
    {
      type: 'submenu',
      label: t`触发价`,
      entries: TRIGGER_PX_TYPES.filter((type) => options.includes(type)).map((type): MenuEntry => ({
        type: 'item',
        label: triggerName(type),
        checked: type === now,
        onSelect: () => {
          if (type !== now) note(host.execution.amend(order.id, { triggerPxType: type }))
        },
      })),
    },
  ]
}

/** 右键点在交易线上的菜单：委托线取消订单（出场单写取消止盈 / 止损），持仓线平仓、反手、保本、取消止盈止损；两种线都带撤买单 / 卖单 / 全部。不是交易线是 null。 */
export function tradeLineEntries(host: PanelHost, ctx: PanelContext, hit: string | null): MenuEntry[] | null {
  const target = parseTradeLine(hit)?.target
  const scope = tradeScopeNow(host, ctx)
  if (!target || !scope) return null
  const orders = host.ledger.queryAll({ kind: 'orders', account: scope.accountId }) as Order[]
  const note = (result: Parameters<typeof noteResult>[1]) => void noteResult(ctx.instance.id, result)
  const cancels = cancelGroupEntries(host.execution, scope, orders, note)
  if (target.kind === 'order') {
    const order = orders.find((item) => item.id === target.orderId)
    const leg = order ? exitLegOf(order) : null
    return [
      {
        type: 'item',
        label: leg ? (leg.leg === 'takeProfit' ? t`取消止盈` : t`取消止损`) : t`取消订单`,
        onSelect: () => note(closeLine(host.execution, scope, target)),
      },
      ...(order && (leg || bracketEntryOf(order)) ? triggerEntries(host, scope.accountId, order, note) : []),
      { type: 'separator' },
      ...cancels,
    ]
  }
  const held = host.execution.positions(scope.accountId).find((row) => row.instrument === scope.instrument)
  const spec = (host.ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find(
    (item) => item.ref === scope.instrument,
  )
  const protection = orders.filter(
    (order) => order.instrument === scope.instrument && isLive(order) && exitLegOf(order)?.protection === true,
  )
  const sellable = spotSellableNow(host, scope.accountId, scope.instrument)
  const locked = closeBlocked(sellable)
  return [
    {
      type: 'item',
      label: t`平仓`,
      hint: locked ?? undefined,
      disabled: locked !== null,
      onSelect: () => requestPositionAction(host, ctx, scope, 'close'),
    },
    // 现货、股票不能卖空，没有反手
    ...(sellable === null
      ? [
          {
            type: 'item' as const,
            label: t`反手`,
            onSelect: () => requestPositionAction(host, ctx, scope, 'reverse'),
          },
        ]
      : []),
    breakevenEntry(host.execution, scope, held, spec, note),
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
    { type: 'separator' },
    ...cancels,
  ]
}

/** 这一根 K 线的时间段里这个品种有成交的委托号（去重，最多 3 张，按成交先后）；没有成交、没有时间段是空。 */
export function fillOrdersAt(host: PanelHost, ctx: PanelContext, span: { from: number; to: number } | null): string[] {
  const symbol = ctx.instance.symbol
  if (symbol === null || span === null) return []
  const focus = instanceFocus(host, ctx)
  if (focus !== undefined)
    return instanceTraceIds(focus, symbol, (fill) => fill.time >= span.from && fill.time < span.to).slice(0, 3)
  const ids: string[] = []
  for (const trade of host.ledger.queryAll({ kind: 'trades' }) as Trade[]) {
    if (trade.kind !== 'fill' || trade.instrument !== symbol || trade.orderId === null) continue
    if (trade.time < span.from || trade.time >= span.to || ids.includes(trade.orderId)) continue
    ids.push(trade.orderId)
  }
  return ids.slice(0, 3)
}

/** 右键菜单最上面的「追踪这笔单」（#1992）：这一根上每张成交了的委托一项；没有就没有这一段。 */
export function traceEntries(ctx: PanelContext, orderIds: readonly string[]): MenuEntry[] {
  if (orderIds.length === 0) return []
  return [
    ...orderIds.map((orderId, index): MenuEntry => ({
      type: 'item',
      label: orderIds.length === 1 ? t`追踪这笔单…` : t`追踪这根上的第 ${index + 1} 笔单…`,
      onSelect: () => ctx.openPanelDialog('trace', { orderId }),
    })),
    { type: 'separator' },
  ]
}

/** 只从本帧命中的成交里找单。选择可以改变先后，不能把另一个账户或品种的委托加进来。 */
export function traceFillMarker(
  host: PanelHost,
  ctx: PanelContext,
  hovered: string | null | undefined,
  markerIds?: (id: string) => readonly string[],
  preferred?: string,
): boolean {
  const symbol = ctx.instance.symbol
  if (!symbol || !hovered?.startsWith(FILL_MARKER_HIT)) return false
  const id = hovered.slice(FILL_MARKER_HIT.length)
  const ids = new Set(markerIds ? markerIds(id) : [id])
  if (!ids.has(id)) return false
  const focus = instanceFocus(host, ctx)
  let orders: string[]
  if (focus !== undefined) {
    orders = instanceTraceIds(focus, symbol, (fill) => ids.has(fill.id))
  } else {
    const byFill = new Map<string, string>()
    for (const trade of host.ledger.queryAll({ kind: 'trades', instrument: symbol }) as Trade[]) {
      if (trade.kind === 'fill' && trade.instrument === symbol && trade.orderId && ids.has(trade.id))
        byFill.set(trade.id, trade.orderId)
    }
    orders = [...new Set([...ids].flatMap((key) => byFill.get(key) ?? []))]
  }
  const orderId = preferred && orders.includes(preferred) ? preferred : orders[0]
  if (!orderId) return false
  ctx.openPanelDialog('trace', { orderId, ...(orders.length > 1 ? { markerOrders: orders } : {}) })
  return true
}
