// SPDX-License-Identifier: AGPL-3.0-only
import { clampSplitRatio } from '@katana-ui/react'
import { splitterTuning } from '../../styles/motion'
export type SplitNode =
  | { kind: 'pane'; instanceId: string }
  | { kind: 'split'; axis: 'row' | 'column'; ratio: number; defaultRatio: number; children: [SplitNode, SplitNode] }

const pane = (instanceId: string): SplitNode => ({ kind: 'pane', instanceId })
const split = (
  axis: 'row' | 'column',
  first: SplitNode,
  second: SplitNode,
  ratio = 0.5,
  defaultRatio = ratio,
): SplitNode => ({
  kind: 'split',
  axis,
  ratio,
  defaultRatio,
  children: [first, second],
})

/**
 * 首屏默认工作区的分割（行情首屏，决策记录 2026-10-30；#1730 在自选与页签之间加了品种详情）：左 62 右 38，图表占左边整列；
 * 右列自上而下三格：自选、品种详情、一格放页签（盘口深度等），高度约 0.26 : 0.38 : 0.36。
 * 照 TradingView 右栏 Watchlist 上、详情在下（2026-11-10 读自 cn.tradingview.com），详情要放得下品种头、现价、成交量条和绩效格（约 300 像素，
 * 矮了面板自己滚）；页签那一格比原来的 0.68 让出 0.32。比例是我们按 1600×900 窗口摊出来的，不是从参照产品量的；待用户验收后调。
 * ids 依次是：图表、自选、品种详情、页签那一格。
 */
export function createMarketHomeTree(ids: readonly [string, string, string, string]): SplitNode {
  const [chart, watchlist, details, tabs] = ids.map(pane) as [SplitNode, SplitNode, SplitNode, SplitNode]
  // 第二刀分的是自选以下的 0.74：详情占其中 0.514（≈ 0.38 / 0.74）。
  return split('row', chart, split('column', watchlist, split('column', details, tabs, 0.514), 0.26), 0.62)
}

/**
 * 多图排列预设（#706）：照 TradingView「Layout setup / Select layout」菜单里 1–9 图的格子，一个不多一个不少。
 * 出处：TradingView 博客「New chart layout patterns at your disposal」（2024-06-28）的菜单截图 new-chart-layout-patterns-1.png，
 * https://www.tradingview.com/blog/en/new-chart-layout-patterns-45487/ ，2026-10-26 读；那一批新增的 12 种里 1–9 图的 10 种
 * （4 图 2 种、5 图 2 种、6 图 2 种、8 图 1 种、9 图 3 种）连同原有的一起列在截图里，图标的格子形状照截图逐个对。
 * 10 图以上（截图里还有 10、12、14、16）不做：我们一个工作区最多 MAX_PANES 格，还要留给非图表的面板。
 * 2025-05 又加的 12 种（https://www.tradingview.com/blog/en/more-chart-layout-options-52228/ ，正文只写了数量、没写形状）不在这一批里，没做。
 * 分割比例：截图里的图标只有 28 像素见方，看得出线大致等分（二分、三分），等分以外的比例量不准，一律按等分做（待核对）。
 * 顺序：先按图数，同图数里照截图从左到右；格子编号是阅读顺序（从上到下、从左到右），已有的图按这个顺序填进去。
 */
export const LAYOUT_PRESETS = [
  { id: '1', count: 1 },
  { id: '2-cols', count: 2 },
  { id: '2-rows', count: 2 },
  { id: '3-rows', count: 3 },
  { id: '3-cols', count: 3 },
  { id: '3-left1-right2', count: 3 },
  { id: '3-top2-bottom1', count: 3 },
  { id: '3-top1-bottom2', count: 3 },
  { id: '3-left2-right1', count: 3 },
  { id: '4-grid', count: 4 },
  { id: '4-cols', count: 4 },
  { id: '4-rows', count: 4 },
  { id: '4-left1-right3', count: 4 },
  { id: '4-left3-right1', count: 4 },
  { id: '4-top1-bottom3', count: 4 },
  { id: '4-top2-bottom1-1', count: 4 },
  { id: '4-cols2-right2', count: 4 },
  { id: '5-top1-bottom4', count: 5 },
  { id: '5-left1-right4', count: 5 },
  { id: '5-top2-bottom3', count: 5 },
  { id: '5-top3-bottom2', count: 5 },
  { id: '5-cols', count: 5 },
  { id: '5-rows', count: 5 },
  { id: '6-grid-3x2', count: 6 },
  { id: '6-grid-2x3', count: 6 },
  { id: '6-top2-bottom4', count: 6 },
  { id: '6-cols', count: 6 },
  { id: '6-rows', count: 6 },
  { id: '7-cols', count: 7 },
  { id: '8-grid-4x2', count: 8 },
  { id: '8-grid-2x4', count: 8 },
  { id: '8-cols', count: 8 },
  { id: '8-rows', count: 8 },
  { id: '9-grid', count: 9 },
  { id: '9-cols', count: 9 },
  { id: '9-rows', count: 9 },
] as const satisfies readonly { id: string; count: number }[]
export type LayoutPresetId = (typeof LAYOUT_PRESETS)[number]['id']

export const isLayoutPreset = (id: unknown): id is LayoutPresetId => LAYOUT_PRESETS.some((preset) => preset.id === id)
export const presetCount = (id: LayoutPresetId): number => LAYOUT_PRESETS.find((preset) => preset.id === id)!.count

/** 几格沿一个方向等分：嵌套成二叉树，第一格占 1/n，余下的再等分，每格最后一样宽。 */
function even(axis: 'row' | 'column', nodes: readonly SplitNode[]): SplitNode {
  if (nodes.length === 1) return nodes[0]
  return split(axis, nodes[0], even(axis, nodes.slice(1)), 1 / nodes.length)
}
/** 网格：rows 行、每行 cols 格，按阅读顺序取格子。 */
const grid = (cols: number, rows: number, p: readonly SplitNode[]): SplitNode =>
  even(
    'column',
    Array.from({ length: rows }, (_, row) => even('row', p.slice(row * cols, row * cols + cols))),
  )

/** 预设的分格树：ids 是各格的窗格 id（阅读顺序），个数要正好等于预设的格数、不能重复，否则 null。 */
export function createPresetTree(preset: LayoutPresetId, ids: readonly string[]): SplitNode | null {
  if (!isLayoutPreset(preset) || ids.length !== presetCount(preset) || new Set(ids).size !== ids.length) return null
  const p = ids.map(pane)
  // 「左 / 上」是第一个孩子：row 是左右排，column 是上下排。
  switch (preset) {
    case '1':
      return p[0]
    case '2-cols':
    case '3-cols':
    case '4-cols':
    case '5-cols':
    case '6-cols':
    case '7-cols':
    case '8-cols':
    case '9-cols':
      return even('row', p)
    case '2-rows':
    case '3-rows':
    case '4-rows':
    case '5-rows':
    case '6-rows':
    case '8-rows':
    case '9-rows':
      return even('column', p)
    case '3-left1-right2':
      return split('row', p[0], even('column', p.slice(1)))
    case '3-top2-bottom1':
      return split('column', even('row', p.slice(0, 2)), p[2])
    case '3-top1-bottom2':
      return split('column', p[0], even('row', p.slice(1)))
    case '3-left2-right1':
      return split('row', even('column', p.slice(0, 2)), p[2])
    case '4-grid':
      return grid(2, 2, p)
    case '4-left1-right3':
      return split('row', p[0], even('column', p.slice(1)))
    case '4-left3-right1':
      return split('row', even('column', p.slice(0, 3)), p[3])
    case '4-top1-bottom3':
      return split('column', p[0], even('row', p.slice(1)))
    // 上面一半左右两格，下面一半再分上下两条通栏。
    case '4-top2-bottom1-1':
      return split('column', even('row', p.slice(0, 2)), even('column', p.slice(2)))
    // 三列：左、中各一格，右列上下两格。
    case '4-cols2-right2':
      return even('row', [p[0], p[1], even('column', p.slice(2))])
    case '5-top1-bottom4':
      return split('column', p[0], even('row', p.slice(1)))
    case '5-left1-right4':
      return split('row', p[0], even('column', p.slice(1)))
    case '5-top2-bottom3':
      return split('column', even('row', p.slice(0, 2)), even('row', p.slice(2)))
    case '5-top3-bottom2':
      return split('column', even('row', p.slice(0, 3)), even('row', p.slice(3)))
    case '6-grid-3x2':
      return grid(3, 2, p)
    case '6-grid-2x3':
      return grid(2, 3, p)
    case '6-top2-bottom4':
      return split('column', even('row', p.slice(0, 2)), even('row', p.slice(2)))
    case '8-grid-4x2':
      return grid(4, 2, p)
    case '8-grid-2x4':
      return grid(2, 4, p)
    case '9-grid':
      return grid(3, 3, p)
  }
}

export type CellRect = { x: number; y: number; width: number; height: number }

/** 分格树里每一格占的矩形（单位正方形里的比例，不算分隔条），按阅读顺序；菜单上的预设图标和单测用。 */
export function splitCells(node: SplitNode, rect: CellRect = { x: 0, y: 0, width: 1, height: 1 }): CellRect[] {
  if (node.kind === 'pane') return [rect]
  const { x, y, width, height } = rect
  const [first, second] = node.children
  if (node.axis === 'row') {
    const left = width * node.ratio
    return [
      ...splitCells(first, { x, y, width: left, height }),
      ...splitCells(second, { x: x + left, y, width: width - left, height }),
    ]
  }
  const top = height * node.ratio
  return [
    ...splitCells(first, { x, y, width, height: top }),
    ...splitCells(second, { x, y: y + top, width, height: height - top }),
  ]
}

/** 下单面板在纵向分栏里的保底高度（像素）：1366×768 / 1600×900 下先让出盘口，保证止盈止损两框完整露出（#3879）。 */
export const ORDER_TICKET_MIN_HEIGHT_PX = 520

/** 一棵子树沿 axis 方向至少要多宽 / 高（像素）：窗格取分隔线拖动用的最小宽高（可按窗格内容给更高下限），同方向的分割相加再加缝。WorkspaceCanvas 的夹取与拖放预览共用。 */
export function minimumSpan(
  node: SplitNode,
  axis: 'row' | 'column',
  gap: number = splitterTuning.gapPx,
  paneMinimum?: (instanceId: string, axis: 'row' | 'column') => number,
): number {
  if (node.kind === 'pane')
    return (
      paneMinimum?.(node.instanceId, axis) ?? (axis === 'row' ? splitterTuning.minWidthPx : splitterTuning.minHeightPx)
    )
  const first = minimumSpan(node.children[0], axis, gap, paneMinimum)
  const second = minimumSpan(node.children[1], axis, gap, paneMinimum)
  return node.axis === axis ? first + second + gap : Math.max(first, second)
}

/**
 * 分格树摊在一块像素矩形里时每个窗格占的矩形（窗格 id → 矩形）：跟 WorkspaceCanvas 的 grid 一样，两个孩子之间隔 gap 像素，
 * 余下的宽 / 高按 ratio 分，并且像画布那样用 clampSplitRatio 夹在两边的最小尺寸之间。拖面板时拿它算「松手后面板会占多大」。
 */
export function splitRects(node: SplitNode, rect: CellRect, gap: number): Map<string, CellRect> {
  if (node.kind === 'pane') return new Map([[node.instanceId, rect]])
  const { x, y, width, height } = rect
  const [first, second] = node.children
  const row = node.axis === 'row'
  const extent = Math.max(0, (row ? width : height) - gap)
  const ratio = clampSplitRatio(
    node.ratio,
    extent,
    minimumSpan(first, node.axis, gap),
    minimumSpan(second, node.axis, gap),
  )
  const head = extent * ratio
  const tail = extent - head
  return new Map([
    ...splitRects(first, row ? { x, y, width: head, height } : { x, y, width, height: head }, gap),
    ...splitRects(
      second,
      row ? { x: x + head + gap, y, width: tail, height } : { x, y: y + head + gap, width, height: tail },
      gap,
    ),
  ])
}

/** 窗格按阅读顺序（树的先序：左 / 上的在前）。 */
export function splitLeaves(node: SplitNode): string[] {
  return node.kind === 'pane' ? [node.instanceId] : [...splitLeaves(node.children[0]), ...splitLeaves(node.children[1])]
}

/** 把一个窗格换成一棵子树（它原来占的地方整块给子树）；没有这个窗格原样返回。 */
export function replaceSplitLeaf(node: SplitNode, instanceId: string, replacement: SplitNode): SplitNode {
  if (node.kind === 'pane') return node.instanceId === instanceId ? replacement : node
  const first = replaceSplitLeaf(node.children[0], instanceId, replacement)
  const second = replaceSplitLeaf(node.children[1], instanceId, replacement)
  return first === node.children[0] && second === node.children[1] ? node : { ...node, children: [first, second] }
}

export function swapSplitLeaves(node: SplitNode, firstId: string, secondId: string): SplitNode {
  if (firstId === secondId || !firstId || !secondId) return node
  const has = (current: SplitNode, id: string): boolean =>
    current.kind === 'pane' ? current.instanceId === id : has(current.children[0], id) || has(current.children[1], id)
  if (!has(node, firstId) || !has(node, secondId)) return node
  const swap = (current: SplitNode): SplitNode =>
    current.kind === 'pane'
      ? {
          ...current,
          instanceId:
            current.instanceId === firstId ? secondId : current.instanceId === secondId ? firstId : current.instanceId,
        }
      : { ...current, children: [swap(current.children[0]), swap(current.children[1])] }
  return swap(node)
}

/** 格子的四个方向（移到、合并用）。左右跨的是横向分割（row），上下跨的是纵向分割（column）。 */
export type PaneDirection = 'left' | 'right' | 'up' | 'down'
export const PANE_DIRECTIONS: readonly PaneDirection[] = ['left', 'right', 'up', 'down']
/** 四个方向各算一次。 */
export const byDirection = <T>(of: (direction: PaneDirection) => T): Record<PaneDirection, T> => ({
  left: of('left'),
  right: of('right'),
  up: of('up'),
  down: of('down'),
})
const axisOf = (direction: PaneDirection): 'row' | 'column' =>
  direction === 'left' || direction === 'right' ? 'row' : 'column'
/** 往右 / 下是往分割的第二个孩子那边。 */
const forward = (direction: PaneDirection) => direction === 'right' || direction === 'down'

/** 分格树里一个孩子在单位正方形里占的矩形（按 ratio，不算缝）。 */
const childRect = (node: Extract<SplitNode, { kind: 'split' }>, rect: CellRect, index: 0 | 1): CellRect => {
  const row = node.axis === 'row'
  const head = (row ? rect.width : rect.height) * node.ratio
  if (row) return index === 0 ? { ...rect, width: head } : { ...rect, x: rect.x + head, width: rect.width - head }
  return index === 0 ? { ...rect, height: head } : { ...rect, y: rect.y + head, height: rect.height - head }
}

/**
 * 窗格在版面里某个方向上紧挨着的邻居（没有返回 null）：从该窗格往上找第一个跨这个方向的分割（左右找 row、上下找 column），
 * 它在后半就往前找、在前半就往后找，取对面那一半里紧贴分割线的窗格：再遇到同向分割取靠近的一侧；遇到另一向的分割，取跟这一格的
 * 左 / 上边对齐的那一侧（2×2 里右上那格往下是右下，不是左下；默认版面的图表往右仍是右列最上面的自选）。
 * 「移到左 / 右 / 上 / 下」就是跟这个邻居换位。
 */
export function paneNeighbour(node: SplitNode, paneId: string, direction: PaneDirection): string | null {
  const axis = axisOf(direction)
  const ahead = forward(direction)
  const unit: CellRect = { x: 0, y: 0, width: 1, height: 1 }
  const hasPane = (current: SplitNode): boolean =>
    current.kind === 'pane'
      ? current.instanceId === paneId
      : hasPane(current.children[0]) || hasPane(current.children[1])
  const rectOf = (current: SplitNode, rect: CellRect): CellRect | null => {
    if (current.kind === 'pane') return current.instanceId === paneId ? rect : null
    return (
      rectOf(current.children[0], childRect(current, rect, 0)) ??
      rectOf(current.children[1], childRect(current, rect, 1))
    )
  }
  const own = rectOf(node, unit)
  if (!own) return null
  // 另一向上这一格从哪儿起（左右移看上边，上下移看左边）。
  const start = axis === 'row' ? own.y : own.x
  const nearest = (current: SplitNode, rect: CellRect): string => {
    if (current.kind === 'pane') return current.instanceId
    if (current.axis === axis) {
      // 同向分割：往后找就取这块里最前的一格，往前找取最后的。
      const pick = ahead ? 0 : 1
      return nearest(current.children[pick], childRect(current, rect, pick))
    }
    const second = childRect(current, rect, 1)
    const pick = start >= (axis === 'row' ? second.y : second.x) - 1e-9 ? 1 : 0
    return nearest(current.children[pick], pick === 1 ? second : childRect(current, rect, 0))
  }
  let found: string | null = null
  const walk = (current: SplitNode, rect: CellRect): boolean => {
    if (current.kind === 'pane') return current.instanceId === paneId
    const [first, second] = current.children
    const inFirst = hasPane(first)
    const inSecond = !inFirst && hasPane(second)
    if (!inFirst && !inSecond) return false
    // 先让更深的分割有机会认领：只有下面没有合适邻居时才轮到这一层。
    walk(inFirst ? first : second, childRect(current, rect, inFirst ? 0 : 1))
    if (found === null && current.axis === axis) {
      if (ahead && inFirst) found = nearest(second, childRect(current, rect, 1))
      if (!ahead && inSecond) found = nearest(first, childRect(current, rect, 0))
    }
    return true
  }
  walk(node, unit)
  return found
}

/** 沿合并方向摊开的一段：extent 是现在的长度，fallback 是各分割都在默认位置时的长度。 */
type Segment = { node: SplitNode; extent: number; fallback: number }

/**
 * 合并相邻的两格（照 Blender 的 Join Areas：从一块拖进相邻的一块，两块并成一块，2026-11-23 读自 Blender 5.3 手册
 * Interface › Window System › Areas）：paneId 这一格吞掉 direction 那边紧挨着、跟它共用一整条边的那一格，占下两格加起来的地方。
 * 手册没写两块要不要一样宽 / 高；我们要求共用一整条边，因为合出来要还是一个矩形格子（分格树里只有矩形）。共用不了整条边
 * （对面那块再按另一向分过、或这一格只占分割线一侧的一部分）就是 null，不合。返回新树与被吞掉的窗格 id。
 * 做法：找到两格之间那条分割线所在的分割（往上只经过同向的分割）；它两边沿这个方向摊成一串（只摊通往两格的那条同向链，
 * 链外的子树整块不动），两格并成一段，再按原来的长度重新串成同向的分割。别的格子摊在画布上的长度不变。
 */
export function mergeSplitLeaf(
  node: SplitNode,
  paneId: string,
  direction: PaneDirection,
): { tree: SplitNode; removed: string } | null {
  const axis = axisOf(direction)
  const ahead = forward(direction)
  // 从根走到这一格：每一步记下经过的分割和走的是第几个孩子。
  const path: { split: Extract<SplitNode, { kind: 'split' }>; index: 0 | 1 }[] = []
  const find = (current: SplitNode): boolean => {
    if (current.kind === 'pane') return current.instanceId === paneId
    for (const index of [0, 1] as const) {
      path.push({ split: current, index })
      if (find(current.children[index])) return true
      path.pop()
    }
    return false
  }
  if (!find(node)) return null
  // 往上找分割线：经过的分割都得是同向的（另一向的分割说明这一格只占那条边的一部分），并且这一格在线的这一侧。
  let at = path.length - 1
  while (at >= 0) {
    const { split, index } = path[at]
    if (split.axis !== axis) return null
    if (index === (ahead ? 0 : 1)) break
    at -= 1
  }
  if (at < 0) return null
  const divider = path[at].split
  // 对面那块往线这边走，只经过同向的分割，走到的那一格就是要吞的。
  let other = divider.children[ahead ? 1 : 0]
  while (other.kind === 'split') {
    if (other.axis !== axis) return null
    other = other.children[ahead ? 0 : 1]
  }
  const removed = other.instanceId

  // 一块沿 axis 摊成几段：往线那头（toward：0 是第一个孩子那头）一路走到底，链外的孩子整块成一段。
  // 每段同时按 ratio 和 defaultRatio 各摊一次：重新串起来的分割也带回「双击分割线回到默认」的那个位置（PR #2298 审查：重建的节点原来丢了 defaultRatio）。
  const chain = (start: SplitNode, extent: number, fallback: number, toward: 0 | 1): Segment[] => {
    const away: Segment[] = []
    let current = start
    let length = extent
    let base = fallback
    const cut = (total: number, ratio: number) => {
      const head = total * ratio
      return toward === 0 ? [head, total - head] : [total - head, head]
    }
    while (current.kind === 'split') {
      const [near, far] = cut(length, current.ratio)
      const [nearBase, farBase] = cut(base, current.defaultRatio)
      away.push({ node: current.children[toward === 0 ? 1 : 0], extent: far, fallback: farBase })
      current = current.children[toward]
      length = near
      base = nearBase
    }
    // 线那头的那一格放最后，其余按离线从远到近。
    return [...away, { node: current, extent: length, fallback: base }]
  }
  const before = chain(divider.children[0], divider.ratio, divider.defaultRatio, 1)
  const after = chain(divider.children[1], 1 - divider.ratio, 1 - divider.defaultRatio, 0).reverse()
  const last = before[before.length - 1]
  const joined: Segment = {
    node: pane(paneId),
    extent: last.extent + after[0].extent,
    fallback: last.fallback + after[0].fallback,
  }
  const segments = [...before.slice(0, -1), joined, ...after.slice(1)]
  const round = (value: number) => Math.round(value * 1000) / 1000
  const build = (items: readonly Segment[]): SplitNode => {
    if (items.length === 1) return items[0].node
    const total = items.reduce((sum, item) => sum + item.extent, 0)
    const totalBase = items.reduce((sum, item) => sum + item.fallback, 0)
    return split(
      axis,
      items[0].node,
      build(items.slice(1)),
      round(items[0].extent / total),
      round(items[0].fallback / totalBase),
    )
  }
  const rebuilt = build(segments)
  const replace = (current: SplitNode): SplitNode =>
    current === divider
      ? rebuilt
      : current.kind === 'pane'
        ? current
        : { ...current, children: [replace(current.children[0]), replace(current.children[1])] }
  return { tree: replace(node), removed }
}

// 夹取的实现在组件库的 Splitter（#1901）；工作区的代码与测试仍从这里取。
export { clampSplitRatio }

type Branch = Extract<SplitNode, { kind: 'split' }>

export type SplitSegment = { index: 0 | 1; start: number; joint: number }

export function crossingBranches(node: Branch): [Branch, Branch] | undefined {
  const [a, b] = node.children
  if (a.kind === 'split' && b.kind === 'split' && a.axis === b.axis && a.axis !== node.axis) return [a, b]
}

export function replaceSplitRatio(node: SplitNode, path: number[], ratio: number, segment?: SplitSegment): SplitNode {
  if (node.kind !== 'split') return node
  if (path.length === 0) {
    if (!Number.isFinite(ratio) || ratio <= 0 || ratio >= 1) return node
    if (ratio === (segment?.start ?? node.ratio)) return node
    if (segment === undefined) return { ...node, ratio }
    // 十字交点处换切分顺序。两列变两行（反向同理），只改拖动段，四个子树原样保留。
    const crossing = crossingBranches(node)
    if (!crossing || ![segment.start, segment.joint].every((value) => value > 0 && value < 1)) return node
    const [a, b] = crossing
    const part = (index: 0 | 1) =>
      split(
        node.axis,
        a.children[index],
        b.children[index],
        index === segment.index ? ratio : segment.start,
        node.defaultRatio,
      )
    return split(a.axis, part(0), part(1), segment.joint, a.defaultRatio)
  }
  const branch = path[0]
  if (branch !== 0 && branch !== 1) return node
  const child = replaceSplitRatio(node.children[branch], path.slice(1), ratio, segment)
  if (child === node.children[branch]) return node
  const children: [SplitNode, SplitNode] = [...node.children]
  children[branch] = child
  return { ...node, children }
}

/** Split the focused pane in place, preserving every unrelated branch and its ratio. */
export function addSplitLeaf(
  node: SplitNode,
  instanceId: string,
  focusedId: string | undefined,
  axis: 'row' | 'column' = 'row',
): SplitNode {
  const contains = (current: SplitNode, id: string): boolean =>
    current.kind === 'pane'
      ? current.instanceId === id
      : contains(current.children[0], id) || contains(current.children[1], id)
  const firstId = (current: SplitNode): string =>
    current.kind === 'pane' ? current.instanceId : firstId(current.children[0])
  const targetId = focusedId && contains(node, focusedId) ? focusedId : firstId(node)
  const insert = (current: SplitNode): SplitNode => {
    if (current.kind === 'pane')
      return current.instanceId === targetId ? split(axis, current, pane(instanceId)) : current
    const first = insert(current.children[0])
    if (first !== current.children[0]) return { ...current, children: [first, current.children[1]] }
    const second = insert(current.children[1])
    return second === current.children[1] ? current : { ...current, children: [current.children[0], second] }
  }
  return insert(node)
}

/**
 * 在整棵树的外面再分一刀：原来的整棵树占 1 - ratio，新窗格占 ratio（沿 axis 排在后面）。
 * 跟 addSplitLeaf 不同，它不是切某一格，而是切出一整条放在整个工作区的边上，新窗格因此总有工作区一边的全长。
 */
export function addRootSplitLeaf(
  node: SplitNode,
  instanceId: string,
  axis: 'row' | 'column',
  newShare: number,
): SplitNode {
  const ratio = 1 - newShare
  return split(axis, node, pane(instanceId), ratio, ratio)
}

function removeLeaf(node: SplitNode, instanceId: string): SplitNode | null {
  if (node.kind === 'pane') return node.instanceId === instanceId ? null : node
  const left = removeLeaf(node.children[0], instanceId)
  const right = removeLeaf(node.children[1], instanceId)
  if (left === node.children[0] && right === node.children[1]) return node
  if (!left) return right
  if (!right) return left
  return { ...node, children: [left, right] }
}

export function removeSplitLeaf(node: SplitNode, instanceId: string): SplitNode {
  return removeLeaf(node, instanceId) ?? node
}
