// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Main interactive order ticket form (replay and exchange accounts).
 *
 * Uses `useTicketFormState` for deterministic UI state transitions,
 * `computeTicketLeg` for pure side-leg calculation, and delegates presentation
 * sections to focused sub-components.
 */
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  dec,
  formatMoneyAmount,
  formatPrice,
  formatQty,
  parseDec,
  type Account,
  type Dec,
  type OrderType,
  type Side,
  type SliceMethod,
  type TriggerPxType,
  liveSellBalance,
} from '@katanaview/ledger'
import { currentReplay, subscribeReplay } from '../../connections/sources/replay'
import type { OrderRequest, Tif } from '../../execution/client'
import { appQtyStep } from '../../execution/replay-hints'
import { textOf, textOptions } from '../../i18n/text'
import { Checkbox } from '../../ui/Checkbox'
import { SliceFields } from './SliceFields'
import { methodNames, missingSliceField, oversizeSlice, slicePreview, twapPreview } from './slice-method'
import { Segmented } from '../../ui/Segmented'
import { usePanelHost } from '../kit/host'
import { ConfirmOrder } from '../kit/order/ConfirmOrder'
import { needsConfirm } from '../kit/order/confirm-rule'
import { heldBooks } from '../kit/order/held-books'
import { rememberQty } from '../kit/order/last-qty'
import { defaultQty } from '../kit/order/order-qty'
import {
  describeRequest,
  ENTRY_TABS,
  entryOf,
  exitsAllowed,
  hasTif,
  isOrderType,
  needsStop,
  tabOf,
  typeName,
} from '../kit/order/order-ticket-model'
import type { TopOfBook } from '../kit/order/order-ticket-offset'
import {
  contractsForPct,
  floorToStep,
  fromContracts,
  isMoneyUnit,
  isQtyUnit,
  pctOfAvailable,
  requestText,
  toContracts,
  UNIT_NAMES,
  clearQty,
  readQty,
  writeQty,
  unitFor,
  unitsOf,
  unitText,
  type QtyBasis,
  type QtyUnit,
} from '../kit/order/order-ticket-qty'
import type { TradingState } from '../kit/order/use-trading'
import type { PanelContext } from '../kit/types'
import { instrumentCode, readSpecs, readReservationOrders, readSummaries } from '../ledger-tables/ledger-view'
import { estimateLiquidation, liquidationText } from '../ledger-tables/position-risk'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { useMarginAccount } from '../ledger-tables/use-margin-account'
import { coinAvailable } from './coin-available'
import { ExitFields } from './ExitFields'
import { AutoStopFields } from '../ledger-tables/AutoStopFields'
import { isAutoRule } from '../ledger-tables/auto-rule'
import { loadExitTemplates, saveExitTemplate, type ExitStrategyTemplate } from '../ledger-tables/exit-templates'
import { immediateWarningText } from './immediate-exec'
import { LeverageDialog } from './LeverageDialog'
import { OrderEditCard } from './OrderEditCard'
import { QtyBlock } from './QtyBlock'
import {
  ACTIONS,
  actionName,
  isAction,
  layoutOf,
  midpointPrice,
  paperMarginAvailable,
  PRICE_PICKS,
  type PricePick,
  type TicketAction,
} from './ticket-actions'
import {
  computeFieldReadout,
  computeFlippedFieldValue,
  computeTicketLeg,
  resolvePriceFromLast,
  stopConfirmation,
  type TicketLeg,
  type TicketLegContext,
} from './ticket-leg'
import type { TicketSpec } from './ticket-spec'
import { TicketAccountBar, TicketFormHeader } from './TicketFormHeader'
import { TicketFundsAndPriceSection } from './TicketFundsAndPriceSection'
import { TicketSubmitFooter } from './TicketSubmitFooter'
import { TifRow } from './TifRow'
import { useChartDraft, type DraftField } from './use-chart-draft'
import { useMarginEstimate, useMarginSetting } from './use-margin-read'
import { useTicketFormState, type TicketPrices } from './use-ticket-form-state'

const MARGIN_KINDS: readonly string[] = ['linear', 'inverse', 'future']

function spotAvailable(account: Account, summary: { balance: string } | undefined): string | null {
  if (account.venue)
    return account.venue.balances?.items.find((item) => item.ccy === account.currency)?.available ?? null
  return summary?.balance ?? null
}

/** Props for OrderTicketForm. */
export interface OrderTicketFormProps {
  readonly algorithm?: { noChase?: boolean; method: SliceMethod | null; change: (method: SliceMethod | null) => void }
  readonly ctx: PanelContext
  readonly trading: TradingState
  readonly account: Account
  readonly choices: Account[]
  readonly instrument: string
  readonly last: string | null
  readonly noPrice?: string | null
  readonly spec?: TicketSpec
  readonly openMarket?: 'crypto' | null
  readonly blocked?: string | null
  readonly book?: TopOfBook | null
}

/**
 * Stateful order ticket form coordinating pre-trade checks, margin estimates,
 * chart draft synchronization, and order submission through `host.execution`.
 */
export function OrderTicketForm({
  algorithm,
  ctx,
  trading,
  account,
  choices,
  instrument,
  last,
  noPrice = null,
  spec: given,
  openMarket = null,
  blocked = null,
  book = null,
}: OrderTicketFormProps) {
  const { t } = useLingui()
  const host = usePanelHost()
  const specs = useLedgerRead(readSpecs)
  const places = useInstrumentPlaces()
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const noPriceNow = useRef(noPrice)
  useLayoutEffect(() => {
    noPriceNow.current = noPrice
  }, [noPrice])

  const { state, dispatch } = useTicketFormState(instrument, last)
  const {
    action,
    prices,
    exitsOn,
    previewSide,
    triggers,
    byTicks,
    byPercent,
    ocoEnabled,
    ocoGroupId,
    closeOnTrigger,
    watchMode,
    bbo,
    closeTyped: closeEntry,
    reduceChecked,
    message,
    confirming,
    levering,
    pickedTif,
    busy,
    placedDraft,
  } = state

  const [exitTemplates, setExitTemplates] = useState<readonly ExitStrategyTemplate[]>(() => loadExitTemplates())

  const nativeBracketAttach = useSelector(host.store, (s) => s.prefs.nativeBracketAttach)
  const replayNow = useSyncExternalStore(subscribeReplay, currentReplay)

  const spec: TicketSpec | undefined = given ?? specs.get(instrument)
  const { price: pricePlaces, qty: qtyPlaces } = places(instrument)
  const code = instrumentCode(instrument)
  const currency = account.currency
  const method = algorithm?.method
  const forceClose = method?.kind === 'close_chase'
  const type: OrderType = method ? 'limit' : isOrderType(ctx.settings.type) ? ctx.settings.type : 'limit'
  const tick = spec?.tickSize ?? '0'
  const exitsOk = !method && exitsAllowed(type)
  const margin = spec?.margin ?? MARGIN_KINDS.includes(specs.get(instrument)?.kind ?? 'spot')
  const layout = layoutOf(margin, account.positionMode)
  const mode: TicketAction = forceClose ? 'close' : layout === 'tabs' ? action : 'open'
  const closing = mode === 'close'
  const reducing = closing || (layout === 'reduce' && reduceChecked)
  const faceValue = given?.faceValue ?? null
  const riskQty = !method && ctx.settings.riskQty === true
  // 拆单的每笔数量按币填，总数量也只按币，免得一处张一处币
  const unit = method ? 'base' : unitFor(ctx.settings.qtyUnit, margin, faceValue !== null, riskQty)
  const { typed, refill: openRefill } = readQty(ctx.settings.qtyEntry, unit)
  const fallbackQty = defaultQty(instrument, given?.minQty)
  const closeUnit: QtyUnit = isMoneyUnit(unit) ? 'base' : unit
  const { typed: closeTyped, refill: closeRefill } = readQty(closeEntry, closeUnit)
  const refill = closing ? closeRefill : openRefill
  const { setting, reload: reloadMargin } = useMarginSetting(host.execution, account.id, instrument, trading.connected)
  const qtyStep = parseDec(spec?.qtyStep ?? '0')?.gt(0) ? spec!.qtyStep : (appQtyStep(instrument) ?? '0')
  const contractSize = spec?.contractSize ?? '1'
  const contractIsRequestUnit = faceValue !== null && parseDec(faceValue)?.eq(parseDec(contractSize) ?? 0) === true
  const tifs = host.execution.tifsOf(account)
  const triggerTypes = host.execution.triggerTypesOf(account)
  const triggerOf = (key: 'takeProfit' | 'stopLoss'): TriggerPxType =>
    triggerTypes.includes(triggers[key]) ? triggers[key] : 'last'
  const tif: Tif = !method && tifs.includes(pickedTif) ? pickedTif : 'GTC'
  const baseName = spec?.base ?? (specs.get(instrument)?.kind === 'stock' ? t`股` : t`币`)

  const [position = null, ...others] = heldBooks(host.execution, account.id, instrument)
  const orders = useLedgerRead(readReservationOrders)
  const held = position ? dec(position.qty) : null
  const balance =
    held?.gt(0) && specs.get(instrument)?.kind === 'stock'
      ? liveSellBalance(held, orders, account.id, instrument)
      : held
  const pnl = position?.unrealized ? dec(position.unrealized.amount) : null

  const neutralPrice = resolvePriceFromLast('price', prices, byTicks, last, tick)
  const stopPrice = resolvePriceFromLast('stopPrice', prices, byTicks, last, tick)

  const legContext: TicketLegContext = {
    method,
    account,
    instrument,
    type,
    tif,
    last,
    tick,
    book,
    bbo,
    prices,
    byTicks,
    triggers,
    triggerTypes,
    exitsOk,
    exitsOn,
    autoStop: state.autoStop,
    closing,
    reducing,
    margin,
    contractSize,
    faceValue,
    contractIsRequestUnit,
    qtyStep,
    minQty: spec?.minQty,
    qtyPlaces,
    leverage: setting?.leverage ?? null,
    held: balance,
    otherBookCount: others.length,
    typed,
    closeTyped,
    refill,
    fallbackQty,
    unit,
    closeUnit,
    byPercent,
    ocoGroupId: !method && ocoEnabled ? ocoGroupId : null,
    closeOnTrigger: !method && closeOnTrigger,
  }
  const missing = method ? missingSliceField(method) : null
  const buy = computeTicketLeg(legContext, 'buy')
  const sell = computeTicketLeg(legContext, 'sell')
  const legs = { buy, sell }

  const scope = { account: account.id, instrument }
  const buyMargin = useMarginEstimate(
    host.execution,
    typeof buy.request === 'string' || reducing || missing ? null : buy.request,
    last,
    setting,
    scope,
  )
  const sellMargin = useMarginEstimate(
    host.execution,
    typeof sell.request === 'string' || reducing || missing ? null : sell.request,
    last,
    setting,
    scope,
  )
  const summaries = useLedgerRead(readSummaries)
  const paperMargin = margin && account.source === 'paper' && account.paper?.market === 'crypto'
  useSelector(host.execution.store, (s) => s.version)
  useSelector(host.execution.store, (s) => s.quoteVersion)
  const snapshot = useMarginAccount(host.execution, paperMargin ? account.id : null)
  const available = paperMargin
    ? paperMarginAvailable(account, snapshot)
    : margin
      ? (given?.demoAvailable ?? buyMargin.availableBefore ?? sellMargin.availableBefore)
      : spotAvailable(account, summaries.get(account.id))
  const coins = !margin && account.venue && spec?.base ? coinAvailable(account, spec.base) : null
  const neutral: QtyBasis = {
    ...buy.basis,
    price: method ? buy.basis.price : (entryOf(type, { price: neutralPrice, stopPrice }, last)?.toFixed() ?? last),
  }
  const maxOpen = (leg: TicketLeg) => contractsForPct(100, available, leg.basis, qtyStep)

  const money = (value: Dec | null) => (value === null ? null : formatMoneyAmount(value.toFixed(), currency))
  const signed = (value: Dec) =>
    `${value.gt(0) ? '+' : value.lt(0) ? '−' : ''}${formatMoneyAmount(value.abs().toFixed(), currency)} ${currency}`
  const priceText = (value: string) => (parseDec(value.trim()) ? formatPrice(value.trim(), pricePlaces) : value)
  const filled = (value: string) => (value.trim() === '' ? '—' : priceText(value))

  const unitName = (id: QtyUnit) =>
    id === 'base'
      ? baseName
      : isMoneyUnit(id)
        ? `${textOf(UNIT_NAMES.find(([key]) => key === id)![1])} ${currency}`
        : textOf(UNIT_NAMES.find(([key]) => key === id)![1])
  const clearError = () => dispatch({ type: 'setMessage', message: null })
  const setTyped = (value: string) => {
    clearError()
    ctx.dispatch({ type: 'set', key: 'qtyEntry', value: writeQty(value, unit) })
  }
  const setCloseTyped = (value: string, clear = false) =>
    dispatch({ type: 'setCloseTyped', value: writeQty(value, closeUnit), clearError: clear })
  const shownUnit = closing ? closeUnit : unit
  const changeUnit = (next: string) => {
    if (next !== shownUnit && isQtyUnit(next)) ctx.dispatch({ type: 'set', key: 'qtyUnit', value: next })
  }
  // 单位设置一变就清空填的数（#3460），不按价格换算，换算会让下单数量悄悄变。开仓的数存在面板设置里，由 spec 的
  // resetOnChange 在写设置时清；平仓的数只在这张表单里，盯着设置清。换品种不改这项设置，由 readQty 按单位拦。
  const savedUnit = ctx.settings.qtyUnit
  const seenUnit = useRef(savedUnit)
  useLayoutEffect(() => {
    if (seenUnit.current === savedUnit) return
    seenUnit.current = savedUnit
    dispatch({ type: 'setCloseTyped', value: clearQty(closeEntry) })
  })
  const closeBase = balance ? balance.abs() : null
  const closeQty = parseDec(closeTyped.trim())
  const closeContracts = closeQty ? toContracts(closeQty, closeUnit, neutral) : closeRefill ? dec('0') : closeBase
  const pct = closing
    ? closeBase && closeBase.gt(0)
      ? (closeContracts ?? closeBase).div(closeBase).times(100).toNumber()
      : null
    : pctOfAvailable(parseDec(buy.qty.trim()), available, neutral)
  const setPct = (value: number) => {
    if (closing) {
      if (!closeBase) return
      if (value === 100) return setCloseTyped('')
      const contracts = floorToStep(closeBase.times(value).div(100), qtyStep, spec?.minQty)
      const shown = fromContracts(contracts, closeUnit, neutral)
      if (shown) setCloseTyped(unitText(shown, closeUnit, neutral, qtyStep, 'nearest'))
      return
    }
    const contracts = contractsForPct(value, available, neutral, qtyStep)
    const shown = contracts ? fromContracts(contracts, unit, neutral) : null
    if (contracts && shown) setTyped(unitText(shown, unit, neutral, qtyStep, 'up'))
  }
  const stepIn = (to: QtyUnit) => {
    if (to !== 'base' && to !== 'contract') return '1'
    const one = parseDec(qtyStep)?.gt(0) ? qtyStep : '1'
    return fromContracts(dec(one), to, neutral)?.toFixed() ?? '0'
  }
  const placeholderQty = refill
    ? ''
    : closing
      ? closeBase
        ? t`全部 ${requestText(closeBase.toFixed(), closeUnit, neutral, qtyStep)}`
        : ''
      : requestText(fallbackQty, unit, neutral, qtyStep)
  const qtyHint = refill
    ? t`单位已换成 ${unitName(shownUnit)}，请重新填数量`
    : closing
      ? null
      : typed.trim() === '' || unit === 'base' || (unit === 'contract' && contractIsRequestUnit)
        ? null
        : buy.coins && buy.quantity
          ? t`实际下单 ${formatQty(buy.coins.toFixed(), qtyPlaces)} ${baseName}`
          : unit === 'risk' && !exitsOn
            ? t`开止盈止损、填止损才能按风险金额算数量`
            : unit === 'risk'
              ? t`按风险金额：开多、开空各按自己的止损算`
              : t`换算不出数量：缺价格，或不足一个最小下单量`

  const setPrice = (key: keyof TicketPrices) => (value: string) => dispatch({ type: 'setPrice', key, value })
  const setType = (value: string) => ctx.dispatch({ type: 'set', key: 'type', value })
  const sharedEntry = buy.entry ?? sell.entry
  const readout = (key: keyof TicketPrices) =>
    computeFieldReadout(key, prices, byTicks, last, tick, pricePlaces, sharedEntry)
  const flip = (key: keyof TicketPrices) => () =>
    dispatch({
      type: 'flipTicks',
      key,
      nextValue: computeFlippedFieldValue(key, prices, byTicks, last, tick, sharedEntry),
    })
  const stepOf = (key: keyof TicketPrices) => (byTicks[key] ? '1' : tick)
  const midpoint = type === 'limit' ? midpointPrice(book, tick) : null
  const pick = (choice: PricePick) => {
    if (choice === 'last' || choice === 'mid') {
      if (choice === 'mid' && midpoint === null) return
      dispatch({ type: 'pickPriceValue', price: (choice === 'mid' ? midpoint : last) ?? '' })
      return
    }
    dispatch({ type: 'toggleBbo', mode: choice })
  }

  const sideName = (side: Side) => textOf(actionName(mode, side, layout === 'tabs'))
  const atOf = (leg: TicketLeg) =>
    method
      ? t`${methodNames()[method.kind]} · 参考 ${filled(leg.price)}`
      : type === 'market'
        ? book && (leg.side === 'buy' ? book.ask : book.bid)
          ? t`市价 ≈ ${formatPrice(String(leg.side === 'buy' ? book.ask : book.bid), pricePlaces)}`
          : t`市价`
        : type === 'stop'
          ? t`触发 ${filled(stopPrice)} 后市价`
          : type === 'stop_limit'
            ? t`触发 ${filled(stopPrice)} 限价 ${filled(leg.price)}`
            : bbo
              ? t`${textOf(PRICE_PICKS.find(([id]) => id === bbo)![1])} ${filled(leg.price)}`
              : t`限价 ${filled(leg.price)}`
  const qtyLine = (leg: TicketLeg) =>
    leg.coins ? `${formatQty(leg.coins.toFixed(), qtyPlaces)} ${baseName}` : t`— ${baseName}`
  const summaryOf = (leg: TicketLeg, read: typeof buyMargin) => {
    if (reducing)
      return closing
        ? t`可平 ${formatQty(leg.canClose.times(dec(contractSize)).toFixed(), qtyPlaces)} ${baseName}`
        : t`可减 ${formatQty(leg.canClose.times(dec(contractSize)).toFixed(), qtyPlaces)} ${baseName}`
    const most = maxOpen(leg)
    const parts = [
      ...(setting
        ? [t`保证金 ${read.estimate ? money(dec(read.estimate.initialMargin)) : '—'}`]
        : [t`金额 ${money(leg.notional) ?? '—'}`]),
      t`可开 ${most ? formatQty(most.times(dec(contractSize)).toFixed(), qtyPlaces) : '—'}`,
      ...(setting
        ? [
            t`强平 ${read.estimate ? liquidationText(estimateLiquidation(read.estimate, instrument, pricePlaces)) : '—'}`,
          ]
        : []),
    ]
    return parts.join(' · ')
  }

  const planLines = (): string[] => {
    if (reducing || !exitsOk || !exitsOn) return []
    const valid = [buy, sell].filter((leg) => leg.blockedBy === null && leg.plan.risk?.gt(0))
    const text = (leg: TicketLeg) =>
      leg.plan.r
        ? t`风险 ${signed(leg.plan.risk!.negated())} · 盈亏比 ${leg.plan.r.toFixed(2)}R`
        : t`风险 ${signed(leg.plan.risk!.negated())}`
    if (valid.length === 0)
      return prices.stopLoss.trim() === '' ? [t`计划：填止损才算得出风险和 R`] : [t`计划：止损在入场价错的一边`]
    if (valid.length === 2 && text(buy) === text(sell)) return [t`计划：${text(buy)}`]
    return valid.map((leg) => t`计划（${sideName(leg.side)}）：${text(leg)}`)
  }
  const amountOf = (key: 'takeProfit' | 'stopLoss') => {
    const value = (leg: TicketLeg) => (key === 'takeProfit' ? leg.plan.reward : leg.plan.risk?.negated())
    const shown = [buy, sell].filter((leg) => {
      const amount = value(leg)
      return amount && (key === 'takeProfit' ? amount.gt(0) : amount.lt(0))
    })
    if (shown.length === 0) return null
    if (shown.length === 2 && value(buy)!.eq(value(sell)!)) return signed(value(buy)!)
    return shown.map((leg) => `${sideName(leg.side)} ${signed(value(leg)!)}`).join(' · ')
  }

  const priceBlock = (request: Pick<OrderRequest, 'type' | 'reduceOnly'>): string | null =>
    request.reduceOnly && request.type === 'market' ? null : noPriceNow.current
  const send = async (side: Side, request: OrderRequest) => {
    if (!active.current) return
    const gone = priceBlock(request)
    if (gone) return dispatch({ type: 'setMessage', message: { text: gone, bad: true } })
    dispatch({ type: 'setBusy', busy: true })
    try {
      const result = await host.execution.place(request)
      if (result.ok && account.source !== 'replay' && !closing) rememberQty(instrument, legs[side].qty)
      if (result.ok) dispatch({ type: 'setPlacedDraft', draftKey })
      const replay = account?.source === 'replay' ? currentReplay() : null
      dispatch({
        type: 'setMessage',
        message: result.ok
          ? {
              text: request.slice
                ? t`已提交：${sideName(side)} ${methodNames()[request.slice.kind]} ${request.qty} ${baseName}`
                : t`已提交：${sideName(side)} ${describeRequest(request)}`,
              bad: false,
              paused: replay?.playing === false ? replay : null,
            }
          : { text: result.message, bad: true },
      })
    } finally {
      dispatch({ type: 'setBusy', busy: false })
    }
  }
  const submit = async (side: Side) => {
    const leg = legs[side]
    if (missing) return dispatch({ type: 'setMessage', message: { text: missing, bad: true } })
    if (typeof leg.request === 'string')
      return dispatch({ type: 'setMessage', message: { text: leg.request, bad: true } })
    const oversize = method ? oversizeSlice(method, leg.request.qty) : null
    if (oversize) return dispatch({ type: 'setMessage', message: { text: oversize, bad: true } })
    if (leg.blockedBy) return dispatch({ type: 'setMessage', message: { text: leg.blockedBy, bad: true } })
    const gone = priceBlock(leg.request)
    if (gone) return dispatch({ type: 'setMessage', message: { text: gone, bad: true } })
    dispatch({ type: 'setBusy', busy: true })
    let checked
    try {
      checked = await host.execution.check(leg.request)
    } finally {
      dispatch({ type: 'setBusy', busy: false })
    }
    if (!active.current) return
    if (!checked.ok) return dispatch({ type: 'setMessage', message: { text: checked.message, bad: true } })
    dispatch({ type: 'setMessage', message: null })
    if (leg.request.slice || needsConfirm(host, leg.notional) || leg.immediateWarning) {
      return dispatch({ type: 'setConfirming', confirming: { side, request: leg.request, lines: confirmLines(leg) } })
    }
    return send(side, leg.request)
  }
  const planFor = (leg: TicketLeg) =>
    twapPreview(method, typeof leg.request === 'string' ? '' : leg.request.qty, qtyStep, account)
  const confirmLines = (leg: TicketLeg) =>
    [
      `${sideName(leg.side)} ${code} · ${qtyLine(leg)} · ${atOf(leg)}`,
      account.name,
      ...(method ? slicePreview(method) : []),
      planFor(leg),
      leg.immediateWarning ? immediateWarningText(leg.immediateWarning, tif, sideName(leg.side), priceText) : '',
      reducing ? t`只减仓：不会开出反向仓位` : '',
      leg.request !== null && typeof leg.request !== 'string'
        ? [leg.request.takeProfit ? t`止盈 ${priceText(leg.request.takeProfit)}` : '', stopConfirmation(leg, priceText)]
            .filter(Boolean)
            .join(' · ')
        : '',
      leg.notional ? t`名义价值约 ${money(leg.notional)} ${currency}（估算）` : '',
    ].filter((line) => line !== '')

  const exitDisabled = exitsOk ? null : t`计划委托不带止盈止损；触发成交后从图上仓位线拖出来`
  const exitField = (key: 'takeProfit' | 'stopLoss') => ({
    value: prices[key],
    onValue: setPrice(key),
    step: stepOf(key),
    base: byTicks[key] ? '0' : (sharedEntry?.toFixed() ?? last),
    ticks: byTicks[key] === true,
    readout: readout(key),
    onFlip: flip(key),
    amount: amountOf(key),
    trigger: {
      options: triggerTypes,
      value: triggerOf(key),
      onValue: (value: TriggerPxType) => dispatch({ type: 'setTrigger', key, value }),
    },
  })
  const market = type === 'market'
  const preview = !buy.blockedBy && sell.blockedBy ? buy : !sell.blockedBy && buy.blockedBy ? sell : legs[previewSide]
  const draftField = needsStop(type) ? ('stopPrice' as const) : ('price' as const)
  const draftPrice = market ? (last ?? '') : draftField === 'stopPrice' ? stopPrice : preview.price
  const validPrice = (value: string) => (parseDec(value.trim())?.gt(0) ? value.trim() : null)
  const draftShape =
    !method && !reducing && validPrice(draftPrice) && (!market || exitsOn)
      ? {
          field: draftField,
          accountId: account.id,
          market,
          price: draftPrice.trim(),
          qty: preview.coins ? formatQty(preview.coins.toFixed(), qtyPlaces) : preview.qty,
          title: market ? t`市价参考` : typeName(type),
          takeProfit: validPrice(preview.takeProfit),
          stopLoss: validPrice(preview.stopLoss),
        }
      : null
  const draftKey = draftShape ? JSON.stringify([type, prices, typed, unit, byTicks, exitsOn, bbo, previewSide]) : null
  const draftLook = blocked === null && draftKey !== null && draftKey !== placedDraft ? draftShape : null
  const fromChart = (field: DraftField, price: string) => dispatch({ type: 'applyChartPrice', field, price })
  const { edit, decide } = useChartDraft(ctx.instance, account.id, instrument, draftLook, fromChart)
  const showOrders = () => {
    const shown = host.showPanel('accounts')
    if (!shown.ok) return dispatch({ type: 'setMessage', message: { text: shown.message, bad: true } })
    if (!shown.id) return
    for (const [key, value] of [
      ['account', account.id],
      ['accountList', false],
      ['allAccounts', false],
      ['orderHistory', true],
      ['accountTab', 'orders'],
    ] as const) {
      const changed = host.panelAction(shown.id, { type: 'set', key, value })
      if (!changed.ok) return dispatch({ type: 'setMessage', message: { text: changed.message, bad: true } })
    }
  }
  const plans = planLines()
  const immediateWarnings = [buy, sell]
    .filter((leg) => leg.blockedBy === null && leg.immediateWarning !== null)
    .map((leg) => immediateWarningText(leg.immediateWarning!, tif, sideName(leg.side), priceText))
  const conditionalTifs = tifs.filter((item) => item === 'GTC' || item === 'DAY')
  const showConditionalTif = !hasTif(type) && type !== 'market' && conditionalTifs.includes('DAY')
  const handleSaveExitTemplate = () => {
    const tp = prices.takeProfit.trim()
    const sl = prices.stopLoss.trim()
    if (tp === '' && sl === '') return
    const mode = byPercent ? 'percent' : 'ticks'
    if (state.autoStop && (!sl || !isAutoRule(state.autoStop)))
      return dispatch({ type: 'setMessage', message: { bad: true, text: t`请检查止损价、移动距离和保本偏移` } })
    const label = byPercent ? t`自定 +${tp || '0'}%/-${sl || '0'}%` : t`自定 +${tp || '0'}/-${sl || '0'} 跳`
    setExitTemplates(
      saveExitTemplate({
        id: `custom-${Date.now()}`,
        name: label,
        mode,
        takeProfit: tp,
        stopLoss: sl,
        autoStop: state.autoStop,
        watchMode,
        autoCancel: true,
      }),
    )
    dispatch({ type: 'setMessage', message: { text: t`出场策略模板已保存`, bad: false } })
  }
  const [limitTab, marketTab] = textOptions(ENTRY_TABS)
  const disabled = !trading.connected || blocked !== null || (noPrice !== null && !(reducing && type === 'market'))
  const fee = buy.fee ?? sell.fee

  return (
    <div className="kc-ot" data-density={ctx.settings.density === 'comfortable' ? 'comfortable' : 'compact'}>
      <TicketFormHeader
        code={code}
        distinctSymbol={instrument !== ctx.instance.symbol}
        account={account}
        setting={setting}
        onOpenLeverage={() => dispatch({ type: 'setLevering', open: true })}
      />
      {edit && (
        <OrderEditCard
          edit={edit}
          code={code}
          format={(value) => formatPrice(value, pricePlaces)}
          onDecide={decide}
          onLegs={(order, change) =>
            void host.execution.setBrackets(order, { ...change, nativeAttach: nativeBracketAttach }).then((result) =>
              dispatch({
                type: 'setMessage',
                message: result.ok ? { text: t`止盈止损已改`, bad: false } : { text: result.message, bad: true },
              }),
            )
          }
        />
      )}
      {!edit && (
        <>
          <TicketAccountBar
            accountId={account.id}
            choices={choices}
            onSelectAccount={host.setTradeAccount}
            openMarket={openMarket}
            onOpenPaperMarket={(paperMarket) =>
              ctx.openDialog({ type: 'connections', page: 'connections', add: { paperMarket } })
            }
          />
          {!forceClose && layout === 'tabs' && (
            <div className="kc-ot-action">
              <Segmented
                label={t`开仓或平仓`}
                value={mode}
                options={textOptions(ACTIONS)}
                onValue={(next) => {
                  if (isAction(next)) dispatch({ type: 'setAction', action: next })
                  else clearError()
                }}
              />
            </div>
          )}
          {algorithm && (
            <SliceFields
              method={algorithm.method}
              change={(next) => {
                clearError()
                algorithm.change(next)
              }}
              noChase={algorithm.noChase}
              step={qtyStep}
              tick={tick}
              base={baseName}
              last={last}
            />
          )}
          {!method && (
            <>
              <div className="kc-ot-type">
                <Segmented
                  size="sm"
                  label={t`订单类型`}
                  value={tabOf(type)}
                  options={[marketTab, limitTab, ['conditional', t`高级`]]}
                  onValue={(tab) => setType(tab === 'conditional' ? 'stop' : tab)}
                />
              </div>
              <TicketFundsAndPriceSection
                showFunds={ctx.settings.showFunds !== false}
                closing={closing}
                margin={margin}
                coins={coins}
                available={available}
                currency={currency}
                baseName={baseName}
                contractSize={contractSize}
                qtyPlaces={qtyPlaces}
                buyCanClose={buy.canClose}
                sellCanClose={sell.canClose}
                buyMaxOpen={maxOpen(buy)}
                sellMaxOpen={maxOpen(sell)}
                type={type}
                onType={setType}
                last={last}
                prices={prices}
                byTicks={byTicks}
                bbo={bbo}
                book={book}
                midpoint={midpoint}
                showPricePicks={ctx.settings.showPricePicks !== false}
                bboBuyPlaceholder={`${sideName('buy')} ${filled(buy.price)}`}
                bboSellPlaceholder={`${sideName('sell')} ${filled(sell.price)}`}
                stepOf={stepOf}
                readout={readout}
                onPrice={setPrice}
                onFlip={flip}
                onPick={pick}
              />
            </>
          )}
          <QtyBlock
            unit={shownUnit}
            units={unitsOf(margin, faceValue !== null, riskQty && !closing)
              .filter((id) => (method ? id === 'base' : !closing || !isMoneyUnit(id)))
              .map((id) => [id, unitName(id)] as const)}
            onUnit={changeUnit}
            typed={closing ? closeTyped : typed}
            onTyped={closing ? (value) => setCloseTyped(value, true) : setTyped}
            step={stepIn(shownUnit)}
            base={closing ? null : placeholderQty || null}
            placeholder={placeholderQty}
            hint={qtyHint}
            pct={pct}
            onPct={setPct}
            pctLabel={closing ? t`占仓位的百分比` : t`占可用保证金的百分比`}
          />
          {method?.kind === 'twap' && (
            <div className="kc-ot-hint" role="status">
              {planFor(preview)}
            </div>
          )}
          {!method && !reducing && (
            <ExitFields
              on={exitsOn}
              onToggle={(on) => dispatch({ type: 'setExitsOn', on })}
              disabled={exitDisabled}
              takeProfit={exitField('takeProfit')}
              stopLoss={exitField('stopLoss')}
              automation={
                <AutoStopFields
                  value={state.autoStop}
                  tick={tick}
                  qty={
                    typeof preview.request === 'string' ? '' : dec(preview.request.qty).times(contractSize).toFixed()
                  }
                  stop={draftLook?.stopLoss ?? ''}
                  cost={draftPrice}
                  long={preview.side === 'buy'}
                  last={null}
                  enabled={!!prices.stopLoss.trim()}
                  change={(value) => dispatch({ type: 'autoStop', value })}
                />
              }
              percentMode={byPercent}
              onTogglePercentMode={() => dispatch({ type: 'toggleExitPercent' })}
              watchMode={watchMode}
              onWatchMode={(nextMode) => dispatch({ type: 'setWatchMode', mode: nextMode })}
              templates={exitTemplates.filter((x) => !x.levels)}
              onApplyTemplate={(template) => dispatch({ type: 'applyExitTemplate', template })}
              onSaveTemplate={handleSaveExitTemplate}
            />
          )}
          {!method &&
            !reducing &&
            ((exitsOn && exitsOk && (byTicks.takeProfit || byTicks.stopLoss)) || (type === 'limit' && bbo)) && (
              <div className="kc-ot-preview">
                <span>{t`图上预览`}</span>
                <Segmented
                  label={t`图上预览方向`}
                  size="sm"
                  value={preview.side}
                  options={[
                    ['buy', sideName('buy')],
                    ['sell', sideName('sell')],
                  ]}
                  onValue={(value) => {
                    if (value === 'buy' || value === 'sell') dispatch({ type: 'setPreviewSide', side: value })
                  }}
                />
              </div>
            )}
          <div className="kc-ot-opts">
            {closing && (
              <Checkbox checked disabled onChange={() => {}}>
                {t`只减仓（平仓固定）`}
              </Checkbox>
            )}
            {!forceClose && layout === 'reduce' && (
              <Checkbox checked={reduceChecked} onChange={(checked) => dispatch({ type: 'setReduceChecked', checked })}>
                {t`只减仓`}
              </Checkbox>
            )}
            {!method && (
              <>
                {hasTif(type) && (
                  <TifRow
                    options={tifs}
                    value={tif}
                    onValue={(next) => dispatch({ type: 'setPickedTif', tif: next })}
                  />
                )}
                {showConditionalTif && (
                  <TifRow
                    options={conditionalTifs}
                    value={tif === 'DAY' ? 'DAY' : 'GTC'}
                    onValue={(next) => dispatch({ type: 'setPickedTif', tif: next })}
                  />
                )}
                {type !== 'market' && (
                  <Checkbox
                    checked={closeOnTrigger}
                    onChange={(checked) => dispatch({ type: 'setCloseOnTrigger', enabled: checked })}
                  >
                    {t`触发时撤销同品种挂单`}
                  </Checkbox>
                )}
                {type !== 'market' && (
                  <div className="kc-ot-oco">
                    <Checkbox
                      checked={ocoEnabled}
                      onChange={(checked) => dispatch({ type: 'setOcoEnabled', enabled: checked })}
                    >
                      {t`OCO 联动组`}
                    </Checkbox>
                    {ocoEnabled && (
                      <input
                        type="text"
                        className="kc-ot-oco-input"
                        aria-label={t`OCO 联动组编号`}
                        placeholder={t`组名（例如 oco-1）`}
                        value={ocoGroupId}
                        onChange={(event) => dispatch({ type: 'setOcoGroupId', groupId: event.target.value })}
                      />
                    )}
                  </div>
                )}
              </>
            )}
          </div>
          <TicketSubmitFooter
            plans={plans}
            immediateWarnings={immediateWarnings}
            connected={trading.connected}
            locked={trading.locked}
            blocked={blocked}
            noPrice={noPrice !== null && reducing && type === 'market' ? t`行情断开着，市价平仓照样能提交。` : noPrice}
            isReplay={Boolean(account.replay)}
            message={message}
            replayNow={replayNow}
            onShowOrders={showOrders}
            buttons={[
              {
                side: 'buy',
                main: `${sideName('buy')} ${qtyLine(buy)}`,
                sub: atOf(buy),
                summary: summaryOf(buy, buyMargin),
                blocked: buy.blockedBy,
              },
              {
                side: 'sell',
                main: `${sideName('sell')} ${qtyLine(sell)}`,
                sub: atOf(sell),
                summary: summaryOf(sell, sellMargin),
                blocked: sell.blockedBy,
              },
            ]}
            busy={busy}
            disabled={disabled}
            onSubmit={(side) => void submit(side)}
            feeText={fee ? `${money(fee)} ${currency}` : '—'}
            notionalText={money(buy.notional)}
            currency={currency}
            closing={closing}
            position={position}
            others={others}
            held={held}
            pnl={pnl}
            contractSize={contractSize}
            qtyPlaces={qtyPlaces}
            pricePlaces={pricePlaces}
            baseName={baseName}
            formatSigned={signed}
            showStrategy={ctx.settings.showStrategy !== false}
            onOpenStrategy={() => host.showPanel('runCenter')}
          />
        </>
      )}
      {levering && setting && (
        <LeverageDialog
          account={account.id}
          instrument={instrument}
          setting={setting}
          modeOnly={Boolean(account.external)}
          locked={trading.connected && trading.locked}
          onChanged={reloadMargin}
          onClose={() => dispatch({ type: 'setLevering', open: false })}
        />
      )}
      {confirming && (
        <ConfirmOrder
          side={confirming.side}
          title={t`确认${sideName(confirming.side)} ${code}`}
          lines={[...confirming.lines]}
          description={t`请核对价格和数量，确认后经执行网关下单。`}
          confirmLabel={sideName(confirming.side)}
          onClose={() => dispatch({ type: 'setConfirming', confirming: null })}
          onConfirm={() => {
            const { side, request } = confirming
            dispatch({ type: 'setConfirming', confirming: null })
            void send(side, request)
          }}
        />
      )}
    </div>
  )
}
