// SPDX-License-Identifier: AGPL-3.0-only

// 自选表的行窗口（#2978）：行多到一定数目时只渲染看得见的那一段（上下多渲染一些），其余用两块空白顶住高度，滚动条与行号照旧。
// 行高是固定的（宽松 40 / Graphite 44 / 紧凑 26，分组标题行另一个高度），所以按行高累加就知道每一行在哪，不用量。
// 纯函数：给每一项的顶（相对第一项）、滚动位置与可见高度，算出要渲染第几项到第几项。

/**
 * 行数（含分组标题行）超过它才开窗口：500。一个列表最多 250 只（kit/symbol/watchlists.ts），加上分组标题行也到不了 500，
 * 普通列表永远整张渲染、跟以前一样；只有「全部」「未分组」这种几张列表合起来的视图会超过（最多 50 × 250 = 12500 行）。
 * 2026-12-22 在 Chromium 里量（PR #2978）：4000 行整张渲染、开两列小图时滚动几秒渲染进程涨到 5GB 被杀，2500 行不开窗口还能滚。
 */
export const WINDOW_MIN = 500
/** 上下各多渲染多少像素：800，宽松行高下 20 行，一次甩滚轮（Chrome 一格 100 像素）滚不出渲染好的范围。 */
export const OVERSCAN_PX = 800
/** 窗口的两头按 20 项对齐：两头各每滚 20 行（宽松 800 像素）才换一次，滚动时表一秒只重渲染几次，不是每帧。 */
export const CHUNK = 20

/** 每一项的顶：tops[i] 是第 i 项的上沿，tops[n] 是最后一项的下沿（总高）。heights 是每一项的高。 */
export function rowTops(heights: readonly number[]): Float64Array {
  const tops = new Float64Array(heights.length + 1)
  for (let i = 0; i < heights.length; i += 1) tops[i + 1] = tops[i] + heights[i]
  return tops
}

/** 第一个下沿在 y 之下的项（二分）。 */
function firstBelow(tops: Float64Array, y: number): number {
  let lo = 0
  let hi = tops.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (tops[mid + 1] <= y) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * 要渲染的项 [start, end)：跟 [scrollTop − OVERSCAN_PX, scrollTop + viewport + OVERSCAN_PX] 有交的项，两头按 CHUNK 对齐。
 * scrollTop 从第一项的上沿算（调用方减掉吸顶列头的高）。
 */
export function rowWindow(tops: Float64Array, scrollTop: number, viewport: number): { start: number; end: number } {
  const count = tops.length - 1
  if (count <= 0) return { start: 0, end: 0 }
  const first = firstBelow(tops, Math.max(0, scrollTop - OVERSCAN_PX))
  const last = firstBelow(tops, Math.max(0, scrollTop + viewport + OVERSCAN_PX))
  return { start: Math.floor(first / CHUNK) * CHUNK, end: Math.min(count, Math.ceil((last + 1) / CHUNK) * CHUNK) }
}
