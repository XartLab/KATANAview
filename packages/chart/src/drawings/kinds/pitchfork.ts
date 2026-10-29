// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 搬自 lightweight-charts-drawing（Copyright (c) 2026 deepentropy，MIT 许可，全文见包的 NOTICE）src/core/kinds/pitchfork.ts，
// 取自 0291d9c（2026-10-22）。
/*
 * Pitchfork family geometry (moved from OpenTrader DrawingsOverlay), shared by
 * the scene (scene/gann.ts) and the hit test (kinds/hit-tests.ts).
 */
import type { Pt } from '../shared'

// TradingView 帮助中心的出处页（2026-10-26 读）：三种都是先在两个极值点之间画一条趋势线、第三点落在第二点上方或下方，
// 中线两侧默认各两组层级线、最多 9 组，有 Extend Lines、Median、Use one color、Background（开关加不透明度）、Style 四选一。
//   Pitchfork（Original）https://www.tradingview.com/support/solutions/43000518141-pitchfork-drawing-tool/
//   Schiff https://www.tradingview.com/support/solutions/43000518140-schiff-pitchfork-drawing-tool/
//   Modified Schiff https://www.tradingview.com/support/solutions/43000791609-modified-schiff-pitchfork-drawing-tool/
//     「its median line originates from a point that is exactly halfway between Point A and Point B」
//   Inside https://www.tradingview.com/support/solutions/43000518146-inside-pitchfork-drawing-tool/
// 待核对：Schiff 页与 Inside 页对起点写的是同一句「located at 1/2 the vertical distance and 1/2 the horizontal
// distance」，照字面跟 Modified Schiff 重合，帮助页之间自相矛盾。下面的起点沿用搬来的实现（照 TV 桌面版的 bundle）：
// Schiff 只取价格的一半、时间留在 P0；Inside 从 mid(P1,P2) 起。要在 TradingView 里实际画一下核对。

/** Pitchfork family geometry (TV): pivot and median direction per variant.
 *  Original: median from P0 through mid(P1,P2). Schiff: median base
 *  (P0.x, (P0.y + P1.y) / 2). Modified Schiff: base mid(P0, P1). Inside:
 *  median from mid(P1,P2) along (P2 − mid(P0,P1)). Level lines are parallel
 *  to the median at ±coeff·(P2−P1)/2 from mid(P1,P2). */
export function pitchforkGeom(
  kind: string,
  pts: Pt[],
): { pivot: Pt; dir: Pt; t1: Pt; t2: Pt; mid: Pt; half: Pt } | null {
  const [p1, p2, p3] = pts
  const mid = { x: (p2.x + p3.x) / 2, y: (p2.y + p3.y) / 2 }
  const half = { x: (p3.x - p2.x) / 2, y: (p3.y - p2.y) / 2 }
  let pivot: Pt = p1
  let dir: Pt
  if (kind === 'schiff-pitchfork') {
    pivot = { x: p1.x, y: (p1.y + p2.y) / 2 }
    dir = { x: mid.x - pivot.x, y: mid.y - pivot.y }
  } else if (kind === 'modified-schiff-pitchfork') {
    pivot = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }
    dir = { x: mid.x - pivot.x, y: mid.y - pivot.y }
  } else if (kind === 'inside-pitchfork') {
    const m01 = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }
    pivot = mid
    dir = { x: p3.x - m01.x, y: p3.y - m01.y }
  } else {
    dir = { x: mid.x - pivot.x, y: mid.y - pivot.y }
  }
  if (Math.hypot(dir.x, dir.y) < 1e-6) return null
  return { pivot, dir, t1: p2, t2: p3, mid, half }
}

/** A ray from `origin` along `dir` to the right pane edge; collapses to the
 *  origin when the direction has no rightward component. */
export function pitchforkExtendRight(origin: Pt, dir: Pt, width: number): Pt {
  if (dir.x <= 0) return origin
  const t = (width - origin.x) / dir.x
  return { x: width, y: origin.y + dir.y * t }
}
