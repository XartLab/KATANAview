// 窗格布局照 lightweight-charts / TradingView：主图和每个副图按「伸缩系数」分高度，窗格之间 1px 分隔线；
// 每格至少 30px（放不下时按比例压缩）；拖分隔线只在相邻两格之间挪高度，总高不变。

export const PANE_SEPARATOR = 1
export const MIN_PANE_HEIGHT = 30
export const MAIN_STRETCH = 3
export const STUDY_STRETCH = 1

export type PaneBox = { top: number; height: number }

/** 按伸缩系数把 total 像素分给各格（整数像素，余数给第一格）。 */
export function layoutPanes(stretches: readonly number[], total: number): PaneBox[] {
  const count = stretches.length
  if (count === 0) return []
  const available = Math.max(0, total - (count - 1) * PANE_SEPARATOR)
  let heights = stretches.map(() => available / count)
  const pinned = new Set<number>()
  const roomy = available >= count * MIN_PANE_HEIGHT
  for (let round = 0; round <= count; round++) {
    const free = stretches.reduce((sum, value, index) => (pinned.has(index) ? sum : sum + Math.max(value, 0)), 0)
    const space = available - pinned.size * MIN_PANE_HEIGHT
    heights = stretches.map((value, index) =>
      pinned.has(index)
        ? MIN_PANE_HEIGHT
        : free > 0
          ? (space * Math.max(value, 0)) / free
          : space / (count - pinned.size),
    )
    if (!roomy) break
    const short = heights.findIndex((height, index) => !pinned.has(index) && height < MIN_PANE_HEIGHT)
    if (short < 0) break
    pinned.add(short)
  }
  const rounded = heights.map((height) => Math.floor(height))
  rounded[0] += available - rounded.reduce((sum, value) => sum + value, 0)
  let top = 0
  return rounded.map((height) => {
    const box = { top, height }
    top += height + PANE_SEPARATOR
    return box
  })
}

/** 拖第 k 条分隔线（第 k 格与第 k+1 格之间）dy 像素后的伸缩系数。heights 是拖动开始时的高度。 */
export function resizePanes(stretches: readonly number[], heights: readonly number[], k: number, dy: number): number[] {
  const next = [...stretches]
  const pair = heights[k] + heights[k + 1]
  if (!(pair >= 2 * MIN_PANE_HEIGHT)) return next
  const upper = Math.min(pair - MIN_PANE_HEIGHT, Math.max(MIN_PANE_HEIGHT, heights[k] + dy))
  const weight = stretches[k] + stretches[k + 1]
  next[k] = (weight * upper) / pair
  next[k + 1] = weight - next[k]
  return next
}

/** y 落在哪一格；落在分隔线上返回 -1。 */
export function paneAt(boxes: readonly PaneBox[], y: number): number {
  return boxes.findIndex((box) => y >= box.top && y < box.top + box.height)
}

/** y 附近（±hit 像素）的分隔线序号，没有返回 -1。 */
export function separatorAt(boxes: readonly PaneBox[], y: number, hit = 4): number {
  for (let k = 0; k < boxes.length - 1; k++) {
    const line = boxes[k].top + boxes[k].height + PANE_SEPARATOR / 2
    if (Math.abs(y - line) <= hit) return k
  }
  return -1
}

/**
 * 窗格位置（CSS 像素），给外面摆图例用。主图 id 是 main，副图 id 是指标实例 id。top、height 相对图表顶部；
 * left 是绘图区左边离图表左边多远（有左价格轴时是它的宽，没有是 0）。
 */
export type PaneInfo = { id: string; top: number; height: number; left: number }
