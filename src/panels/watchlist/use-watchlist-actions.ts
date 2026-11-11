// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { useState } from 'react'
import { usePanelHost } from '../kit/host'
import { watchlistName } from '../kit/watchlist-name'
import {
  cursorAfterRemove,
  nextSort,
  sortValues,
  type ColumnId,
  type RowGroup,
  type WatchRow,
} from '../kit/watchlist-model'
import {
  watchlistGroups,
  type FlagColor,
  type Watchlist,
  type WatchlistAction,
  type WatchlistSort,
} from '../kit/watchlists'
import { orderBlockText, stepPlace, type OrderBlock } from './watchlist-order'
import type { WatchlistSelection } from './use-watchlist-selection'

// 自选表上改列表的动作（从 WatchlistTable 拆出来，行为不变）：移除、复制与挪到别的列表、排序、加分组、进分组、上移下移、旗标。
// 都走 host.watchlistAction（界面与 window.katana 共用），失败了说一句。

export function useWatchlistActions({
  list,
  lists,
  groups,
  rows,
  order,
  block,
  picking,
  onMessage,
}: {
  list: Watchlist
  /** 全部列表（按旗标排序要查每个品种的旗）。 */
  lists: readonly Watchlist[]
  groups: readonly RowGroup[]
  /** 全部显示出来的行（折叠的组也算）。 */
  rows: readonly WatchRow[]
  /** 看得见的行的顺序。 */
  order: readonly string[]
  block: OrderBlock | null
  picking: WatchlistSelection
  onMessage: (message: string, bad: boolean) => void
}) {
  const host = usePanelHost()
  const { setSelection, targets } = picking
  /** 正在改名的分组。 */
  const [editing, setEditing] = useState<string | null>(null)

  // 合并行背后有几个市场：删除、复制、移动对它们一起生效。
  const expand = (refs: readonly string[]) =>
    refs.flatMap((ref) => rows.find((row) => row.ref === ref)?.members ?? [ref])

  /** 改列表、失败了说一句；done 是成功时说的话（不给就不说）。 */
  const act = (action: WatchlistAction, done?: string) => {
    const result = host.watchlistAction(action)
    if (!result.ok) onMessage(result.message, true)
    else if (done) onMessage(done, false)
    return result
  }
  const remove = (refs: readonly string[]) => {
    if (refs.length === 0) return
    const next = cursorAfterRemove(order, new Set(refs))
    const all = expand(refs)
    const result = host.watchlistAction({ type: 'remove', list: list.id, symbols: all })
    if (!result.ok) {
      onMessage(result.message, true)
      return
    }
    const listName = watchlistName(list)
    const count = all.length
    onMessage(t`已从「${listName}」移除 ${plural(count, { other: '# 个' })}`, false)
    setSelection({ selected: new Set(next === null ? [] : [next]), anchor: next, cursor: next })
  }
  const moveTo = (to: { id: string; name: string }, copy: boolean, refs: readonly string[]) => {
    const all = expand(refs)
    const result = host.watchlistAction(
      copy ? { type: 'add', list: to.id, symbols: all } : { type: 'move', from: list.id, to: to.id, symbols: all },
    )
    if (!result.ok) onMessage(result.message, true)
    else {
      const listName = watchlistName(to)
      const count = all.length
      onMessage(
        result.message ??
          (copy
            ? t`已复制到「${listName}」：${plural(count, { other: '# 个' })}`
            : t`已挪到「${listName}」：${plural(count, { other: '# 个' })}`),
        false,
      )
    }
  }
  /** 排一次：用这一刻的值把组内排好存进列表（之后行情变了不重排）；sort 是 null 回到排序前的顺序。旗标不是列，值是旗在七色里的先后（没旗排最后）。 */
  const sortTo = (sort: WatchlistSort | null) => {
    const values = sort === null ? undefined : sortValues(rows, sort.column, lists)
    const result = host.watchlistAction({ type: 'sort', list: list.id, sort, ...(values ? { values } : {}) })
    if (!result.ok) onMessage(result.message, true)
  }
  const sortBy = (column: ColumnId | 'flag') =>
    sortTo(
      column === 'flag'
        ? list.sort?.column === 'flag'
          ? null
          : { column, descending: false }
        : nextSort(list.sort, column),
    )
  /** 加分组后马上进改名（照 TradingView：新分组的名字直接可改）。 */
  const addSection = (before?: string) => {
    const result = act({ type: 'addSection', list: list.id, ...(before === undefined ? {} : { before }) })
    if (result.ok && result.id) setEditing(result.id)
  }
  const placeInto = (section: string | null, refs: readonly string[], name: string) => {
    const count = expand(refs).length
    return act(
      { type: 'place', list: list.id, symbols: expand(refs), section },
      t`已挪到「${name}」：${plural(count, { other: '# 个' })}`,
    )
  }
  /** Alt+↑ / Alt+↓、行菜单的上移下移：选中的行（没有选择是键盘所在的那一行）一起挪一格，选择和键盘留在它们上面。 */
  const nudge = (direction: 'up' | 'down', refs: readonly string[] = targets()) => {
    if (refs.length === 0) return
    if (block) {
      onMessage(orderBlockText(block), true)
      return
    }
    const picked = new Set(expand(refs))
    const step = stepPlace(watchlistGroups(list), picked, direction)
    if (!step) {
      onMessage(direction === 'up' ? t`已经在最上面` : t`已经在最下面`, false)
      return
    }
    // 目标分组折叠着，挪进去行就看不见了，键盘也跟丢。
    const position = step.position
    const folded = groups.find((group) => (group.section?.id ?? null) === step.section)?.section?.collapsed
    if (folded) {
      onMessage(t`目标分组折叠着：先展开再挪`, true)
      return
    }
    const count = refs.length
    const name =
      count > 1
        ? t`${plural(count, { other: '# 个品种' })}`
        : (rows.find((row) => row.ref === refs[0])?.code ?? refs[0])
    act(
      {
        type: 'place',
        list: list.id,
        symbols: [...picked],
        section: step.section,
        ...(step.before === undefined ? {} : { before: step.before }),
      },
      t`已把 ${name} 挪到第 ${position} 位`,
    )
  }
  const flag = (refs: readonly string[], color: FlagColor | null) => {
    const result = host.watchlistAction({ type: 'flag', symbols: [...refs], color })
    if (!result.ok) onMessage(result.message, true)
  }
  /** 把一句话（失败原因、结果）显示在面板下面那一行。 */
  const report = onMessage
  return {
    editing,
    setEditing,
    report,
    expand,
    act,
    remove,
    moveTo,
    sortBy,
    sortTo,
    addSection,
    placeInto,
    nudge,
    flag,
  }
}

export type WatchlistActions = ReturnType<typeof useWatchlistActions>
