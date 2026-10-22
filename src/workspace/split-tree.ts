// SPDX-License-Identifier: AGPL-3.0-only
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

export type ConsoleLayoutTemplate = '1x1' | '2x1' | '1+2' | '2x2' | '3x2' | '1+3' | 'T'
const TEMPLATE_COUNT: Record<ConsoleLayoutTemplate, number> = {
  '1x1': 1,
  '2x1': 2,
  '1+2': 3,
  '2x2': 4,
  '3x2': 6,
  '1+3': 4,
  T: 3,
}

/**
 * 首屏默认工作区的分割：图表占左上大块，右侧一列（自选在上、盘口在下），整排下面一条通栏放交易表。
 * 版面结构照 TradingView 的默认版面（图表居中、右侧面板列、底部交易面板），OpenMarket 的默认是单图表所以只参考它的面板停靠。
 * 比例（图表约占宽 78%、占高 70%，右列等分）是我们按 1600×900 窗口摊出来的，不是从 TradingView 量的；待用户验收后调。
 * ids 依次是：图表、右上、右下、底部。
 */
export function createDefaultTree(ids: readonly [string, string, string, string]): SplitNode {
  const [chart, side, depth, bottom] = ids.map(pane) as [SplitNode, SplitNode, SplitNode, SplitNode]
  return split('column', split('row', chart, split('column', side, depth, 0.5), 0.78), bottom, 0.7)
}

/** Reflow existing identities only when every leaf has a matching pane. */
export function createTemplateTree(template: ConsoleLayoutTemplate, ids: readonly string[]): SplitNode | null {
  if (ids.length !== TEMPLATE_COUNT[template] || new Set(ids).size !== ids.length) return null
  const p = ids.map(pane)
  switch (template) {
    case '1x1':
      return p[0]
    case '2x1':
      return split('row', p[0], p[1])
    case '1+2':
      return split('row', p[0], split('column', p[1], p[2]), 0.58)
    case '2x2':
      return split('row', split('column', p[0], p[1], 0.38), split('column', p[2], p[3], 0.56))
    case '3x2':
      return split(
        'row',
        split('column', p[0], p[1]),
        split('row', split('column', p[2], p[3]), split('column', p[4], p[5])),
        1 / 3,
      )
    case '1+3':
      return split('row', p[0], split('column', p[1], split('column', p[2], p[3]), 1 / 3), 0.58)
    case 'T':
      return split('column', p[0], split('row', p[1], p[2]), 0.48)
  }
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

export function clampSplitRatio(ratio: number, span: number, firstMinimum: number, secondMinimum: number): number {
  if (!Number.isFinite(ratio) || !Number.isFinite(span) || span <= 0) return 0.5
  if (span < firstMinimum + secondMinimum) return 0.5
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
