// SPDX-License-Identifier: AGPL-3.0-only
import { cancelOrders, type CancelFilter } from './cancel-orders'
import { t } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { dec, formatPrice, formatQty, parseDec, type Account, type Order, type Side } from '@katanaview/ledger'
import type { OrderRequest } from '../../execution/client'
import { formulaBlocked } from '../kit/order/formula-blocked'
import { notionalOf, needsConfirm } from '../kit/order/confirm-rule'
import { usePanelHost } from '../kit/host'
import { rememberQty } from '../kit/order/last-qty'
import { defaultQty } from '../kit/order/order-qty'
import { typeName } from '../kit/order/order-ticket-model'
import { pickClickAccount, clickHold, holdText, tradableAccounts, type ClickHold } from '../kit/order/trade-accounts'
import { noteResult } from '../kit/order/trade-note'
import type { PanelContext } from '../kit/types'
import { sellRejection } from './spot-sellable'
import { accountText, instrumentCode, readAccounts, readLiveOrders } from './ledger-view'
import { useInstrumentPlaces, useLedgerRead } from './use-ledger'
import type { DomAction, DomOrderMark } from './click-orders'
import { attachExits } from './panel-exits'
import { clickOrder } from './click-orders'
import { orderMarks, priceOfTicks, qtyPresets, needsQtyConfirm, type ConfirmedQty } from './panel-trading'

// 盘口点价下单的状态与动作（#1700）。账户、下单、改单、撤单都经 host.execution（唯一入口，决策记录 0016、0029），
// 先预检（order.check，被拒把原因写在盘口顶部的提示条上）、再按「超过这个名义价值要确认」决定弹不弹确认框（共用下单面板的确认框与那一项设置）。
// 订阅只订阅台账与执行客户端的版本、锁与连接状态，不订阅最新价（每一笔逐笔一次）：盘口梯跟着这个钩子重渲，要显示最新价的（持仓盈亏）在提示条自己里订阅。

export type TradeInstrument = { tickSize: number; minQty?: number; qtyStep?: number; base: string }

export type TradeConfirm = { side: Side; title: string; lines: string[] } & (
  | { request: OrderRequest }
  | { move: { ids: string[]; ticks: number; account: string; symbol: string } }
  | { bulk: { account: string; symbol: string; run: () => void }; description?: string; confirmLabel?: string }
)

export type PanelTrading = {
  account: Account | null
  /** 点击下单先停住的原因：选中的账户断了，或要先选账户。 */
  hold: ClickHold | null
  /** 能下单的账户（不含回放账户：盘口的行情是实时的，回放账户撮合的是回放时刻）。 */
  choices: Account[]
  /** 能不能动：有账户、连着本机服务。撤单、平仓、改价只要它（交易锁锁着时网关放行减仓与撤单，只拒加风险的，#1702）。 */
  ready: boolean
  /** 能不能下新单、反手：ready 且交易锁没锁（锁着时新单可能加风险，灰着）。 */
  placeable: boolean
  /** 不能动或不能下新单的原因；都能是 null。 */
  reason: string | null
  qty: string
  setQty: (qty: string) => void
  presets: { label: string; qty: string }[]
  marks: DomOrderMark[]
  /** 盘口两边的 × 一次撤几张：同账户同品种同侧的全部挂单，盘口上画不出的（没有价格的）也算。 */
  cancelCounts: Record<Side, number>
  confirming: TradeConfirm | null
  confirm: () => void
  dismiss: () => void
  /** 画图 Worker 回报的点价动作。 */
  act: (action: DomAction) => void
  cancelAll: () => void
  /** 撤这个品种上一边的全部挂单（照 TradingView 盘口底部买量、卖量两边的 ×）。 */
  cancelSide: (side: Side) => void
  /** 按交易条的数量下市价单（照 TradingView 盘口底部的 Buy Mkt / Sell Mkt）。 */
  market: (side: Side) => void
  pickAccount: (id: string) => void
}

/** last 是品种的最新价：市价单按它估名义价值。 */
export function usePanelTrading(
  ctx: PanelContext,
  symbol: string,
  instrument: TradeInstrument,
  last: number | null,
): PanelTrading {
  const host = usePanelHost()
  const accounts = useLedgerRead(readAccounts)
  const live = useLedgerRead(readLiveOrders)
  useSelector(host.execution.store, (state) => state.version)
  const locked = useSelector(host.execution.store, (state) => state.locked)
  const tradeAccount = useSelector(host.store, (state) => state.prefs.tradeAccount)
  const connected = useSelector(host.execution.store, (state) => state.connected)
  const places = useInstrumentPlaces()(symbol)
  const choices = tradableAccounts(host, accounts).filter((item) => item.source !== 'replay')
  const account = pickClickAccount(choices, accounts, tradeAccount)
  const hold = clickHold(choices, accounts, tradeAccount)
  const [typed, setTyped] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<TradeConfirm | null>(null)
  const fallbackQty = defaultQty(symbol, instrument.minQty)
  const qty = typed ?? fallbackQty
  const [confirmed, setConfirmed] = useState<ConfirmedQty | null>(null)
  const formula = formulaBlocked(symbol)
  const reason = formula
    ? formula
    : hold
      ? holdText(hold)
      : !account
        ? t`没有能下单的账户`
        : !connected
          ? t`未连接本机服务，不能下单`
          : locked
            ? t`交易已锁定，只许减仓：撤单、平仓照常，下新单要先在顶栏解锁。`
            : null
  const ready = account !== null && connected
  const placeable = ready && !locked && !formula
  const marks = useMemo(
    () => (account ? orderMarks(live, account.id, symbol, instrument.tickSize) : []),
    [live, account, symbol, instrument.tickSize],
  )
  const cancelCounts = useMemo(() => {
    const counts = { buy: 0, sell: 0 }
    for (const order of live)
      if (order.accountId === account?.id && order.instrument === symbol) counts[order.side] += 1
    return counts
  }, [live, account, symbol])
  const chart = ctx.instance.id
  const note = (message: string) => void noteResult(chart, Promise.resolve({ ok: false, code: 'invalid', message }))

  const send = async (request: OrderRequest) => {
    if (host.execution.store.get().locked || !host.execution.store.get().connected) return
    const late = sellRejection(host, request)
    if (late) return note(late.message)
    const result = await host.execution.place(request)
    if (result.ok) rememberQty(symbol, request.qty)
    else void noteResult(chart, Promise.resolve(result))
  }
  const submit = async (request: OrderRequest, side: Side, lines: string[]) => {
    if (formula) return note(formula)
    // A 股不能卖空：点价和市价卖出都在预检之前拦下（买入、撤单、改价不走这里）
    const exits = attachExits(request, ctx.settings.exitTemplate, last, String(instrument.tickSize))
    if (typeof exits === 'string') return note(exits)
    request = exits
    const rejected = sellRejection(host, request)
    if (rejected) return note(rejected.message)
    const checked = await host.execution.check(request)
    if (!checked.ok) return note(checked.message)
    const price = request.type === 'limit' ? request.price : request.type === 'market' ? last : request.stopPrice
    const unset = needsQtyConfirm({ symbol, source: account!.source, qty: request.qty, confirmed })
    if (!unset && !needsConfirm(host, notionalOf(request.qty, price), account!.source)) return send(request)
    const code = instrumentCode(symbol)
    setConfirming({
      request,
      side,
      title: side === 'buy' ? t`确认买入 ${code}` : t`确认卖出 ${code}`,
      lines: unset ? [...lines, t`这个数量是预填的，你还没有改过。核对后确认，这个品种按这个数量下单。`] : lines,
    })
  }

  // 一次撤多张：撤到护仓止损时先在本面板确认（cancel-orders.ts）
  const cancelBulk = (accountId: string, filter: CancelFilter = {}) =>
    cancelOrders(host, ctx, { accountId, instrument: symbol }, filter, ({ side, title, lines, run, ...words }) =>
      setConfirming({
        side,
        title,
        lines,
        description: words.description,
        confirmLabel: words.confirmLabel,
        bulk: { account: accountId, symbol, run },
      }),
    )

  const place = (action: Extract<DomAction, { type: 'place' }>) => {
    if (!account) return
    const chosen = action.chosen ?? clickOrder(action)
    if (chosen === null) return note(t`盘口还没有买卖价，先等行情到`)
    if (
      chosen.kind === 'stop' &&
      action.chosen &&
      action.requireValidStop &&
      clickOrder({ ...action, column: chosen.side === 'buy' ? 'bids' : 'asks' })?.kind !== 'stop'
    )
      return note(chosen.side === 'buy' ? t`买入止损价应在卖一或以上` : t`卖出止损价应在买一或以下`)
    if (!parseDec(qty.trim())) return note(t`填数量`)
    const price = priceOfTicks(action.ticks, instrument.tickSize)
    const request: OrderRequest = {
      account: account.id,
      instrument: symbol,
      side: chosen.side,
      type: chosen.kind,
      qty: qty.trim(),
      ...(chosen.kind === 'limit' ? { price } : { stopPrice: price }),
    }
    const shown = formatPrice(price, places.price)
    const head = `${chosen.side === 'buy' ? t`买入` : t`卖出`} ${instrumentCode(symbol)} · ${typeName(chosen.kind)} ${formatQty(qty.trim(), places.qty)} @ ${shown}`
    void submit(request, chosen.side, [head, accountText(account)])
  }

  const market = (side: Side) => {
    if (!account) return
    if (!parseDec(qty.trim())) return note(t`填数量`)
    const request: OrderRequest = { account: account.id, instrument: symbol, side, type: 'market', qty: qty.trim() }
    const head = `${side === 'buy' ? t`买入` : t`卖出`} ${instrumentCode(symbol)} · ${typeName('market')} ${formatQty(qty.trim(), places.qty)}`
    void submit(request, side, [head, accountText(account)])
  }

  const cancel = (ids: readonly string[]) => {
    for (const id of ids) if (marks.some((mark) => mark.id === id)) void noteResult(chart, host.execution.cancel(id))
  }

  const changePrice = (ids: readonly string[], ticks: number) => {
    if (!account) return
    const price = priceOfTicks(ticks, instrument.tickSize)
    for (const id of ids) {
      const order = live.find((item: Order) => item.id === id)
      if (!order || order.accountId !== account.id || order.instrument !== symbol) continue
      const field = order.type === 'limit' ? 'price' : 'stopPrice'
      if (host.execution.canAmend(account)) {
        void noteResult(chart, host.execution.amend(id, { [field]: price }))
        continue
      }
      // 场所不支持改单：撤旧的再下新的，界面上是一次改价
      const request: OrderRequest = {
        account: order.accountId,
        instrument: order.instrument,
        side: order.side,
        type: order.type,
        ...(order.reduceOnly ? { reduceOnly: true } : {}),
        qty: dec(order.qty).minus(dec(order.filledQty)).toFixed(),
        ...(order.type === 'limit' || order.type === 'stop_limit'
          ? { price: field === 'price' ? price : (order.price ?? price) }
          : {}),
        ...(order.type === 'stop' || order.type === 'stop_limit' ? { stopPrice: price } : {}),
      }
      void noteResult(chart, host.execution.replace(id, request))
    }
  }

  const move = (ids: string[], ticks: number) => {
    const selected = marks.filter((mark) => ids.includes(mark.id))
    const first = selected[0]
    if (!first || !account) return
    const price = priceOfTicks(ticks, instrument.tickSize)
    const amount = selected.reduce((sum, mark) => sum.plus(String(mark.qty)), dec('0')).toFixed()
    if (!needsConfirm(host, notionalOf(amount, price))) return changePrice(ids, ticks)
    setConfirming({
      move: { ids, ticks, account: account.id, symbol },
      side: first.side,
      title: t`确认改价`,
      lines: [`${instrumentCode(symbol)} · ${amount} @ ${price}`, account.name],
    })
  }
  return {
    account,
    hold,
    choices,
    ready,
    placeable,
    reason,
    qty,
    setQty: (next) => {
      setTyped(next)
      setConfirmed({ symbol, qty: next.trim() })
    },
    presets: qtyPresets(instrument.minQty, instrument.qtyStep),
    marks,
    cancelCounts,
    confirming,
    confirm: () => {
      const pending = confirming
      setConfirming(null)
      if (!pending || !ready) return
      if ('move' in pending) {
        if (pending.move.account === account?.id && pending.move.symbol === symbol)
          changePrice(pending.move.ids, pending.move.ticks)
        return
      }
      if ('bulk' in pending) {
        if (pending.bulk.account === account?.id && pending.bulk.symbol === symbol) pending.bulk.run()
        return
      }
      if (!placeable || pending.request.account !== account?.id || pending.request.instrument !== symbol) return
      setConfirmed({ symbol: pending.request.instrument, qty: pending.request.qty })
      void send(pending.request)
    },
    dismiss: () => setConfirming(null),
    act: (action) => {
      if (!ready || (action.account !== undefined && action.account !== account?.id)) return
      if (action.type === 'place') {
        if (placeable) place(action)
      } else if (action.type === 'cancel') cancel(action.ids)
      else move(action.ids, action.ticks)
    },
    cancelAll: () => {
      if (account) cancelBulk(account.id)
    },
    cancelSide: (side) => {
      if (ready && account) cancelBulk(account.id, { side })
    },
    market: (side) => {
      if (placeable) market(side)
    },
    pickAccount: host.setTradeAccount,
  }
}
