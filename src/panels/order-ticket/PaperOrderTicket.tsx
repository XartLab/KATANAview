// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { ChartCandlestick } from 'lucide-react'
import { iconButtonClass } from '../../ui/IconButton'
import { OrderTicket, type OrderDraft } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useContext, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { dec, formatMoneyAmount, formatPrice, type Account } from '@katanaview/ledger'
import type { TicketPrice } from '../kit/order/ticket-price'
import type { OrderRequest } from '../../execution/client'
import { appDefaultQty, appQtyStep } from '../../execution/replay-hints'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { ConfirmOrder } from '../kit/order/ConfirmOrder'
import { needsConfirm } from '../kit/order/confirm-rule'
import { PaperQuantityContext } from '../kit/order/last-qty'
import { describeRequest } from '../kit/order/order-ticket-model'
import type { TopOfBook } from '../kit/order/order-ticket-offset'
import type { TradingState } from '../kit/order/use-trading'
import { FormMessage } from '../ledger-tables/FormMessage'
import { instrumentCode, readSummaries } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { useMarginAccount } from '../ledger-tables/use-margin-account'
import { AccountModeTag } from './AccountModeTag'
import { applyMarginChange } from './margin-change'
import { OrderEditCard } from './OrderEditCard'
import { paperRequest } from './paper-draft'
import { paperTicketLabels } from './paper-ticket-labels'
import { paperMarginAvailable } from './ticket-actions'
import { useMarginSetting } from './use-margin-read'
import { usePaperChart } from './use-paper-chart'

type Props = {
  ctx: PanelContext
  account: Account
  choices: Account[]
  trading: TradingState
  instrument: string
  spec: { tickSize: string; qtyStep: string; minQty?: string; base: string; margin?: boolean }
  last: string | null
  book: TopOfBook | null
  blocked: string | null
  openMarket: 'crypto' | null
}

// design/account-board/PaperTicket.tsx 用的同一个 0.8.0 票据。工作台只接台账、联动与执行网关。
// 切换账户或品种须由父组件换 key，预检回包不得提交到切换前的账户。
export function PaperOrderTicket({
  ctx,
  account,
  choices,
  trading,
  instrument,
  spec,
  last,
  book,
  blocked,
  openMarket,
}: Props) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const { rememberedQty, rememberQty } = useContext(PaperQuantityContext)
  const { execution } = host
  const code = instrumentCode(instrument)
  const labels = paperTicketLabels()
  const { price: places } = useInstrumentPlaces()(instrument)
  const confirmAbove = useSelector(host.store, (s) => s.prefs.confirmAbove)
  const version = useSelector(execution.store, (s) => s.version)
  const quoteVersion = useSelector(execution.store, (s) => s.quoteVersion)
  const summaries = useLedgerRead(readSummaries)
  const margin = spec.margin && account.paper?.market === 'crypto'
  const { setting } = useMarginSetting(execution, account.id, instrument, !!margin && trading.connected && !blocked)
  const trigger = useMemo(
    () => ({ version, quoteVersion, summaries, setting }),
    [version, quoteVersion, summaries, setting],
  )
  const snapshot = useMarginAccount(execution, margin && trading.connected && !blocked ? account.id : null, trigger)
  const available = margin ? paperMarginAvailable(account, snapshot) : (summaries.get(account.id)?.balance ?? null)
  const held = execution.positions(account.id).find((row) => row.instrument === instrument && !dec(row.qty).isZero())
  const step = Number(spec.qtyStep) > 0 ? spec.qtyStep : (appQtyStep(instrument) ?? '0')
  const fee = Number(account.paper?.commissionRate ?? 0)
  const locked =
    blocked ??
    (!trading.connected
      ? t`未连接本机服务，不能下单。`
      : !last || !(Number(last) > 0)
        ? t`等待最新价`
        : available === null || (margin && !setting)
          ? t`等待账户资金和保证金设置`
          : null)
  const fees = { open: fee, close: fee + Number(account.paper?.stampRate ?? 0) }
  const chart = usePaperChart(ctx, account.id, instrument, last, !!blocked, labels, {
    currency: account.currency,
    lotSize: Number(step),
    fees,
  })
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
  // KatanaUI 0.8.0 只受控价格。沿用票据自身的开仓 / 限价切换，保留数量、杠杆和保护草稿。
  const receivePrice = useEffectEvent((quote: TicketPrice) => {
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
      ['orderHistory', true],
      ['accountTab', 'orders'],
    ] as const) {
      const changed = host.panelAction(shown.id, { type: 'set', key, value })
      if (!changed.ok) return fail(changed.message)
    }
  }
  const send = async (request: OrderRequest) => {
    if (!active.current || locked) return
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
  const submit = async (draft: OrderDraft) => {
    if (busy || pending || locked || account.source !== 'paper') return
    const request = paperRequest(draft, {
      account: account.id,
      instrument,
      contractSize: '1',
      qtyStep: step,
      tickSize: spec.tickSize,
    })
    if (typeof request === 'string') return fail(request)
    // 票据会把空值和无效输入略去。勾了保护时不允许悄悄发出一张裸单。
    if (!draft.reduceOnly && chart.root.current?.querySelector('[role="switch"][aria-checked="true"]')) {
      if (!request.takeProfit && !request.stopLoss) return fail(t`填写止盈或止损价`)
      for (const [slot, value] of [
        ['ticket-take-profit', request.takeProfit],
        ['ticket-stop-loss', request.stopLoss],
      ] as const) {
        const field = chart.root.current.querySelector<HTMLInputElement>(`input[data-slot="${slot}"]`)
        if (field?.value.trim() && !value) return fail(t`检查止盈止损价格或跳数`)
      }
    }
    const buy = request.side === 'buy'
    const entry = dec(request.price ?? String((buy ? book?.ask : book?.bid) ?? last))
    if (request.takeProfit && (buy ? entry.gte(request.takeProfit) : entry.lte(request.takeProfit)))
      return fail(buy ? t`止盈要高于入场价` : t`止盈要低于入场价`)
    if (request.stopLoss && (buy ? entry.lte(request.stopLoss) : entry.gte(request.stopLoss)))
      return fail(buy ? t`止损要低于入场价` : t`止损要高于入场价`)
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
      if (needsConfirm(host, notional)) {
        const value = formatMoneyAmount(notional.toFixed(), account.currency)
        setPending({
          request,
          lines: [
            account.name,
            code,
            describeRequest(request),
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
    <div className="kc-ot kc-paper-ticket">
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
            <PopoverContent variant="menu" align="end" aria-label={t`从图表带入限价`}>
              <p>{t`在同品种图表上右键，或点价格轴旁的「＋」，选择「在 … 下单」。`}</p>
              <p>{t`只带入限价，仍需在票据中确认下单。`}</p>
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
      <div ref={chart.root} hidden={!!chart.edit}>
        {trading.connected && trading.locked && (
          <p className="kc-ot-locked">{t`交易已锁定：开仓、加仓、反手会被拒，只能减仓；先在顶栏解锁。`}</p>
        )}
        {/* 本机模拟盘的规格和台账都以基础币 / 股记量，目录已折入合约乘数。 */}
        {margin && !setting && !blocked ? (
          <p role="status" className="kc-ot-locked">
            {locked}
          </p>
        ) : (
          <OrderTicket
            instrument={{
              symbol: instrument,
              base: spec.base,
              quote: account.currency,
              contractValue: 1,
              lotSize: Number(step),
              minSize: Number(spec.minQty ?? step),
              tickSize: Number(spec.tickSize),
              sizeUnit: spec.base,
            }}
            account={{
              available: Number(available ?? 0),
              fees,
              ...(setting?.brackets[0] ? { maintenanceMarginRate: Number(setting.brackets[0].rate) } : {}),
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
              last: Number(last),
              ...(book?.bid ? { bid: book.bid } : {}),
              ...(book?.ask ? { ask: book.ask } : {}),
            }}
            hedged={!!margin}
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
            labels={margin ? labels : { ...labels, submit: { buy: labels.buy, sell: labels.sell } }}
            locale={i18n.locale}
            locked={!!locked || !!chart.conflict}
            lockedReason={locked ?? chart.conflict ?? undefined}
            submitting={busy}
            onSubmit={(draft) => void submit(draft)}
          />
        )}
      </div>
      {pending && (
        <ConfirmOrder
          side={pending.request.side}
          title={t`确认${action} ${code}`}
          lines={pending.lines}
          description={t`名义价值超过设置里的确认门槛（${confirmAbove} ${account.currency}），确认后经执行网关下单。`}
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
