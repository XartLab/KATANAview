// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 搬自 lightweight-charts-drawing（Copyright (c) 2026 deepentropy，MIT 许可，全文见包的 NOTICE）src/core/interact/constants.ts，
// 取自 0291d9c（2026-10-22）。
/*
 * Gesture constants of the drawing interaction (moved from OpenTrader
 * DrawingsOverlay, port phase 3).
 */

export const DRAG_THRESHOLD = 3

/** TV interactionTolerance().minDistanceBetweenPoints (mouse): a click this
 *  close to the last / first vertex finishes a path / polyline; dragging a
 *  polyline end this close to the other end closes it. */
export const MIN_DISTANCE_BETWEEN_POINTS = 5

/** Freehand (brush/highlighter) pointer-move sampling: append a new vertex only
 *  once the cursor has travelled this many screen-px from the last sample, so the
 *  stroke stays smooth without an unbounded point count. */
export const FREEHAND_SAMPLE_PX = 2

/** Touch / pen hit slop in px (each side of a stroke). lightweight-charts-drawing 0.11.1 documents
 *  `touchHitTolerance: 22` (#39) and explains it as half of the platform guidelines' 44 px minimum touch target;
 *  that 44 px is quoted from the upstream docs, the original guideline (Apple HIG 44 pt / Material 48 dp) was not
 *  checked by us. Read 2026-11-29. The mouse keeps HIT_TOLERANCE (6). */
export const TOUCH_HIT_TOLERANCE = 22

/** A touch / pen press held longer than this (ms) between down and up does not select a drawing; it is a long press,
 *  left to the host (context menu, crosshair). 240 is lightweight-charts-drawing 0.11.1's `tapMaxDuration` default
 *  (#39), which upstream says is lightweight-charts' own long-press-crosshair delay; read 2026-11-29. */
export const TAP_MAX_DURATION = 240
