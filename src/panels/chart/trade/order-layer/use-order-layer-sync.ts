// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Single-responsibility hook synchronizing `TradeLineSpec` entries with the
 * chart canvas, laying out off-screen labels, subscribing to chart range/click
 * events, publishing order-edit state, and tearing down price lines on unmount.
 */
import type { ChartApi, PriceLineDragEvent } from '@katanaview/chart'
import type { ExitLegName } from '@katanaview/ledger'
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react'
import type { OrderEditLook } from '../../../kit/link-bus'
import { hasPnl } from '../position-pnl'
import {
  CLOSE_SUFFIX,
  CONFIRM_SUFFIX,
  DRAFT_LINE,
  priceText,
  REVERSE_SUFFIX,
  REVERT_SUFFIX,
  TAG_SUFFIX,
  type TradeLineSpec,
} from '../trade-overlay'
import { arrangeLines } from './line-layout'
import type { OrderLayerPorts, TicketLines } from './order-layer-contract'
import { IDLE, type PillEvent, type PillState } from './pill-state'
import { legPnlAt, syncTradeLines, UNDO_BUTTONS, type TradeLineEntry } from './trade-lines'
import { orderLayerPalette, type ExitUndo, type LegDraft } from './use-exit-undo'
import type { PendingPill, SentPreviewLine } from './use-order-drag'

/** Input options for `useOrderLayerSync`. */
export interface UseOrderLayerSyncOptions {
  readonly api: ChartApi | null
  readonly specs: readonly TradeLineSpec[]
  readonly ports: OrderLayerPorts
  readonly entriesRef: RefObject<Map<string, TradeLineEntry>>
  readonly listRef: RefObject<HTMLUListElement | null>
  readonly pillsRef: RefObject<Map<string, PillState>>
  readonly sentRef: RefObject<SentPreviewLine | null>
  readonly pending: PendingPill | null
  readonly pillTick: number
  readonly undoLine: string | null
  readonly liveDraft: LegDraft | null
  readonly liveUndo: ExitUndo | null
  readonly legLine: (leg: ExitLegName, entry?: string) => TradeLineSpec | undefined
  readonly pillOf: (id: string) => PillState
  readonly setPill: (id: string, next: PillState) => void
  readonly paintPill: (entry: TradeLineEntry, state: PillState) => void
  readonly stepPill: (id: string, event: PillEvent) => void
  readonly pillButton: (hovered: string) => { readonly line: string; readonly key: 'confirm' | 'revert' } | null
  readonly onDrag: (chart: ChartApi, spec: TradeLineSpec, event: PriceLineDragEvent) => void
  readonly sendLeg: (leg: ExitLegName, price: number | null, entry?: string) => Promise<{ ok: boolean }>
  readonly onSetDraft: (draft: LegDraft | null) => void
  readonly onSetUndo: (undo: ExitUndo | null) => void
  readonly onRevertPending: () => void
  readonly dropSent: () => void
  readonly cleanupDrag: () => void
  readonly onEdit?: (edit: OrderEditLook | null) => void
}

/**
 * Reconciles chart price lines, off-screen badge count, click routing,
 * order-ticket edit-mode sync, and unmount teardown.
 */
export function useOrderLayerSync({
  api,
  specs,
  ports,
  entriesRef,
  listRef,
  pillsRef,
  sentRef,
  pending,
  pillTick,
  undoLine,
  liveDraft,
  liveUndo,
  legLine,
  pillOf,
  setPill,
  paintPill,
  stepPill,
  pillButton,
  onDrag,
  sendLeg,
  onSetDraft,
  onSetUndo,
  onRevertPending,
  dropSent,
  cleanupDrag,
  onEdit,
}: UseOrderLayerSyncOptions) {
  const ticketRef = useRef<TicketLines>(new Map())
  const [outside, setOutside] = useState(0)
  const shownOutsideRef = useRef(0)

  const showOutside = (count: number) => {
    if (count === shownOutsideRef.current) return
    shownOutsideRef.current = count
    setOutside(count)
  }

  const lineSignature = specs
    .map((item) =>
      [
        item.id,
        item.price,
        item.title,
        item.body,
        item.bodyTone,
        item.positionSide ?? item.entry?.side ?? '',
        item.chips.map((chip) => `${chip.key}${chip.draggable ? '*' : ''}`).join(','),
        item.step ?? '',
        item.bracket?.armed ?? '',
        item.bracket?.remaining ?? '',
        item.paperExit?.qty ?? '',
        item.interactive,
        item.draggable,
        JSON.stringify(item.look ?? null),
      ].join('|'),
    )
    .join(';')

  const pendingSpec = pending ? specs.find((item) => item.id === pending.line) : undefined
  const pendingPnl = pending && pendingSpec?.leg ? legPnlAt(ports, pendingSpec, pending.price) : null
  const pendingEntry = pendingSpec?.entry
  const legPrice = (leg: ExitLegName) => {
    const line = pendingEntry && specs.find((item) => item.bracket?.entry === pendingEntry.orderId && item.leg === leg)
    return line ? priceText(line.price) : null
  }
  const edit: OrderEditLook | null =
    pending && pendingSpec
      ? {
          line: pending.line,
          title: pendingSpec.title,
          qty: pendingPnl && hasPnl(pendingPnl) ? pendingPnl.text : pendingSpec.body,
          from: priceText(pending.from),
          price: priceText(pending.price),
          ...(pendingEntry
            ? {
                order: pendingEntry.orderId,
                side: pendingEntry.side,
                legs: { takeProfit: legPrice('takeProfit'), stopLoss: legPrice('stopLoss') },
              }
            : {}),
        }
      : null
  const editKey = edit
    ? `${edit.line}|${edit.from}|${edit.price}|${edit.qty}|${edit.legs?.takeProfit}|${edit.legs?.stopLoss}`
    : ''
  const publishEdit = useEffectEvent(() => onEdit?.(edit))
  useEffect(() => {
    publishEdit()
  }, [editKey])

  const spread = useEffectEvent((chart: ChartApi) => {
    showOutside(arrangeLines(chart, entriesRef.current, ticketRef.current).outside)
  })
  const ticketLines = useEffectEvent((next: TicketLines) => {
    ticketRef.current = next
    if (api) spread(api)
  })
  const fit = () => {
    if (!api) return
    const { range } = arrangeLines(api, entriesRef.current, ticketRef.current)
    if (range) api.setVisiblePriceRange(range)
    showOutside(arrangeLines(api, entriesRef.current, ticketRef.current).outside)
  }

  useEffect(() => {
    if (!api) return
    const stopRange = api.subscribeVisiblePriceRange(() => spread(api))
    const stopTime = api.subscribeVisibleRange(() => spread(api))
    const stopSize = api.subscribePaneChanges(() => spread(api))
    return () => {
      stopRange()
      stopTime()
      stopSize()
    }
  }, [api])

  const sync = useEffectEvent((chart: ChartApi) => {
    const { colors, look } = orderLayerPalette(chart)
    syncTradeLines(entriesRef.current, specs, chart, colors, look, (spec, event) => onDrag(chart, spec, event))
    spread(chart)
    for (const id of pillsRef.current.keys()) {
      const entry = entriesRef.current.get(id)
      if (!entry) setPill(id, IDLE)
      else paintPill(entry, pillOf(id))
    }
    for (const [id, entry] of entriesRef.current) {
      if (pillsRef.current.has(id) || entry.spec.target.kind !== 'order') continue
      const buttons = id === undoLine ? UNDO_BUTTONS : []
      if (entry.line.options().buttons.length !== buttons.length) entry.line.applyOptions({ buttons })
    }
    if (sentRef.current && legLine(sentRef.current.leg, sentRef.current.entry)) dropSent()
  })
  useEffect(() => {
    if (api) sync(api)
  }, [api, lineSignature, pillTick, undoLine])

  const click = useEffectEvent((hovered: string) => {
    if (hovered === `${DRAFT_LINE}${REVERT_SUFFIX}`) return onSetDraft(null)
    if (hovered === `${DRAFT_LINE}${CONFIRM_SUFFIX}`) {
      if (liveDraft) void sendLeg(liveDraft.leg, liveDraft.price, liveDraft.entry)
      return onSetDraft(null)
    }
    if (undoLine && hovered === `${undoLine}${REVERT_SUFFIX}`) {
      if (liveUndo)
        void sendLeg(liveUndo.leg, liveUndo.previous === null ? null : Number(liveUndo.previous), liveUndo.entry)
      return onSetUndo(null)
    }
    const pill = pillButton(hovered)
    if (pill) return stepPill(pill.line, { type: pill.key === 'confirm' ? 'confirm' : 'revert' })
    ports.click(hovered)
  })
  useEffect(() => {
    if (!api) return
    return api.subscribeClick((event) => {
      const hovered = event.hovered
      if (
        hovered &&
        [CLOSE_SUFFIX, REVERSE_SUFFIX, TAG_SUFFIX, CONFIRM_SUFFIX, REVERT_SUFFIX].some((suffix) =>
          hovered.endsWith(suffix),
        )
      )
        click(hovered)
    })
  }, [api])

  const hasDraft = liveDraft !== null || pending !== null
  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    const target = event.target as HTMLElement | null
    const chart = listRef.current?.closest('.kc-chart')
    if (!target || !chart?.contains(target)) return
    if (target.closest('input,textarea,select,[contenteditable],[role="menu"],[role="dialog"]')) return
    onSetDraft(null)
    onRevertPending()
  })
  useEffect(() => {
    if (!hasDraft) return
    const onKey = (event: KeyboardEvent) => escape(event)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hasDraft])

  const cleanupSync = useEffectEvent(() => {
    for (const entry of entriesRef.current.values()) {
      entry.stop()
      entry.line.remove()
    }
    entriesRef.current.clear()
    cleanupDrag()
  })
  useEffect(() => () => cleanupSync(), [api])

  const onEditOff = useEffectEvent(() => onEdit?.(null))
  useEffect(() => () => onEditOff(), [])

  return { outside, edit, fit, ticketLines }
}
