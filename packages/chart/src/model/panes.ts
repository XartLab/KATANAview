// SPDX-License-Identifier: AGPL-3.0-only
// 窗格布局照 lightweight-charts / TradingView：主图和每个副图按「伸缩系数」分高度，窗格之间 1px 分隔线；
// 每格至少 30px（放不下时按比例压缩）；拖分隔线只在相邻两格之间挪高度，总高不变。
// 折叠与最大化照 TradingView 的窗格按钮（2026-10-10 读自帮助中心「How to collapse separate panes?」「How to configure your
// Supercharts」的 Canvas › Buttons）：折叠的格收成一条细条（不画内容，图例和按钮还在），再点展开回到原来的高度；最大化让这一格占满，
// 其余格收成同样的细条。TradingView 的帮助页没写细条多高、最大化时别的格怎么处理，高度和做法是我们定的。

export const PANE_SEPARATOR = 1
export const MIN_PANE_HEIGHT = 30
/** 折叠成细条后的高度（CSS 像素）：放得下一行图例（18px）加上下各几像素；总高不够时让给展开的格，见 layoutPanes。 */
export const COLLAPSED_HEIGHT = 28
export const MAIN_STRETCH = 3
export const STUDY_STRETCH = 1

export type PaneBox = { top: number; height: number }

/**
 * 窗格的折叠与最大化，按副图指标的 id（主图不能自己折叠，只在别的格最大化时跟着收起）。maximized 不是 null 时别的格都按折叠画，
 * 各格自己的 collapsed 留着，退出最大化后恢复。id 不认识的（指标已删）不起作用。
 */
export type PaneLayout = { collapsed: readonly string[]; maximized: string | null }

export const NO_PANE_LAYOUT: PaneLayout = { collapsed: [], maximized: null }

/**
 * 在图上点窗格按钮改了什么（图已经改了，宿主据此存下来）：move 是副图 id 跟相邻的 over 换了位（指标的先后变了，宿主把指标先后存成这样，
 * 再经 setStudies 放回来）；layout 是新的折叠与最大化（宿主存下来，再经 setPaneLayout 放回来）。
 */
export type PaneChange = { type: 'move'; id: string; over: string } | { type: 'layout'; layout: PaneLayout }

const without = (ids: readonly string[], id: string) => ids.filter((item) => item !== id)

/** 这一格现在是不是收成细条（主图的 id 是 main）。 */
export function isCollapsed(layout: PaneLayout, id: string): boolean {
  return layout.maximized !== null ? layout.maximized !== id : layout.collapsed.includes(id)
}

/**
 * 点某一格的折叠 / 展开按钮后的布局。没有最大化时翻转这一格；最大化着时：点最大化那一格的折叠 = 退出最大化并把它折叠，
 * 点别的格的展开 = 退出最大化并把它展开。
 */
export function toggleCollapsed(layout: PaneLayout, id: string): PaneLayout {
  const { collapsed, maximized } = layout
  if (maximized === null)
    return { collapsed: collapsed.includes(id) ? without(collapsed, id) : [...collapsed, id], maximized }
  return { collapsed: id === maximized ? [...without(collapsed, id), id] : without(collapsed, id), maximized: null }
}

/** 点某一格的最大化 / 还原按钮后的布局：已经最大化的还原，否则这一格最大化（它自己的折叠取消）。 */
export function toggleMaximized(layout: PaneLayout, id: string): PaneLayout {
  if (layout.maximized === id) return { collapsed: layout.collapsed, maximized: null }
  return { collapsed: without(layout.collapsed, id), maximized: id }
}

/** 展开着的格按伸缩系数分 available 像素（整数像素，余数给第一格）。 */
function distribute(stretches: readonly number[], available: number): number[] {
  const count = stretches.length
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
  return rounded
}

/**
 * 按伸缩系数把 total 像素分给各格（整数像素，余数给第一格）。collapsed[i] 为真的格收成细条（COLLAPSED_HEIGHT，不参与分配）；
 * 总高放不下时细条让给展开的格（展开的格至少 MIN_PANE_HEIGHT）。没有一格展开着时当作都展开。
 */
export function layoutPanes(
  stretches: readonly number[],
  total: number,
  collapsed: readonly boolean[] = [],
): PaneBox[] {
  const count = stretches.length
  if (count === 0) return []
  const strips = stretches.map((_, index) => collapsed[index] === true)
  if (strips.every(Boolean)) strips.fill(false)
  const stripCount = strips.filter(Boolean).length
  const space = Math.max(0, total - (count - 1) * PANE_SEPARATOR)
  const strip =
    stripCount === 0
      ? 0
      : Math.floor(
          Math.max(0, Math.min(COLLAPSED_HEIGHT, (space - (count - stripCount) * MIN_PANE_HEIGHT) / stripCount)),
        )
  const open = distribute(
    stretches.filter((_, index) => !strips[index]),
    space - stripCount * strip,
  )
  let next = 0
  let top = 0
  return strips.map((collapsedPane) => {
    const box = { top, height: collapsedPane ? strip : open[next++] }
    top += box.height + PANE_SEPARATOR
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
export type PaneInfo = {
  id: string
  top: number
  height: number
  /** 左价格轴的宽（没有左轴时 0）；宿主的图例据此让开价格轴。 */
  left: number
  /** 右价格轴的宽（没有右轴时 0）。 */
  right: number
  /** 这一格现在收成细条（自己折叠了，或别的格最大化了）。 */
  collapsed: boolean
  /** 这一格是最大化的那一格。 */
  maximized: boolean
  /** 能不能上移、下移一格：只有指标的副图能换位，放着序列的副图（比较品种的新面板）和主图都不能。 */
  up: boolean
  down: boolean
}
