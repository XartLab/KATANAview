// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 搬自 lightweight-charts-drawing（Copyright (c) 2026 deepentropy，MIT 许可，全文见包的 NOTICE）src/core/kinds/_glyph.ts，
// 取自 1524fef（0.11.1 之后的 Unreleased，2026-11-29 读）。
/*
 * Shared hit-test for 1-point glyph kinds (arrow-mark-up/-down, price-label,
 * font-icon). Each renders inside a square bbox of side 2*GLYPH_HALF
 * centered on the click point; the body is hittable anywhere inside that
 * bbox (with HIT_TOLERANCE slop). Handle = the click point itself.
 */
import { GLYPH_HALF, handleHitRadius, hitTolerance, type HitResult, type Pt } from '../shared'

export function glyphHitTest(pts: Pt[], cursor: Pt): HitResult | null {
  const c = pts[0]
  if (Math.hypot(c.x - cursor.x, c.y - cursor.y) <= handleHitRadius()) {
    return { hit: 'handle', handleIndex: 0 }
  }
  if (
    Math.abs(cursor.x - c.x) <= GLYPH_HALF + hitTolerance() &&
    Math.abs(cursor.y - c.y) <= GLYPH_HALF + hitTolerance()
  ) {
    return { hit: 'body' }
  }
  return null
}
