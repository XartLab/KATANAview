// SPDX-License-Identifier: AGPL-3.0-only
import { splitterTuning } from '../styles/motion'
export type SplitNode =
  | { kind: 'pane'; instanceId: string }
  | { kind: 'split'; axis: 'row' | 'column'; ratio: number; defaultRatio: number; children: [SplitNode, SplitNode] }

const pane = (instanceId: string): SplitNode => ({ kind: 'pane', instanceId })
const split = (axis: 'row' | 'column', first: SplitNode, second: SplitNode, ratio = 0.5): SplitNode => ({
  kind: 'split',
  axis,
  ratio,
  defaultRatio: ratio,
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

/** 一棵子树沿 axis 方向至少要多宽 / 高（像素）：窗格取分隔线拖动用的最小宽高，同方向的分割相加再加缝。WorkspaceCanvas 的夹取与拖放预览共用。 */
export function minimumSpan(node: SplitNode, axis: 'row' | 'column', gap: number = splitterTuning.gapPx): number {
  if (node.kind === 'pane') return axis === 'row' ? splitterTuning.minWidthPx : splitterTuning.minHeightPx
  const first = minimumSpan(node.children[0], axis, gap)
  const second = minimumSpan(node.children[1], axis, gap)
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

/**
 * 窗格在版面里水平方向上紧挨着的邻居（没有返回 null）：从该窗格往上找第一个横向分割（row），它在右半就往左找、在左半就往右找，
 * 取对面那一半里紧贴分割线的窗格（再遇到横向分割取靠近的一侧，遇到纵向分割取上面那个）。「移到左 / 右」就是跟这个邻居换位。
 */
export function horizontalNeighbour(node: SplitNode, paneId: string, direction: 'left' | 'right'): string | null {
  const hasPane = (current: SplitNode): boolean =>
    current.kind === 'pane'
      ? current.instanceId === paneId
      : hasPane(current.children[0]) || hasPane(current.children[1])
  const nearest = (current: SplitNode): string => {
    if (current.kind === 'pane') return current.instanceId
    // 横向分割：要左边的邻居就取这块里最右的一格，反之取最左的；纵向分割：取上面那个。
    const pick = current.axis === 'row' ? (direction === 'left' ? 1 : 0) : 0
    return nearest(current.children[pick])
  }
  let found: string | null = null
  const walk = (current: SplitNode): boolean => {
    if (current.kind === 'pane') return current.instanceId === paneId
    const [first, second] = current.children
    const inFirst = hasPane(first)
    const inSecond = !inFirst && hasPane(second)
    if (!inFirst && !inSecond) return false
    // 先让更深的分割有机会认领：只有下面没有合适邻居时才轮到这一层。
    walk(inFirst ? first : second)
    if (found === null && current.axis === 'row') {
      if (direction === 'right' && inFirst) found = nearest(second)
      if (direction === 'left' && inSecond) found = nearest(first)
    }
    return true
  }
  walk(node)
  return found
}

export function snapSplitRatio(ratio: number, span: number, thresholdPx: number): number {
  if (!Number.isFinite(ratio) || !Number.isFinite(span) || span <= 0 || thresholdPx <= 0) return ratio
  return [1 / 3, 0.5, 2 / 3].find((point) => Math.abs(point - ratio) * span <= thresholdPx) ?? ratio
}

/**
 * 把分隔比例夹在两边最小尺寸之间。两边的最小尺寸加起来都放不下时，按两边最小尺寸的比例分（两边一样就是对半）：
 * 一律对半的话，多图预设那种向一边嵌套的树（9 列 = 1 列 | 剩下 8 列）会一层层减半，最后几张图几乎看不见。
 */
export function clampSplitRatio(ratio: number, span: number, firstMinimum: number, secondMinimum: number): number {
  if (!Number.isFinite(ratio) || !Number.isFinite(span) || span <= 0) return 0.5
  if (span < firstMinimum + secondMinimum)
    return firstMinimum + secondMinimum > 0 ? firstMinimum / (firstMinimum + secondMinimum) : 0.5
  const minimum = firstMinimum / span
  const maximum = 1 - secondMinimum / span
  return Math.max(minimum, Math.min(maximum, ratio))
}

export function replaceSplitRatio(node: SplitNode, path: number[], ratio: number): SplitNode {
  if (node.kind !== 'split') return node
  if (path.length === 0) {
    if (!Number.isFinite(ratio) || ratio <= 0 || ratio >= 1 || ratio === node.ratio) return node
    return { ...node, ratio }
  }
  const branch = path[0]
  if (branch !== 0 && branch !== 1) return node
  const child = replaceSplitRatio(node.children[branch], path.slice(1), ratio)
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
