// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Single-responsibility hook managing exit-leg draft pills, short-lived
 * post-amend undo state, and draft line dragging on the chart canvas.
 */
import type { ChartApi, PriceLine, PriceLineDragEvent } from '@katanaview/chart'
import type { ExitLegName } from '@katanaview/ledger'
import { useEffect, useEffectEvent, useState } from 'react'
import { token } from '../../appearance/css-token'
import { hasPnl } from '../position-pnl'
import { entrySideHint, entrySideOk, legSideOk, sideHint } from '../trade-actions'
import { exitLegName, type TradeLineSpec } from '../trade-overlay'
import type { OrderLayerPorts, ProtectionInput } from './order-layer-contract'
import { UNDO_MS } from './pill-state'
import { draftPill, legPnlAt } from './trade-lines'

/** Opacity applied when a dragged draft leg sits on the invalid side of price. */
export const WRONG_SIDE_OPACITY = 0.5

/** Pending TP/SL draft pill waiting for ✓ confirm or ⟲ discard. */
export interface LegDraft {
  readonly leg: ExitLegName
  readonly price: number
  readonly key: string
  readonly entry?: string
}

/** Recently committed TP/SL change eligible for timed ⟲ undo. */
export interface ExitUndo {
  readonly leg: ExitLegName
  readonly previous: string | null
  readonly key: string
  readonly entry?: string
}

/** Palette helper shared by order-layer hooks. */
export function orderLayerPalette(chart: ChartApi) {
  const { up, down } = chart.options().colors
  return {
    colors: { buy: up, sell: down, position: token('--signal-blue', '#4fa3ff') },
    look: { up, down },
  }
}

/** Input options for `useExitUndo`. */
export interface UseExitUndoOptions {
  readonly api: ChartApi | null
  readonly lines: readonly TradeLineSpec[]
  readonly protection: ProtectionInput | null
  readonly ports: OrderLayerPorts
}

/**
 * Manages TP/SL draft pill state, undo timeout window, and chart draft line rendering.
 */
export function useExitUndo({ api, lines, protection, ports }: UseExitUndoOptions) {
  const [draft, setDraft] = useState<LegDraft | null>(null)
  const [undo, setUndo] = useState<ExitUndo | null>(null)

  const entryLine = (id: string | undefined): TradeLineSpec | undefined =>
    id ? lines.find((line) => line.id === id && line.entry) : undefined

  const still = (item: { readonly key: string; readonly entry?: string }): boolean =>
    item.entry ? entryLine(item.entry) !== undefined : protection !== null && item.key === protection.key

  const liveDraft = draft && still(draft) ? draft : null
  const liveUndo = undo && still(undo) ? undo : null
  const draftEntry = entryLine(liveDraft?.entry)
  const undoKey = liveUndo ? `${liveUndo.leg}:${liveUndo.previous}` : ''

  useEffect(() => {
    if (!undoKey) return
    const timer = setTimeout(() => setUndo(null), UNDO_MS)
    return () => clearTimeout(timer)
  }, [undoKey])

  const draftHost = liveDraft ? (liveDraft.entry ?? protection?.lineId) : undefined
  const specs = draftHost
    ? lines.map((line) =>
        line.id === draftHost ? { ...line, chips: line.chips.filter((chip) => chip.key === 'reverse') } : line,
      )
    : lines
  const step = specs.find((line) => line.id === (draftHost ?? protection?.lineId))?.step ?? 0

  const legLine = (leg: ExitLegName, entry?: string): TradeLineSpec | undefined => {
    const orderId = entry ? entryLine(entry)?.entry?.orderId : undefined
    return specs.find((item) =>
      orderId
        ? item.bracket?.entry === orderId && item.leg === leg
        : item.protection && item.draggable && item.leg === leg,
    )
  }
  const undoLine = liveUndo ? (legLine(liveUndo.leg, liveUndo.entry)?.id ?? null) : null

  const draftBody = liveDraft ? legPnlAt(ports, draftEntry, liveDraft.price) : null
  const draftText = liveDraft
    ? `${exitLegName(liveDraft.leg)} ${draftBody && hasPnl(draftBody) ? draftBody.text : ''}`.trim()
    : ''

  const moveDraft = useEffectEvent((chart: ChartApi, line: PriceLine, event: PriceLineDragEvent) => {
    if (!liveDraft || (!protection && !draftEntry)) return
    const { up, down } = orderLayerPalette(chart).look
    if (event.phase === 'start') return
    const { leg } = liveDraft
    const entry = draftEntry?.entry
    const hint = entry
      ? !entrySideOk(entry, leg, event.price)
        ? entrySideHint(entry, leg)
        : null
      : protection && !legSideOk(protection.held, leg, event.price, protection.last)
        ? sideHint(leg, protection.held)
        : null
    if (event.phase === 'end' && !hint) return setDraft({ ...liveDraft, price: event.price })
    if (event.phase === 'move' && hint) {
      line.applyOptions({ opacity: WRONG_SIDE_OPACITY, body: hint, bodyColor: null })
      return
    }
    const shown = event.phase === 'move' ? legPnlAt(ports, draftEntry, event.price) : draftBody
    line.applyOptions({
      opacity: 1,
      body: shown && hasPnl(shown) ? shown.text : '',
      bodyColor: shown?.tone === 'down' ? down : shown?.tone === 'up' ? up : null,
    })
    if (event.phase !== 'move') line.glideTo(liveDraft.price)
  })

  const drawDraft = useEffectEvent((chart: ChartApi) => {
    if (!liveDraft) return null
    const { up, down } = orderLayerPalette(chart).look
    const line = chart.createPriceLine(
      draftPill({
        price: liveDraft.price,
        title: exitLegName(liveDraft.leg),
        color: liveDraft.leg === 'stopLoss' ? down : up,
        body: draftBody && hasPnl(draftBody) ? draftBody.text : '',
        bodyColor: draftBody?.tone === 'down' ? down : draftBody?.tone === 'up' ? up : null,
        step,
      }),
    )
    const stop = line.subscribeDrag((event) => moveDraft(chart, line, event))
    return { line, stop }
  })

  useEffect(() => {
    if (!api) return
    const drawn = drawDraft(api)
    return () => {
      drawn?.stop()
      drawn?.line.remove()
    }
  }, [api, liveDraft?.price, liveDraft?.leg, draftText])

  return {
    specs,
    liveDraft,
    liveUndo,
    draftText,
    undoLine,
    setDraft,
    setUndo,
    entryLine,
    legLine,
  }
}
