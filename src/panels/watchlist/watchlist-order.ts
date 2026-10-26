// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

// 自选表里手动排顺序（#704）：拖行，或 Alt+↑ / Alt+↓ 把选中的行上下挪一格。照 OpenMarket 自选的 Manual order
// （openmarket.xyz/learn/core/terminal/watchlist，2026-10-26 读：悬停行拖到想要的位置；选中几行按 Alt+Up/Down 挪；
// 搜索或筛选开着、合并行时不能拖）。键盘的做法照 WAI-ARIA APG 的 Rearrangeable Listbox 示例
// （w3.org/WAI/ARIA/apg/patterns/listbox/examples/listbox-rearrangeable/，2026-10-26 读：Alt+↑ / Alt+↓ 挪选中的项，
// 焦点留在挪过去的项上，读屏能听到它的新位置，完成的动作经实时区域说一句）。
// 这里只算挪到哪（place 动作要的 before）和挪完的先后，改列表走 kit/watchlists.ts 的 place 动作。

/** 挡住手动排序的原因：按列排序时显示的先后由排序定，筛选、合并时看到的邻居不是列表里的邻居，拖了对不上。 */
export type OrderBlock = 'sorted' | 'filtered' | 'aggregated'

export function orderBlock(state: { sorted: boolean; filtered: boolean; aggregated: boolean }): OrderBlock | null {
  if (state.sorted) return 'sorted'
  if (state.aggregated) return 'aggregated'
  if (state.filtered) return 'filtered'
  return null
}

/** 挡住时说的一句：为什么、怎么才能排。 */
export function orderBlockText(block: OrderBlock): string {
  switch (block) {
    case 'sorted':
      return t`按列排序时不能手动排顺序：先点列头回到加进来的顺序`
    case 'aggregated':
      return t`合并行时不能手动排顺序：先在设置里把行模式换回普通`
    case 'filtered':
      return t`搜索或筛选开着时不能手动排顺序：先清掉搜索与筛选`
  }
}

/** 一次挪动：place 动作的 before（不给是放最后）与挪完之后的先后。 */
export type Placement = { before: string | undefined; order: string[] }

/** 把 moving 按 order 里的先后一起插到 before 前面（不给放最后）；锚点自己在挪的里面时往后找第一个不挪的。跟 place 动作同一个算法。 */
export function placeOrder(
  order: readonly string[],
  moving: ReadonlySet<string>,
  before: string | undefined,
): string[] {
  let anchor = before
  if (anchor !== undefined && moving.has(anchor))
    anchor = order.slice(order.indexOf(anchor) + 1).find((ref) => !moving.has(ref))
  const picked = order.filter((ref) => moving.has(ref))
  const rest = order.filter((ref) => !moving.has(ref))
  const at = anchor === undefined ? rest.length : Math.max(0, rest.indexOf(anchor))
  return [...rest.slice(0, at), ...picked, ...rest.slice(at)]
}

const changed = (a: readonly string[], b: readonly string[]) => a.some((ref, index) => ref !== b[index])

/**
 * Alt+↑ / Alt+↓：选中的几行（按显示的先后）一起越过上面 / 下面那一个没选的行。已经在最上面 / 最下面（挪不动）是 null。
 * 不相邻的几行会并到一起（越过的是第一行上面 / 最后一行下面的那个邻居）。
 */
export function stepPlacement(
  order: readonly string[],
  picked: ReadonlySet<string>,
  direction: 'up' | 'down',
): Placement | null {
  const moving = new Set(order.filter((ref) => picked.has(ref)))
  if (moving.size === 0) return null
  const rest = order.filter((ref) => !moving.has(ref))
  let at: number
  // 第一行上面、最后一行下面的都是没选的。
  if (direction === 'up') {
    const above = order.findIndex((ref) => moving.has(ref))
    if (above === 0) return null
    at = above - 1
  } else {
    const below = [...order].reverse().findIndex((ref) => moving.has(ref))
    if (below === 0) return null
    at = rest.length - below + 1
  }
  const before = rest[at]
  const next = placeOrder(order, moving, before)
  return changed(order, next) ? { before, order: next } : null
}

/**
 * 拖到某一行上松手：指针在那一行的上半落在它前面，下半落在它后面。位置没变（放回原处）是 null。
 */
export function dropPlacement(
  order: readonly string[],
  dragging: readonly string[],
  target: string,
  half: 'before' | 'after',
): Placement | null {
  const index = order.indexOf(target)
  if (index < 0) return null
  const before = half === 'before' ? target : order[index + 1]
  const next = placeOrder(order, new Set(dragging), before)
  return changed(order, next) ? { before, order: next } : null
}
