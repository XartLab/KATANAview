// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Chart order-layer orchestrator composing three single-responsibility hooks:
 * - `useExitUndo`: TP/SL draft pills and undo timeout window
 * - `useOrderDrag`: order-pill drag state machine and TP/SL handle previews
 * - `useOrderLayerSync`: chart line reconciliation, Escape dismissal, and click routing
 */
import { useLingui } from '@lingui/react/macro'
import type { PriceLineDragEvent } from '@katanaview/chart'
import type { ExitLegName } from '@katanaview/ledger'
import { useEffectEvent, useImperativeHandle, useRef } from 'react'
import '../../../../styles/chart-trade-lines.css'
import { Button } from '../../../../ui/Button'
import { signedTicks } from '../../../kit/order/order-ticket-offset'
import type { OrderLayerProps, TicketLines } from './order-layer-contract'
import type { PillEvent } from './pill-state'
import type { TradeLineEntry } from './trade-lines'
import { useExitUndo } from './use-exit-undo'
import { useOrderDrag } from './use-order-drag'
import { useOrderLayerSync } from './use-order-layer-sync'

/**
 * Interactive chart overlay for working order pills, position badges, and
 * draggable take-profit / stop-loss handles.
 */
export function OrderLayer({
  api,
  lines,
  protection,
  ports,
  frozen = false,
  onEdit,
  onPills,
  cursorPreview = null,
  ref,
}: OrderLayerProps) {
  const { t } = useLingui()
  const entriesRef = useRef(new Map<string, TradeLineEntry>())
  const listRef = useRef<HTMLUListElement>(null)

  const exitUndo = useExitUndo({ api, lines, protection, ports })

  const drag = useOrderDrag({
    entriesRef,
    specs: exitUndo.specs,
    protection,
    ports,
    frozen,
    undoLine: exitUndo.undoLine,
    legLine: exitUndo.legLine,
    onSetDraft: exitUndo.setDraft,
    onSetUndo: exitUndo.setUndo,
    onPills,
  })

  const sendLeg = (leg: ExitLegName, price: number | null, entry?: string) => {
    const host = exitUndo.entryLine(entry)
    if (entry) return host ? ports.attachLeg(host, leg, price) : Promise.resolve({ ok: false })
    return ports.setLeg(leg, price)
  }

  const syncState = useOrderLayerSync({
    api,
    specs: exitUndo.specs,
    ports,
    entriesRef,
    listRef,
    pillsRef: drag.pillsRef,
    sentRef: drag.sentRef,
    pending: drag.pending,
    pillTick: drag.pillTick,
    undoLine: exitUndo.undoLine,
    liveDraft: exitUndo.liveDraft,
    liveUndo: exitUndo.liveUndo,
    legLine: exitUndo.legLine,
    pillOf: drag.pillOf,
    setPill: drag.setPill,
    paintPill: drag.paintPill,
    stepPill: drag.stepPill,
    pillButton: drag.pillButton,
    onDrag: drag.onDrag,
    sendLeg,
    onSetDraft: exitUndo.setDraft,
    onSetUndo: exitUndo.setUndo,
    onRevertPending: drag.revertPending,
    dropSent: drag.dropSent,
    cleanupDrag: drag.cleanupDrag,
    onEdit,
  })

  const decide = useEffectEvent((line: string, confirm: boolean) => {
    if (drag.pillOf(line).kind === 'pending') drag.stepPill(line, { type: confirm ? 'confirm' : 'revert' })
  })
  const stepFromOutside = useEffectEvent((line: string, event: PillEvent) => drag.stepPill(line, event))
  const draftFromOutside = useEffectEvent((leg: ExitLegName, price: number, entry?: string) => {
    if (entry) exitUndo.setDraft({ leg, price, key: `entry:${entry}`, entry })
    else if (protection) exitUndo.setDraft({ leg, price, key: protection.key })
  })
  const dragFromOutside = useEffectEvent((line: string, event: PriceLineDragEvent) => {
    const spec = exitUndo.specs.find((item) => item.id === line)
    if (api && spec) drag.onDrag(api, spec, event)
  })

  const ticketLinesFromOutside = useEffectEvent((next: TicketLines) => syncState.ticketLines(next))

  useImperativeHandle(
    ref,
    () => ({
      ticketLines: (next) => ticketLinesFromOutside(next),
      decide: (line, confirm) => decide(line, confirm),
      step: (line, event) => stepFromOutside(line, event),
      draft: (leg, price, entry) => draftFromOutside(leg, price, entry),
      drag: (line, event) => dragFromOutside(line, event),
    }),
    [],
  )

  return (
    <>
      {cursorPreview && (
        <div className="kc-trade-cursor-preview" data-testid="kc-cursor-order-preview" role="status">
          {cursorPreview.side === 'buy'
            ? cursorPreview.orderType === 'limit'
              ? t`买限价`
              : cursorPreview.orderType === 'stop_limit'
                ? t`买止损限价`
                : t`买止损`
            : cursorPreview.orderType === 'limit'
              ? t`卖限价`
              : cursorPreview.orderType === 'stop_limit'
                ? t`卖止损限价`
                : t`卖止损`}{' '}
          @{cursorPreview.price}
          {cursorPreview.tickDelta !== null ? ` (${signedTicks(cursorPreview.tickDelta)}t)` : ''}
        </div>
      )}
      {syncState.outside > 0 && (
        <Button
          size="sm"
          className="kc-trade-fit"
          onClick={syncState.fit}
          title={t`缩放价格轴以显示全部交易线，双击价格轴恢复自动缩放`}
        >
          {t`定位图外交易线（${syncState.outside}）`}
        </Button>
      )}
      {exitUndo.specs.length > 0 && (
        <ul ref={listRef} className="kc-visually-hidden" aria-label={t`图上的交易线`}>
          {exitUndo.specs.map((item) => (
            <li key={item.id}>
              {item.title} {item.body}
            </li>
          ))}
          {exitUndo.liveDraft && <li key="draft">{t`草稿：${exitUndo.draftText}（点草稿上的 ✓ 才挂单、⟲ 放弃）`}</li>}
          {syncState.edit && (
            <li key="edit">{t`改单待确认：${syncState.edit.title} ${syncState.edit.from} → ${syncState.edit.price}（点线上的 ✓ 确认、⟲ 放回）`}</li>
          )}
        </ul>
      )}
    </>
  )
}
