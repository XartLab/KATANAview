// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { WatchlistGroup } from '../kit/watchlists'

// 自选表里手动排顺序（#704）：Alt+↑ / Alt+↓ 与行菜单的上移、下移把选中的行挪一格，拖行不靠这里（落点在 kit/watchlist-model.ts 的
// dropPlace，#468）。照 OpenMarket 自选的 Manual order（openmarket.xyz/learn/core/terminal/watchlist，2026-10-26 读：悬停行拖到想要的位置；
// 选中几行按 Alt+Up/Down 挪；搜索或筛选开着、合并行时不能拖）。键盘的做法照 WAI-ARIA APG 的 Rearrangeable Listbox 示例
// （w3.org/WAI/ARIA/apg/patterns/listbox/examples/listbox-rearrangeable/，2026-10-26 读：Alt+↑ / Alt+↓ 挪选中的项，
// 焦点留在挪过去的项上，读屏能听到它的新位置，完成的动作经实时区域说一句）。
// 这里只算挪到哪（place 动作要的分组与 before），改列表走 kit/watchlists.ts 的 place 动作。

/** 挡住手动排序的原因：按列排序时显示的先后由排序定，筛选、合并时看到的邻居不是列表里的邻居，挪了对不上。 */
export type OrderBlock = 'sorted' | 'filtered' | 'aggregated' | 'regrouped'

export function orderBlock(state: {
  sorted: boolean
  filtered: boolean
  aggregated: boolean
  regrouped?: boolean
}): OrderBlock | null {
  if (state.regrouped) return 'regrouped'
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
    case 'regrouped':
      return t`按币种、类型、交易所分组或不分组时不能手动排顺序：先在「⋮」菜单里把分组改回自定义分组`
    case 'filtered':
      return t`搜索或筛选开着时不能手动排顺序：先清掉搜索与筛选`
  }
}

/** 一次挪动：place 动作要的分组（null 是不属于分组的那一段）与 before（不给是放分组末尾），position 是挪完第一个挪动的行在整张列表里排第几。 */
export type Step = { section: string | null; before?: string; position: number }

/**
 * Alt+↑ / Alt+↓：选中的几行按列表里的先后一起越过上面 / 下面那一个没选的行。
 * 越过的是第一个选中行的上一行（↑）/ 最后一个选中行的下一行（↓），不相邻的几行会并到一起；
 * 已经是分组里的第一行（最后一行）时，↑ 挪到上一个分组的末尾、↓ 挪到下一个分组的最前面。
 * 已经在整张列表的最上面 / 最下面（挪不动）是 null。
 */
export function stepPlace(
  groups: readonly WatchlistGroup[],
  picked: ReadonlySet<string>,
  direction: 'up' | 'down',
): Step | null {
  const hit = groups.map((group) => group.refs.map((ref) => picked.has(ref)))
  const at = (pick: 'first' | 'last') => {
    const found = hit.flatMap((marks, g) => marks.flatMap((on, r) => (on ? [{ g, r }] : [])))
    return found.length === 0 ? null : found[pick === 'first' ? 0 : found.length - 1]
  }
  const sectionOf = (g: number) => groups[g].section?.id ?? null
  let target: { section: string | null; before?: string }
  if (direction === 'up') {
    const from = at('first')
    if (!from) return null
    if (from.r > 0) target = { section: sectionOf(from.g), before: groups[from.g].refs[from.r - 1] }
    else if (from.g > 0) target = { section: sectionOf(from.g - 1) }
    else return null
  } else {
    const from = at('last')
    if (!from) return null
    const refs = groups[from.g].refs
    if (from.r < refs.length - 1) {
      const after = refs[from.r + 2]
      target = { section: sectionOf(from.g), ...(after === undefined ? {} : { before: after }) }
    } else if (from.g < groups.length - 1) {
      const first = groups[from.g + 1].refs[0]
      target = { section: sectionOf(from.g + 1), ...(first === undefined ? {} : { before: first }) }
    } else return null
  }
  return { ...target, position: positionAfter(groups, picked, target) }
}

/** 照 place 动作的算法挪完以后，第一个挪动的行在整张列表里排第几（从 1 数）。 */
function positionAfter(
  groups: readonly WatchlistGroup[],
  picked: ReadonlySet<string>,
  target: { section: string | null; before?: string },
): number {
  const moving = groups.flatMap((group) => group.refs.filter((ref) => picked.has(ref)))
  const next = groups.map((group) => ({
    section: group.section?.id ?? null,
    refs: group.refs.filter((r) => !picked.has(r)),
  }))
  const into = next.find((group) => group.section === target.section)
  if (!into) return 1
  const anchor = target.before === undefined ? -1 : into.refs.indexOf(target.before)
  into.refs.splice(anchor < 0 ? into.refs.length : anchor, 0, ...moving)
  return next.flatMap((group) => group.refs).indexOf(moving[0]) + 1
}
