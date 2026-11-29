// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 搬自 lightweight-charts-drawing（Copyright (c) 2026 deepentropy，MIT 许可，全文见包的 NOTICE）src/core/interact/constants.ts，
// 取自 1524fef（0.11.1 之后的 Unreleased，2026-11-29 读）。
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

/** Touch / pen: a press on an unselected drawing that moves less than this
 *  before it lifts is a tap (selects it); farther, it is a swipe and the chart
 *  pans. A finger wobbles more than the mouse DRAG_THRESHOLD.
 *  10 px: lightweight-charts-drawing 0.11.0 (#35), read 2026-11-29. */
export const TAP_SLOP = 10

/** Touch / pen: a press on an unselected drawing that lifts within this many ms is a tap (selects it); a longer
 *  hold is left to the host and the chart (lightweight-charts starts its long-tap crosshair at 240 ms).
 *  240 ms: lightweight-charts-drawing 0.11.1 `tapMaxDuration` default (#39), read 2026-11-29. */
export const TAP_MAX_DURATION = 240

/** Touch / pen hit slop in px (each side of a stroke): the platform guidelines' 44 px minimum touch target is
 *  22 px on each side; lightweight-charts-drawing 0.11.1 documents `touchHitTolerance: 22` for it (#39),
 *  read 2026-11-29. The mouse keeps HIT_TOLERANCE (6). */
export const TOUCH_HIT_TOLERANCE = 22
