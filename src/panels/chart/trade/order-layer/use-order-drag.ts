// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Single-responsibility hook managing interactive order-pill drag state
 * machine transitions, ghost/in-flight TP/SL drag handles, and commit flows.
 */
import { useLingui } from '@lingui/react/macro'
import type { ChartApi, PriceLine, PriceLineDragEvent } from '@katanaview/chart'
import type { ExitLegName } from '@katanaview/ledger'
import { useEffectEvent, useRef, useState, type RefObject } from 'react'
import { hasPnl } from '../position-pnl'
import { entrySideHint, entrySideOk, legMoveHint, legSideOk, sideHint } from '../trade-actions'
import { dragOutLeg, exitLegName, priceText, type TradeLineSpec } from '../trade-overlay'
import type { OrderLayerPorts, ProtectionInput } from './order-layer-contract'
import { COMMITTING_OPACITY, IDLE, pillLook, pillStep, UNDO_MS, type PillEvent, type PillState } from './pill-state'
import { legPnlAt, legPreview, type TradeLineEntry } from './trade-lines'
import { orderLayerPalette, WRONG_SIDE_OPACITY, type ExitUndo, type LegDraft } from './use-exit-undo'

/** Spring retract duration in milliseconds before removing temporary ghost lines. */
const RETRACT_MS = 300
/** Maximum fallback duration in milliseconds to hold a committing preview line. */
const SENT_MAX_MS = 2000

/** Pending pill move awaiting user ✓ confirm or ⟲ revert. */
export interface PendingPill {
  readonly line: string
  readonly from: number
  readonly price: number
}

/** In-flight TP/SL preview line tracked until the real leg appears. */
export interface SentPreviewLine {
  readonly line: PriceLine
  readonly leg: ExitLegName
  readonly entry?: string
  readonly timer: ReturnType<typeof setTimeout>
}

/** Input options for `useOrderDrag`. */
export interface UseOrderDragOptions {
  readonly entriesRef: RefObject<Map<string, TradeLineEntry>>
  readonly specs: readonly TradeLineSpec[]
  readonly protection: ProtectionInput | null
  readonly ports: OrderLayerPorts
  readonly frozen: boolean
  readonly undoLine: string | null
  readonly legLine: (leg: ExitLegName, entry?: string) => TradeLineSpec | undefined
  readonly onSetDraft: (draft: LegDraft | null) => void
  readonly onSetUndo: (undo: ExitUndo | null) => void
  readonly onPills?: (pills: ReadonlyMap<string, PillState>) => void
}

/**
 * Manages order-pill state transitions, drag-to-amend, and drag-out TP/SL handles.
 */
export function useOrderDrag({
  entriesRef,
  specs,
  protection,
  ports,
  frozen,
  undoLine,
  legLine,
  onSetDraft,
  onSetUndo,
  onPills,
}: UseOrderDragOptions) {
  const { t } = useLingui()
  const ghostRef = useRef<PriceLine | null>(null)
  const sentRef = useRef<SentPreviewLine | null>(null)
  const pillsRef = useRef(new Map<string, PillState>())
  const pillTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const [pending, setPending] = useState<PendingPill | null>(null)
  const [pillTick, setPillTick] = useState(0)
  const reportPills = useEffectEvent(() => onPills?.(new Map(pillsRef.current)))

  const dropGhost = () => {
    ghostRef.current?.remove()
    ghostRef.current = null
  }
  const dropSent = () => {
    if (!sentRef.current) return
    clearTimeout(sentRef.current.timer)
    sentRef.current.line.remove()
    sentRef.current = null
  }
  const retract = (line: PriceLine, home: number) => {
    line.applyOptions({ opacity: 0.5, body: '' })
    line.glideTo(home)
    setTimeout(() => line.remove(), RETRACT_MS)
  }

  const pillOf = (id: string): PillState => pillsRef.current.get(id) ?? IDLE

  const paintPill = (entry: TradeLineEntry, state: PillState) => {
    const look = pillLook(state)
    entry.hold = look.hold
    entry.line.applyOptions({
      buttons: look.buttons,
      tagDashed: look.dashed,
      opacity: look.opacity,
      draggable: state.kind === 'committing' ? false : entry.spec.draggable,
    })
    const target = look.price ?? entry.spec.price
    if (entry.dragging) return
    if (look.glide || look.price === null) {
      if (entry.line.options().price !== target) entry.line.glideTo(target)
    } else if (entry.line.options().price !== target) entry.line.applyOptions({ price: target })
  }

  const setPill = (id: string, next: PillState) => {
    if (next === pillOf(id)) return
    if (next.kind === 'idle') pillsRef.current.delete(id)
    else pillsRef.current.set(id, next)
    clearTimeout(pillTimersRef.current.get(id))
    pillTimersRef.current.delete(id)
    if (next.kind === 'failed' || next.kind === 'undoable')
      pillTimersRef.current.set(
        id,
        setTimeout(
          () => setPill(id, pillStep(pillOf(id), { type: 'settle' })),
          next.kind === 'failed' ? RETRACT_MS : UNDO_MS,
        ),
      )
    const entry = entriesRef.current.get(id)
    if (entry) paintPill(entry, next)
    const waiting = [...pillsRef.current].find(([, state]) => state.kind === 'pending')
    setPending(
      waiting && waiting[1].kind === 'pending'
        ? { line: waiting[0], from: waiting[1].from, price: waiting[1].price }
        : null,
    )
    reportPills()
    if (!pillLook(next).hold) setPillTick((tick) => tick + 1)
  }

  const commitPill = (id: string) => {
    const state = pillOf(id)
    const spec = entriesRef.current.get(id)?.spec
    if (state.kind !== 'committing' || !spec) return
    void ports.moveOrder(spec, state.price).then((result) => stepPill(id, { type: 'result', ok: result.ok }))
  }

  const stepPill = (id: string, event: PillEvent) => {
    const next = pillStep(pillOf(id), event)
    if (next === pillOf(id)) return
    setPill(id, next)
    if (next.kind === 'committing') commitPill(id)
  }

  const currentLeg = (leg: ExitLegName, entry?: string): string | null => {
    const line = legLine(leg, entry)
    return line ? priceText(line.price) : null
  }

  const pullLeg = (chart: ChartApi, spec: TradeLineSpec, event: PriceLineDragEvent) => {
    const entry = spec.entry!
    const leg: ExitLegName = event.handle === 'tp' ? 'takeProfit' : 'stopLoss'
    const { up, down } = orderLayerPalette(chart).look
    const color = leg === 'stopLoss' ? down : up
    if (event.phase === 'start') {
      dropGhost()
      ghostRef.current = chart.createPriceLine(legPreview(event.price, exitLegName(leg), color))
      return
    }
    if (event.phase === 'move') {
      const ok = entrySideOk(entry, leg, event.price)
      const shown = ports.legPnlAt(spec, event.price)
      ghostRef.current?.applyOptions({
        price: event.price,
        opacity: ok ? 1 : WRONG_SIDE_OPACITY,
        body: !ok ? entrySideHint(entry, leg) : shown && hasPnl(shown) ? shown.text : '',
        bodyColor: !ok ? null : shown?.tone === 'down' ? down : shown?.tone === 'up' ? up : null,
      })
      return
    }
    const line = ghostRef.current
    ghostRef.current = null
    if (!line) return
    if (event.phase !== 'end' || !entrySideOk(entry, leg, event.price)) return retract(line, spec.price)
    if (ports.confirmMove(spec, spec.price)) {
      line.remove()
      return onSetDraft({ leg, price: event.price, key: `entry:${spec.id}`, entry: spec.id })
    }
    dropSent()
    line.applyOptions({ opacity: COMMITTING_OPACITY, body: t`提交中…`, bodyColor: null })
    const previous = currentLeg(leg, spec.id)
    const timer = setTimeout(dropSent, SENT_MAX_MS)
    sentRef.current = { line, leg, entry: spec.id, timer }
    void ports.attachLeg(spec, leg, event.price).then((result) => {
      if (result.ok) return onSetUndo({ leg, previous, key: `entry:${spec.id}`, entry: spec.id })
      if (sentRef.current?.line === line) {
        clearTimeout(sentRef.current.timer)
        sentRef.current = null
      }
      retract(line, spec.price)
    })
  }

  const onDrag = useEffectEvent((chart: ChartApi, spec: TradeLineSpec, event: PriceLineDragEvent) => {
    if (frozen) return
    if (spec.target.kind === 'order' && event.handle && spec.entry) return pullLeg(chart, spec, event)
    if (spec.target.kind === 'order') {
      const entry = entriesRef.current.get(spec.id)
      if (event.phase === 'start') {
        if (entry?.line.options().tagShift) entry.line.applyOptions({ tagShift: 0 })
        if (spec.id === undoLine) onSetUndo(null)
        return stepPill(spec.id, { type: 'dragStart', price: event.price })
      }
      const hint = legMoveHint(spec, event.price, specs, protection)
      if (event.phase === 'move') {
        stepPill(spec.id, { type: 'dragMove', price: event.price })
        if (hint) {
          entry?.line.applyOptions({ body: hint, bodyColor: null, opacity: WRONG_SIDE_OPACITY })
          return
        }
        const shown = entry && spec.leg ? legPnlAt(ports, spec, event.price) : null
        if (entry && shown && hasPnl(shown)) {
          const { up, down } = orderLayerPalette(chart).look
          entry.line.applyOptions({ body: shown.text, bodyColor: shown.tone === 'up' ? up : down })
        } else if (spec.leg) entry?.line.applyOptions({ body: spec.body, bodyColor: null })
        return
      }
      if (event.phase === 'cancel' || hint) {
        entry?.line.applyOptions({ body: spec.body, bodyColor: null })
        return stepPill(spec.id, { type: 'dragCancel' })
      }
      stepPill(spec.id, { type: 'drop', price: event.price, confirm: ports.confirmMove(spec, event.price) })
      if (pillOf(spec.id).kind !== 'pending' || !spec.leg)
        entry?.line.applyOptions({ body: spec.body, bodyColor: null })
      return
    }
    if (!protection || spec.price <= 0 || !spec.draggable) return dropGhost()
    const { held, last } = protection
    const handleLeg: ExitLegName | null =
      event.handle === 'tp' ? 'takeProfit' : event.handle === 'sl' ? 'stopLoss' : null
    const reference = protection.paper && last !== null && last > 0 ? last : spec.price
    const legAt = (price: number) => handleLeg ?? dragOutLeg(held, reference, price)
    const { up, down } = orderLayerPalette(chart).look
    if (event.phase === 'start') {
      dropGhost()
      ghostRef.current = chart.createPriceLine(
        legPreview(event.price, handleLeg ? exitLegName(handleLeg) : '', handleLeg === 'stopLoss' ? down : up),
      )
      return
    }
    if (event.phase === 'move') {
      const leg = legAt(event.price)
      const ok = leg === null || legSideOk(held, leg, event.price, last)
      const shown = ports.pnlAt(event.price)
      ghostRef.current?.applyOptions({
        price: event.price,
        title: leg ? exitLegName(leg) : '',
        color: leg === 'stopLoss' ? down : up,
        opacity: ok ? 1 : WRONG_SIDE_OPACITY,
        body: !ok ? sideHint(leg!, held) : shown && hasPnl(shown) ? shown.text : '',
        bodyColor: !ok ? null : shown?.tone === 'down' ? down : shown?.tone === 'up' ? up : null,
      })
      return
    }
    const line = ghostRef.current
    ghostRef.current = null
    if (!line) return
    const leg = legAt(event.price)
    if (event.phase !== 'end' || leg === null || !legSideOk(held, leg, event.price, last)) {
      if (event.phase === 'end' && leg === null) ports.dropAtEntry(reference, event.price)
      return retract(line, spec.price)
    }
    if (protection.confirm) {
      line.remove()
      return onSetDraft({ leg, price: event.price, key: protection.key })
    }
    dropSent()
    line.applyOptions({ opacity: COMMITTING_OPACITY, body: t`提交中…`, bodyColor: null })
    const previous = currentLeg(leg)
    const timer = setTimeout(dropSent, SENT_MAX_MS)
    sentRef.current = { line, leg, timer }
    const key = protection.key
    void ports.setLeg(leg, event.price).then((result) => {
      if (result.ok) return onSetUndo({ leg, previous, key })
      if (sentRef.current?.line === line) {
        clearTimeout(sentRef.current.timer)
        sentRef.current = null
      }
      retract(line, spec.price)
    })
  })

  const revertPending = useEffectEvent(() => {
    for (const [id, state] of pillsRef.current) if (state.kind === 'pending') stepPill(id, { type: 'revert' })
  })

  const pillButton = (hovered: string): { readonly line: string; readonly key: 'confirm' | 'revert' } | null => {
    for (const key of ['confirm', 'revert'] as const) {
      const suffix = `:${key}`
      if (!hovered.endsWith(suffix)) continue
      const line = hovered.slice(0, -suffix.length)
      if (pillsRef.current.has(line)) return { line, key }
    }
    return null
  }

  const cleanupDrag = () => {
    dropGhost()
    dropSent()
    for (const timer of pillTimersRef.current.values()) clearTimeout(timer)
    pillTimersRef.current.clear()
    pillsRef.current.clear()
    setPending(null)
  }

  return {
    pillsRef,
    sentRef,
    pending,
    pillTick,
    pillOf,
    setPill,
    paintPill,
    stepPill,
    onDrag,
    pillButton,
    revertPending,
    dropSent,
    cleanupDrag,
  }
}
