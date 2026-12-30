// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Unidirectional reducer state machine for OrderTicketForm.
 *
 * Consolidates form inputs, price/tick modes, BBO selection, feedback banners,
 * confirmation modals, and instrument/quote auto-seeding into a single
 * pure reducer (`ticketFormReducer`) so state transitions are deterministic
 * and unit-testable without React DOM mounts.
 */
import { useReducer } from 'react'
import type { ProtectionWatchMode, Side, TriggerPxType } from '@katanaview/ledger'
import type { Replay } from '../../connections/sources/replay'
import type { OrderRequest, Tif } from '../../execution/client'
import type { TicketDraft } from '../kit/order/order-ticket-model'
import type { ExitStrategyTemplate } from '../ledger-tables/exit-templates'
import type { BboMode, TicketAction } from './ticket-actions'

/** Price fields edited in the order ticket form. */
export type TicketPrices = Readonly<Pick<TicketDraft, 'price' | 'stopPrice' | 'takeProfit' | 'stopLoss'>>

/** Blank initial price map. */
export const BLANK_PRICES: TicketPrices = {
  price: '',
  stopPrice: '',
  takeProfit: '',
  stopLoss: '',
}

/** Feedback banner shown above the buy/sell action buttons. */
export interface TicketMessage {
  readonly text: string
  readonly bad: boolean
  readonly paused?: Replay | null
}

/** Frozen confirmation payload locked at the moment the user clicks submit. */
export interface ConfirmingOrder {
  readonly side: Side
  readonly request: OrderRequest
  readonly lines: readonly string[]
}

/** Complete UI state for OrderTicketForm. */
export interface TicketFormState {
  readonly action: TicketAction
  readonly prices: TicketPrices
  readonly exitsOn: boolean
  readonly previewSide: Side
  readonly triggers: Readonly<Record<'takeProfit' | 'stopLoss', TriggerPxType>>
  readonly byTicks: Readonly<Partial<Record<keyof TicketPrices, boolean>>>
  readonly byPercent: boolean
  readonly ocoEnabled: boolean
  readonly ocoGroupId: string
  readonly closeOnTrigger: boolean
  readonly watchMode: ProtectionWatchMode
  readonly autoStop?: ExitStrategyTemplate['autoStop']
  readonly bbo: BboMode | null
  readonly closeTyped: string
  readonly reduceChecked: boolean
  readonly message: TicketMessage | null
  readonly confirming: ConfirmingOrder | null
  readonly levering: boolean
  readonly pickedTif: Tif
  readonly busy: boolean
  readonly seeded: { readonly instrument: string; readonly price: string | null } | null
  readonly placedDraft: string | null
}

/** Discriminated union of all state transitions in OrderTicketForm. */
export type TicketFormAction =
  | { readonly type: 'syncSeed'; readonly instrument: string; readonly last: string | null }
  | { readonly type: 'setAction'; readonly action: TicketAction }
  | { readonly type: 'setPrice'; readonly key: keyof TicketPrices; readonly value: string }
  | { readonly type: 'flipTicks'; readonly key: keyof TicketPrices; readonly nextValue: string }
  | { readonly type: 'pickPriceValue'; readonly price: string }
  | { readonly type: 'toggleBbo'; readonly mode: BboMode }
  | { readonly type: 'applyChartPrice'; readonly field: keyof TicketPrices; readonly price: string }
  | { readonly type: 'setExitsOn'; readonly on: boolean }
  | { readonly type: 'setPreviewSide'; readonly side: Side }
  | { readonly type: 'setTrigger'; readonly key: 'takeProfit' | 'stopLoss'; readonly value: TriggerPxType }
  | { readonly type: 'setCloseTyped'; readonly value: string; readonly clearError?: boolean }
  | { readonly type: 'setReduceChecked'; readonly checked: boolean }
  | { readonly type: 'setMessage'; readonly message: TicketMessage | null }
  | { readonly type: 'setConfirming'; readonly confirming: ConfirmingOrder | null }
  | { readonly type: 'setLevering'; readonly open: boolean }
  | { readonly type: 'setPickedTif'; readonly tif: Tif }
  | { readonly type: 'setBusy'; readonly busy: boolean }
  | { readonly type: 'setPlacedDraft'; readonly draftKey: string | null }
  | { readonly type: 'toggleExitPercent' }
  | { readonly type: 'applyExitTemplate'; readonly template: ExitStrategyTemplate }
  | { type: 'autoStop'; value: ExitStrategyTemplate['autoStop'] }
  | { readonly type: 'setOcoEnabled'; readonly enabled: boolean }
  | { readonly type: 'setOcoGroupId'; readonly groupId: string }
  | { readonly type: 'setCloseOnTrigger'; readonly enabled: boolean }
  | { readonly type: 'setWatchMode'; readonly mode: ProtectionWatchMode }

/** Creates the initial state for a fresh order ticket form. */
export function createInitialTicketFormState(): TicketFormState {
  return {
    action: 'open',
    prices: BLANK_PRICES,
    exitsOn: false,
    previewSide: 'buy',
    triggers: { takeProfit: 'last', stopLoss: 'last' },
    byTicks: {},
    byPercent: false,
    ocoEnabled: false,
    ocoGroupId: '',
    closeOnTrigger: false,
    watchMode: 'last',
    bbo: null,
    closeTyped: '',
    reduceChecked: false,
    message: null,
    confirming: null,
    levering: false,
    pickedTif: 'GTC',
    busy: false,
    seeded: null,
    placedDraft: null,
  }
}

/**
 * Pure reducer governing all OrderTicketForm UI state transitions.
 */
export function ticketFormReducer(state: TicketFormState, event: TicketFormAction): TicketFormState {
  switch (event.type) {
    case 'syncSeed': {
      const { instrument, last } = event
      if (last !== null && state.seeded?.instrument !== instrument) {
        return {
          ...state,
          seeded: { instrument, price: last },
          prices: { ...BLANK_PRICES, price: last },
          byTicks: {},
          bbo: null,
        }
      }
      if (state.seeded?.instrument === instrument && (last === null) !== (state.seeded.price === null)) {
        const isAutoSeeded = state.prices.price === (state.seeded.price ?? '')
        const nextPrice = isAutoSeeded && !state.byTicks.price && !state.bbo ? (last ?? '') : state.prices.price
        return {
          ...state,
          seeded: { instrument, price: last },
          prices: nextPrice === state.prices.price ? state.prices : { ...state.prices, price: nextPrice },
        }
      }
      return state
    }
    case 'setAction':
      return { ...state, action: event.action, message: null }
    case 'setPrice':
      return {
        ...state,
        message: null,
        bbo: event.key === 'price' ? null : state.bbo,
        prices: { ...state.prices, [event.key]: event.value },
      }
    case 'flipTicks':
      return {
        ...state,
        bbo: event.key === 'price' ? null : state.bbo,
        byPercent: event.key === 'takeProfit' || event.key === 'stopLoss' ? false : state.byPercent,
        prices: { ...state.prices, [event.key]: event.nextValue },
        byTicks: { ...state.byTicks, [event.key]: !state.byTicks[event.key] },
      }
    case 'pickPriceValue':
      return {
        ...state,
        bbo: null,
        byTicks: { ...state.byTicks, price: false },
        prices: { ...state.prices, price: event.price },
      }
    case 'toggleBbo':
      return {
        ...state,
        bbo: state.bbo === event.mode ? null : event.mode,
        prices: { ...state.prices, price: '' },
      }
    case 'applyChartPrice':
      return {
        ...state,
        message: null,
        bbo: event.field === 'price' ? null : state.bbo,
        exitsOn: event.field === 'takeProfit' || event.field === 'stopLoss' ? true : state.exitsOn,
        byPercent: event.field === 'takeProfit' || event.field === 'stopLoss' ? false : state.byPercent,
        byTicks: { ...state.byTicks, [event.field]: false },
        prices: { ...state.prices, [event.field]: event.price },
      }
    case 'setExitsOn':
      return { ...state, exitsOn: event.on }
    case 'setPreviewSide':
      return { ...state, previewSide: event.side }
    case 'setTrigger':
      return { ...state, triggers: { ...state.triggers, [event.key]: event.value } }
    case 'setCloseTyped':
      return {
        ...state,
        closeTyped: event.value,
        message: event.clearError ? null : state.message,
      }
    case 'setReduceChecked':
      return { ...state, reduceChecked: event.checked, message: null }
    case 'setMessage':
      return { ...state, message: event.message }
    case 'setConfirming':
      return { ...state, confirming: event.confirming }
    case 'setLevering':
      return { ...state, levering: event.open }
    case 'setPickedTif':
      return { ...state, pickedTif: event.tif }
    case 'setBusy':
      return { ...state, busy: event.busy }
    case 'setPlacedDraft':
      return { ...state, placedDraft: event.draftKey }
    case 'toggleExitPercent': {
      const nextPercent = !state.byPercent
      return {
        ...state,
        byPercent: nextPercent,
        byTicks: nextPercent ? { ...state.byTicks, takeProfit: false, stopLoss: false } : state.byTicks,
        prices: { ...state.prices, takeProfit: '', stopLoss: '' },
      }
    }
    case 'autoStop':
      return { ...state, autoStop: event.value, confirming: null }
    case 'applyExitTemplate': {
      const { template } = event
      const isTicks = template.mode === 'ticks'
      return {
        ...state,
        exitsOn: true,
        byPercent: template.mode === 'percent',
        byTicks: { ...state.byTicks, takeProfit: isTicks, stopLoss: isTicks },
        prices: {
          ...state.prices,
          takeProfit: template.takeProfit,
          stopLoss: template.stopLoss,
        },
        watchMode: template.watchMode,
        autoStop: template.autoStop,
      }
    }
    case 'setOcoEnabled':
      return { ...state, ocoEnabled: event.enabled }
    case 'setOcoGroupId':
      return { ...state, ocoGroupId: event.groupId }
    case 'setCloseOnTrigger':
      return { ...state, closeOnTrigger: event.enabled }
    case 'setWatchMode':
      return { ...state, watchMode: event.mode }
  }
}

/**
 * React hook wrapping `ticketFormReducer` with synchronous instrument/quote
 * seeding semantics (matching the pre-refactor render-phase seed guarantee).
 */
export function useTicketFormState(instrument: string, last: string | null) {
  const [state, dispatch] = useReducer(ticketFormReducer, undefined, createInitialTicketFormState)
  const needsInitialSeed = last !== null && state.seeded?.instrument !== instrument
  const needsFeedTransition =
    state.seeded?.instrument === instrument && (last === null) !== (state.seeded.price === null)
  if (needsInitialSeed || needsFeedTransition) {
    dispatch({ type: 'syncSeed', instrument, last })
  }
  return { state, dispatch }
}
