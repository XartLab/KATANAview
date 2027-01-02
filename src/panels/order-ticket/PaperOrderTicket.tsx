// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { ChartCandlestick } from 'lucide-react'
import { iconButtonClass } from '../../ui/IconButton'
import type { SliceMethod } from '@katanaview/ledger'
import { SliceFields } from './SliceFields'
import { LinkGroupProvider, OrderTicket, type OrderDraft } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useContext, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AutoStopFields } from '../ledger-tables/AutoStopFields'
import { isAutoRule, resolveRule, type AutoRule } from '../ledger-tables/auto-rule'
import { loadExitTemplates, saveExitTemplate } from '../ledger-tables/exit-templates'
import { detectImmediateExecution, immediateWarningText } from './immediate-exec'
import {
  dec,
  parseDec,
  formatMoneyAmount,
  formatPrice,
  paperRatesFor,
  type Account,
  type Dec,
  liveSellBalance,
  oddLot,
  formatQty,
} from '@katanaview/ledger'
import { TicketTypeMemory } from './TicketTypeMemory'
import type { SessionPhase } from '@katanaview/market/rules'
import type { TicketPrice } from '../kit/order/ticket-price'
import type { OrderRequest } from '../../execution/client'
import { appDefaultQty, appQtyStep } from '../../execution/replay-hints'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import { useKatanaHoverHub } from '../kit/use-hover-price'
import { useLocalServiceDisconnected } from '../kit/use-service-down'
import type { PanelContext } from '../kit/types'
import { ConfirmOrder } from '../kit/order/ConfirmOrder'
import { needsConfirm } from '../kit/order/confirm-rule'
import { PaperQuantityContext } from '../kit/order/last-qty'
import { describeRequest } from '../kit/order/order-ticket-model'
import type { TopOfBook } from '../kit/order/order-ticket-offset'
import type { TradingState } from '../kit/order/use-trading'
import { FormMessage } from '../ledger-tables/FormMessage'
import { instrumentCode, readSummaries, readReservationOrders } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { useMarginAccount } from '../ledger-tables/use-margin-account'
import { AccountModeTag } from './AccountModeTag'
import { AuctionTicket } from './AuctionTicket'
import { sellMoment, type Timing } from './auction-ticket'
import { Segmented } from '../../ui/Segmented'
import { useNow } from '../../ui/use-now'
import { now as clockNow } from '../../connections/clock'
import { applyMarginChange } from './margin-change'
import { OrderEditCard } from './OrderEditCard'
import { FeeTiers, LiquidationAfter } from './LiquidationAfter'
import { paperRequest } from './paper-draft'
import { noSellableNote, sellRejection, useSpotSellable } from '../ledger-tables/spot-sellable'
import { BlockedSell } from './BlockedSell'
import { paperTicketLabels, spotTicketLabels } from './paper-ticket-labels'
import { paperMarginAvailable, paperSpotFunds } from './ticket-actions'
import { useMarginSetting } from './use-margin-read'
import { usePaperChart } from './use-paper-chart'

type Props = {
  onMethod: (method: SliceMethod | null) => void
  ctx: PanelContext
  account: Account
  choices: Account[]
  trading: TradingState
  instrument: string
  spec: { tickSize: string; qtyStep: string; minQty?: string; base: string; margin?: boolean }
  last: string | null
  /** 没有现价的原因：等第一笔，或行情从什么时候断的。 */
  noPrice: string | null
  book: TopOfBook | null
  blocked: string | null
  openMarket: 'crypto' | null
  /** A 股模拟盘账户（#3044）：下一次开盘、收盘集合竞价与现在的时段；别的账户是 null。 */
  ashare?: {
    auction: (kind: 'open' | 'close', at: number) => { day: string; at: number } | null
    phase: (at: number) => SessionPhase | null
  } | null
}

// design/account-board/PaperTicket.tsx 用的同一个 0.8.0 票据。工作台只接台账、联动与执行网关。
// 切换账户或品种须由父组件换 key，预检回包不得提交到切换前的账户。
export function PaperOrderTicket({
  onMethod,
  ctx,
  account,
  choices,
  trading,
  instrument,
  spec,
  last,
  noPrice,
  book,
  blocked,
  openMarket,
  ashare = null,
}: Props) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const { hub: hoverHub, dataLink: hoverDataLink } = useKatanaHoverHub(ctx, instrument)
  const { rememberedQty, rememberQty } = useContext(PaperQuantityContext)
  const { execution } = host
  const code = instrumentCode(instrument)
  const labels = paperTicketLabels()
  const { price: places } = useInstrumentPlaces()(instrument)

  const [auto, setAuto] = useState<AutoRule>()
  const [templates, setTemplates] = useState(loadExitTemplates)
  useSelector(execution.store, (s) => s.version)
  useSelector(execution.store, (s) => s.quoteVersion)
  const summaries = useLedgerRead(readSummaries)
  const crypto = account.paper?.market === 'crypto'
  const margin = spec.margin && crypto
  const { setting } = useMarginSetting(execution, account.id, instrument, !!margin && trading.connected && !blocked)
  const snapshot = useMarginAccount(execution, blocked ? null : account.id)
  const balance = summaries.get(account.id)?.balance ?? null
  const held = execution.positions(account.id).find((row) => row.instrument === instrument && !dec(row.qty).isZero())
  const orders = useLedgerRead(readReservationOrders)
  const sellableBalance = liveSellBalance(dec(held?.qty ?? '0'), orders, account.id, instrument)
  const spot = crypto && !margin ? paperSpotFunds(balance, snapshot?.spotAvailable ?? null, !!held) : null
  const available = margin ? paperMarginAvailable(account, snapshot) : spot ? spot.available : balance
  // A 股模拟盘：成交时机（#3044）。即时是 KatanaUI 的票据；次日开盘、今日收盘是集合竞价单（AuctionTicket）
  const [timing, setTiming] = useState<Timing>('now')
  const [feesOpen, setFeesOpen] = useState(false)
  // 按哪天几点成交要跟着时钟走：越过 9:30、15:00 那一刻几秒内换成下一次（规则表算，同服务撮合用的 nextAuction）
  const now = useNow(5_000, clockNow)
  const phase = ashare?.phase(now) ?? null
  // 今日收盘单只在交易时段收（同网关的 A 股规则）：午休、收盘以后、不开市的日子选不了，悬停写为什么
  const closeBlocked =
    ashare === null
      ? null
      : phase === 'break'
        ? t`午间休市（11:30–13:00），13:00 以后再下今日收盘单`
        : phase === 'open_auction' || phase === 'continuous' || phase === 'close_auction'
          ? null
          : t`今天的收盘集合竞价已经过了或今天不开市：用次日开盘单`
  const auctionTif = ashare && timing !== 'now' && !(timing === 'at_close' && closeBlocked) ? timing : null
  const auctionAt = ashare && auctionTif ? ashare.auction(auctionTif === 'at_open' ? 'open' : 'close', now) : null
  // 现货、股票不能卖空（合约能）：卖出侧只写现在能卖多少，一点都卖不了时卖出钮灰着写原因。
  const sellAt = sellMoment(auctionTif ?? 'now', now, auctionAt)
  const sellable = useSpotSellable(account.id, sellAt === null ? null : instrument, sellAt ?? undefined)
  const noSell = sellable?.blocked ?? null
  const ticketLabels =
    sellable === null
      ? labels
      : spotTicketLabels(
          labels,
          sellable.blocked === 'unknown' ? '—' : formatQty(sellable.qty, null),
          ashare ? t`股` : spec.base,
        )
  const freeCash = ashare ? parseDec(snapshot?.spotAvailable ?? '') : null
  const step = Number(spec.qtyStep) > 0 ? spec.qtyStep : (appQtyStep(instrument) ?? '0')
  // 票据先保留零股输入，申报时按方向检查整手和零头。
  const odd = ashare && oddLot(sellableBalance, dec(step), dec(spec.minQty ?? step)).gt(0)
  const kind = margin ? 'linear' : 'spot'
  // 票据的两格（开、平）都按吃单费率算，不少算；挂单收多少写在下面的费率行
  const taker = account.paper ? paperRatesFor(account.paper, kind, 'taker').commissionRate : '0'
  const maker = account.paper ? paperRatesFor(account.paper, kind, 'maker').commissionRate : '0'
  const fee = Number(taker)
  // 票据里选的模式与杠杆在提交时才存进账户，预估要按选的算
  const [picked, setPicked] = useState<{ mode?: 'cross' | 'isolated'; leverage?: number }>({})
  const fees = { open: fee, close: fee + Number(account.paper?.stampRate ?? 0) }
  const chart = usePaperChart(ctx, account.id, instrument, last, !!blocked, labels, {
    currency: account.currency,
    lotSize: Number(step),
    fees,
  })
  // 行情断开着：「平仓」页的市价单照收（仓位表也收），网关留着、行情回来按第一笔成交。票据按快照里停住的那个价折数量、估名义价值
  const stoppedPrice = snapshot?.positions.find((row) => row.ref === instrument)?.mark ?? null
  const closeLater = !last && !!margin && !!held && chart.closing && stoppedPrice !== null
  const price = last ?? (closeLater ? stoppedPrice : null)
  const serviceDown = useLocalServiceDisconnected()
  const disconnectNote = serviceDown ? t`本机服务断了，暂时不能下单。` : t`未连接本机服务，不能下单。`
  const locked =
    blocked ??
    (!trading.connected
      ? disconnectNote
      : !price || !(Number(price) > 0)
        ? (noPrice ?? t`等待最新价`)
        : available === null || (margin && !setting)
          ? t`等待账户资金和保证金设置`
          : null)
  const lockedNow = useRef(locked)
  useLayoutEffect(() => {
    lockedNow.current = locked
  }, [locked])
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const [pending, setPending] = useState<{ request: OrderRequest; lines: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const fail = (text: string) => setMessage({ text, bad: true })
  /** 这一下按钮有没有真的交出委托。 */
  const sent = useRef(false)
  const noOpenTime = t`查不到下一次开盘的时间，次日开盘单先不能下`
  // KatanaUI 0.8.0 只受控价格。沿用票据自身的开仓 / 限价切换，保留数量、杠杆和保护草稿。
  // 收到过图上点的价：这张票据就是限价单，不恢复上次的市价
  const priced = useRef(false)
  const receivePrice = useEffectEvent((quote: TicketPrice) => {
    priced.current = true
    if (quote.accountId !== account.id || quote.instrument !== instrument || blocked) return
    if (active.current && (pending || busy || chart.edit)) {
      fail(t`请先完成或放弃当前确认，再从图上选价`)
      return
    }
    const node = chart.root.current
    if (!node) return
    const select = (slot: string, label: string) => {
      const control = Array.from(node.querySelectorAll<HTMLButtonElement>(`[data-slot="${slot}"] button`)).find(
        (button) => button.textContent?.trim() === label,
      )
      if (
        control &&
        control.getAttribute('aria-selected') !== 'true' &&
        control.getAttribute('aria-pressed') !== 'true'
      )
        control.click()
    }
    select('ticket-action', labels.actions.open)
    select('ticket-type', labels.orderTypes.limit)
    chart.quoteLimit(quote.price)
    setMessage(null)
    requestAnimationFrame(() => {
      if (chart.root.current !== node || node.hidden) return
      const price = node.querySelector<HTMLInputElement>('input[data-slot="ticket-price"]')
      price?.focus({ preventScroll: true })
      price?.select()
    })
  })
  const waitingForTicket = !!(margin && !setting && !blocked)
  useLayoutEffect(() => {
    if (waitingForTicket) return
    return host.ticketPrices.subscribe(ctx.instance.id, (quote) => receivePrice(quote))
  }, [host, ctx.instance.id, waitingForTicket])
  const showOrders = () => {
    const shown = host.showPanel('accounts')
    if (!shown.ok) return fail(shown.message)
    if (!shown.id) return
    for (const [key, value] of [
      ['account', ''],
      ['accountList', false],
      ['allAccounts', false],
      ['orderHistory', true],
      ['accountTab', 'orders'],
    ] as const) {
      const changed = host.panelAction(shown.id, { type: 'set', key, value })
      if (!changed.ok) return fail(changed.message)
    }
  }
  const send = async (request: OrderRequest) => {
    if (!active.current) return
    // 预检、确认框等着的时候行情断了：不凭旧价发出去
    if (lockedNow.current) return fail(lockedNow.current)
    // 同上，可卖数也可能在这期间被别的卖单占满；次日开盘单按开盘那一刻算
    const clock = clockNow()
    const at = sellMoment(request.tif === 'at_open' ? 'at_open' : 'now', clock, ashare?.auction('open', clock) ?? null)
    if (at === null) return fail(noOpenTime)
    const rejected = sellRejection(host, request, at)
    if (rejected) return fail(rejected.message)
    setBusy(true)
    try {
      const result = await execution.place(request)
      if (!result.ok) return fail(result.message)
      if (!request.reduceOnly) rememberQty(instrument, request.qty)
      chart.submitted()
      setMessage({ text: t`已提交：${describeRequest(request)}`, bad: false })
    } finally {
      setBusy(false)
    }
  }
  const submitAuction = async (request: OrderRequest, notional: Dec) => {
    if (busy || pending || locked) return
    setMessage(null)
    setBusy(true)
    try {
      const checked = await execution.check(request)
      if (!active.current) return
      if (!checked.ok) return fail(checked.message)
      if (needsConfirm(host, notional)) {
        const value = formatMoneyAmount(notional.toFixed(), account.currency)
        setPending({
          request,
          lines: [
            account.name,
            code,
            describeRequest(request),
            t`名义价值约 ${value} ${account.currency}（按参考价估算）`,
          ],
        })
        return
      }
      await send(request)
    } finally {
      setBusy(false)
    }
  }
  const submit = async (draft: OrderDraft) => {
    if (busy || pending || locked || account.source !== 'paper') return
    const reducing = execution
      .positions(account.id)
      .find(
        (row) =>
          row.instrument === instrument &&
          (row.leg === 'net'
            ? (draft.side === 'sell') === dec(row.qty).gt(0)
            : row.leg === (draft.side === 'sell' ? 'long' : 'short')),
      )
    const request = paperRequest(draft, {
      account: account.id,
      instrument,
      contractSize: '1',
      qtyStep: step,
      ...(ashare
        ? { min: spec.minQty ?? step, balance: sellableBalance.toFixed() }
        : {
            minQty: spec.minQty ?? step,
            ...(reducing && (draft.reduceOnly || !spec.margin) ? { balance: dec(reducing.qty).abs().toFixed() } : {}),
          }),
      tickSize: spec.tickSize,
    })
    if (typeof request === 'string') return fail(request)
    const root = chart.root.current
    const exitsOn = !draft.reduceOnly && !!root?.querySelector('[role="switch"][aria-checked="true"]')
    // 止盈止损关着时，规则那几行也收起来了，留着的旧值不算
    if (auto && exitsOn) {
      const rule = resolveRule(auto, request.qty, spec.tickSize)
      if (!request.stopLoss || !rule) return fail(t`请先启用止盈止损，填写止损价和有效的移动或保本参数`)
      request.autoStop = rule
    }
    // 票据会把空值和无效输入略去。勾了保护时不允许悄悄发出一张裸单。
    if (exitsOn && root) {
      if (!request.takeProfit && !request.stopLoss) return fail(t`填写止盈或止损价`)
      for (const [slot, value] of [
        ['ticket-take-profit', request.takeProfit],
        ['ticket-stop-loss', request.stopLoss],
      ] as const) {
        const field = root.querySelector<HTMLInputElement>(`input[data-slot="${slot}"]`)
        if (field?.value.trim() && !value) return fail(t`检查止盈止损价格或跳数`)
      }
    }
    const buy = request.side === 'buy'
    const entry = dec(request.price ?? String((buy ? book?.ask : book?.bid) ?? price))
    if (request.takeProfit && (buy ? entry.gte(request.takeProfit) : entry.lte(request.takeProfit)))
      return fail(t`止盈会立刻成交，请核对方向和价格`)
    if (request.stopLoss && (buy ? entry.lte(request.stopLoss) : entry.gte(request.stopLoss)))
      return fail(t`止损会立刻触发，请核对方向和价格`)
    const notional = entry.times(request.qty)
    setMessage(null)
    setBusy(true)
    try {
      if (
        !draft.reduceOnly &&
        setting &&
        draft.marginMode &&
        (setting.mode !== draft.marginMode || setting.leverage !== draft.leverage)
      ) {
        const result = await applyMarginChange(execution, account.id, instrument, setting, {
          mode: draft.marginMode,
          leverage: draft.leverage,
        })
        if (!active.current) return
        if (!result.ok) return fail(result.message)
      }
      const checked = await execution.check(request)
      if (!active.current) return
      if (!checked.ok) return fail(checked.message)
      const immediate = detectImmediateExecution({
        type: draft.type,
        side: draft.side,
        price: request.price ?? '',
        stopPrice: '',
        book,
        last: String(price),
      })
      if (needsConfirm(host, notional) || immediate) {
        const value = formatMoneyAmount(notional.toFixed(), account.currency)
        setPending({
          request,
          lines: [
            account.name,
            code,
            describeRequest(request),
            ...(immediate ? [immediateWarningText(immediate, 'GTC', buy ? t`买入` : t`卖出`, String)] : []),
            ...(draft.reduceOnly ? [t`只减仓：不会开出反向仓位`] : []),
            t`名义价值约 ${value} ${account.currency}（估算）`,
          ],
        })
        return
      }
      await send(request)
    } finally {
      setBusy(false)
    }
  }
  const action = pending
    ? (pending.request.reduceOnly ? labels.submitClose : margin ? labels.submit : labels)[pending.request.side]
    : ''
  const triggers = execution.triggerTypesOf(account)
  return (
    <div
      className="kc-ot kc-paper-ticket"
      data-fees-open={feesOpen || undefined}
      data-sellable={sellable?.qty}
      data-no-sell={noSell ? true : undefined}
    >
      <header className="kc-ot-top">
        <span className="kc-ot-symbol">{code}</span>
        {choices.length > 1 ? (
          <Select
            label={t`下单账户`}
            value={account.id}
            options={choices.map((item) => [item.id, item.name] as const)}
            onValue={host.setTradeAccount}
          />
        ) : (
          <span className="kc-ot-account">{account.name}</span>
        )}
        <AccountModeTag source={account.source} />
        {account.source === 'paper' && !blocked && !chart.edit && !pending && (
          <Popover>
            <PopoverTrigger className={iconButtonClass()} aria-label={t`从图表带入限价`}>
              <ChartCandlestick aria-hidden="true" size={16} />
            </PopoverTrigger>
            <PopoverContent align="end" aria-label={t`从图表带入限价`}>
              <p>{t`在同品种图上右键或点价格轴「＋」，选「在 … 下单」。`}</p>
              <p>{t`只填入限价，仍需在票据中点下单。`}</p>
            </PopoverContent>
          </Popover>
        )}
      </header>
      {openMarket && (
        <Button
          onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', add: { paperMarket: openMarket } })}
        >
          {t`开加密模拟盘账户`}
        </Button>
      )}
      {crypto && !chart.edit && !pending && !busy && (
        <SliceFields method={null} change={onMethod} step={step} tick={spec.tickSize} base={spec.base} last={last} />
      )}
      {ashare && (
        <div className="kc-auction-timing">
          <Segmented
            size="sm"
            label={t`成交时机`}
            value={timing}
            options={[
              ['now', t`即时`],
              ['at_open', t`次日开盘`],
              ['at_close', t`今日收盘`],
            ]}
            disabled={closeBlocked ? { at_close: closeBlocked } : undefined}
            onValue={(next) => setTiming(next === 'at_open' || next === 'at_close' ? next : 'now')}
          />
        </div>
      )}
      {message && (
        <div className="kc-ot-feedback">
          <FormMessage text={message.text} bad={message.bad} />
          {!message.bad && <Button size="sm" onClick={showOrders}>{t`查看委托`}</Button>}
        </div>
      )}
      {chart.edit && (
        <OrderEditCard
          edit={chart.edit}
          code={code}
          format={(value) => formatPrice(value, places)}
          onDecide={chart.decide}
          onLegs={(order, change) =>
            void execution
              .setBrackets(order, change)
              .then((result) => (result.ok ? setMessage({ text: t`止盈止损已改`, bad: false }) : fail(result.message)))
          }
        />
      )}
      {auctionTif && account.paper && (
        <AuctionTicket
          key={auctionTif}
          account={{ id: account.id, currency: account.currency, paper: account.paper }}
          instrument={instrument}
          tif={auctionTif}
          last={last}
          tickSize={spec.tickSize}
          lot={{ min: Number(spec.minQty ?? step), step: Number(step) }}
          available={freeCash}
          held={sellableBalance}
          sellable={sellable}
          target={auctionAt}
          pricePlaces={places}
          defaultQty={rememberedQty(instrument) ?? spec.minQty ?? step}
          busy={busy || !!pending}
          locked={blocked ?? (!trading.connected ? disconnectNote : sellAt === null ? noOpenTime : noPrice)}
          onSubmit={(request, notional) => void submitAuction(request, notional)}
        />
      )}
      <div ref={chart.root} hidden={!!chart.edit || auctionTif !== null}>
        {trading.connected && trading.locked && (
          <p className="kc-ot-locked">{t`交易已锁定：开仓、加仓、反手会被拒，只能减仓；先在顶栏解锁。`}</p>
        )}
        {spot?.capped && (
          <p className="kc-ot-fees" data-slot="ticket-spot-available">
            {t`买入最多能花 ${formatMoneyAmount(spot.capped, account.currency)} ${account.currency}：其余被合约保证金、浮亏、现货和挂单占着`}
          </p>
        )}
        {/* 本机模拟盘的规格和台账都以基础币 / 股记量，目录已折入合约乘数。 */}
        {margin && !setting && !blocked ? (
          <p role="status" className="kc-ot-locked">
            {locked}
          </p>
        ) : (
          // 数量空着按下单钮，组件只把光标带过去、不回调：这里收掉上一笔的回执，写明没下单。
          <div
            className="kc-ot-form"
            onClickCapture={() => {
              sent.current = false
            }}
            onClick={(event) => {
              const pressed = (event.target as Element).closest('[data-slot="ticket-submit"]')
              if (pressed && !pressed.ariaBusy && !sent.current) fail(t`没有下单：先填数量`)
            }}
          >
            <LinkGroupProvider hub={hoverHub} dataLink={hoverDataLink}>
              <OrderTicket
                instrument={{
                  symbol: instrument,
                  base: spec.base,
                  quote: account.currency,
                  contractValue: 1,
                  lotSize: odd ? 1 : Number(step),
                  minSize: odd ? 1 : Number(spec.minQty ?? step),
                  tickSize: Number(spec.tickSize),
                  sizeUnit: spec.base,
                }}
                account={{
                  available: Number(available ?? 0),
                  fees,
                  ...(held?.avgPrice
                    ? {
                        position: {
                          side: dec(held.qty).gt(0) ? 'buy' : 'sell',
                          size: Math.abs(Number(held.qty)),
                          entryPrice: Number(held.avgPrice),
                        },
                      }
                    : {}),
                }}
                market={{
                  last: Number(price),
                  // 断开以后盘口也是旧的，跟着停住的价走
                  ...(last && book?.bid ? { bid: book.bid } : {}),
                  ...(last && book?.ask ? { ask: book.ask } : {}),
                }}
                hedged={!!margin}
                onLeverageChange={(leverage) => setPicked((old) => ({ ...old, leverage }))}
                onMarginModeChange={(mode) => setPicked((old) => ({ ...old, mode }))}
                maxLeverage={setting?.maxLeverage}
                defaultLeverage={setting?.leverage}
                marginModes={
                  setting ? (setting.mode === 'cross' ? ['cross', 'isolated'] : ['isolated', 'cross']) : undefined
                }
                defaultSizingMode="quantity"
                defaultAmount={
                  rememberedQty(instrument) ?? spec.minQty ?? (Number(step) > 0 ? step : appDefaultQty(instrument))
                }
                price={{ buy: chart.price }}
                onPriceChange={chart.onPriceChange}
                stopCustody="local"
                triggerPriceTypes={triggers.length > 1 ? triggers : undefined}
                labels={
                  closeLater
                    ? {
                        ...ticketLabels,
                        submitClose: {
                          buy: t`${labels.submitClose.buy} · 恢复后成交`,
                          sell: t`${labels.submitClose.sell} · 恢复后成交`,
                        },
                      }
                    : margin
                      ? labels
                      : { ...ticketLabels, submit: { buy: labels.buy, sell: labels.sell } }
                }
                locale={i18n.locale}
                locked={!!locked || !!chart.conflict}
                lockedReason={locked ?? chart.conflict ?? undefined}
                submitting={busy}
                onSubmit={(draft) => {
                  sent.current = true
                  void submit(draft)
                }}
              />
            </LinkGroupProvider>
          </div>
        )}
        {chart.stopRow &&
          createPortal(
            <div className="kc-auto-slot">
              <AutoStopFields
                value={auto}
                change={setAuto}
                enabled={!!chart.fields?.stopLoss}
                tick={spec.tickSize}
                qty={chart.fields?.qty ?? ''}
                stop={chart.fields?.stopLoss ?? ''}
                cost={chart.entry ?? ''}
                long={Number(chart.fields?.stopLoss) < Number(chart.entry)}
                last={null}
              />
              <div className="kc-auto-tools">
                <Select
                  label={t`止损规则模板`}
                  value={null}
                  placeholder={t`套用止损规则…`}
                  options={templates.filter((x) => x.autoStop && !x.levels).map((x) => [x.id, x.name] as const)}
                  onValue={(id) => setAuto(templates.find((x) => x.id === id)?.autoStop)}
                />
                <Button
                  size="sm"
                  disabled={!isAutoRule(auto)}
                  onClick={() => {
                    if (!auto) return
                    const unit = { ticks: t`跳`, percent: '%', money: ` ${account.currency}` }
                    const { trailing, breakeven } = auto
                    const name = [
                      breakeven
                        ? t`到 ${breakeven.after}${unit[breakeven.unit]} 保本 +${breakeven.offset}${unit[breakeven.unit]}`
                        : '',
                      trailing
                        ? t`每走 ${trailing.distance}${unit[trailing.unit]} 移 ${trailing.step}${unit[trailing.unit]}`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                    setTemplates(
                      saveExitTemplate({
                        id: String(Date.now()),
                        name,
                        mode: 'ticks',
                        takeProfit: '',
                        stopLoss: '',
                        watchMode: 'last',
                        autoCancel: true,
                        autoStop: auto,
                      }),
                    )
                  }}
                >{t`保存止损规则`}</Button>
              </div>
            </div>,
            chart.stopRow,
          )}
        {!(margin && !setting && !blocked) && <TicketTypeMemory panel={ctx.instance.id} priced={priced} />}
        {noSell && <BlockedSell root={chart.root} label={labels.sell} reason={noSellableNote(noSell)} />}
        {closeLater && !locked && (
          <p role="status" className="kc-ot-fees" data-slot="ticket-close-later">
            {t`行情断开着：平仓单现在就收，恢复后按第一笔行情成交；上面的金额按停住的价估。`}
          </p>
        )}
        {margin && setting && !blocked && (
          <LiquidationAfter
            execution={execution}
            account={account.id}
            instrument={instrument}
            setting={{ ...setting, ...picked }}
            fields={chart.fields}
            price={chart.price}
            last={last}
            book={{ bid: book?.bid ?? null, ask: book?.ask ?? null }}
            sizing={{
              fees,
              spec: { contractValue: 1, lotSize: Number(step), minSize: Number(spec.minQty ?? step) },
              available: Number(available ?? 0),
            }}
            labels={labels}
            places={places}
          />
        )}
        {account.paper?.market === 'crypto' && <FeeTiers maker={maker} taker={taker} perp={!!margin} />}
        <Button
          className="kc-ot-fees-toggle"
          size="sm"
          variant="ghost"
          aria-expanded={feesOpen}
          onClick={() => setFeesOpen(!feesOpen)}
        >
          {t`费用明细`}
        </Button>
      </div>
      {pending && (
        <ConfirmOrder
          side={pending.request.side}
          title={t`确认${action} ${code}`}
          lines={pending.lines}
          description={t`请核对价格和数量，确认后经执行网关下单。`}
          confirmLabel={action}
          onClose={() => setPending(null)}
          onConfirm={() => {
            setPending(null)
            void send(pending.request)
          }}
        />
      )}
    </div>
  )
}
