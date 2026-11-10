// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type DragEvent } from 'react'
import { dropPlace, type DropOver, type RowGroup } from '../kit/watchlist-model'
import type { Watchlist } from '../kit/watchlists'
import type { WatchlistActions } from './use-watchlist-actions'
import type { WatchlistSelection } from './use-watchlist-selection'

// 自选的拖动（从 WatchlistTable 拆出来，行为不变）：品种拖到别的行或标题行上换位置、进出分组（HTML 拖放，跟工作区标签一样）。
// 落点怎么算在 kit/watchlist-model.ts 的 dropPlace。

/** 拖动中的品种的 MIME：只认自己表里拖出来的，别的东西拖进来不接。 */
export const DRAG_TYPE = 'application/x-katana-watchlist'

export type DropTarget = { ref: string } | { section: string }

export function useWatchlistDrag({
  list,
  groups,
  order,
  picking,
  actions,
}: {
  list: Watchlist
  groups: readonly RowGroup[]
  order: readonly string[]
  picking: WatchlistSelection
  actions: WatchlistActions
}) {
  const { selection } = picking
  const { expand, act } = actions
  /** 拖动中的品种与指针所在的落点（画横线用）。 */
  const [dragging, setDragging] = useState<string[] | null>(null)
  const [over, setOver] = useState<DropOver | null>(null)

  /** 拖起的品种：按住的行在选择里就拖整个选择，不然只拖这一行。 */
  const onDragStart = (event: DragEvent<HTMLElement>, ref: string) => {
    const picked = selection.selected.has(ref) ? order.filter((item) => selection.selected.has(item)) : [ref]
    const refs = expand(picked)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(refs))
    setDragging(refs)
  }
  const endDrag = () => {
    setDragging(null)
    setOver(null)
  }
  /**
   * 指针在行的上半还是下半；标题行只有最上面四分之一算「上半」（落到上一个分组末尾），其余都算进这个分组：
   * 拖到标题行上就是进这个组（照 TradingView），拖出分组要贴着标题行的上沿。
   */
  const overOf = (event: DragEvent<HTMLElement>, target: DropTarget): DropOver => {
    const box = event.currentTarget.getBoundingClientRect()
    const edge = 'section' in target ? box.height / 4 : box.height / 2
    return { ...target, after: event.clientY > box.top + edge }
  }
  const onDragOver = (event: DragEvent<HTMLElement>, target: DropTarget) => {
    if (dragging === null || !event.dataTransfer.types.includes(DRAG_TYPE)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const next = overOf(event, target)
    if (
      over === null ||
      over.after !== next.after ||
      ('ref' in over ? over.ref : over.section) !== ('ref' in next ? next.ref : next.section)
    )
      setOver(next)
  }
  const onDrop = (event: DragEvent<HTMLElement>, target: DropTarget) => {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
    event.preventDefault()
    const refs = dragging ?? (JSON.parse(event.dataTransfer.getData(DRAG_TYPE)) as string[])
    endDrag()
    const place = dropPlace(list, groups, overOf(event, target))
    if (place) act({ type: 'place', list: list.id, symbols: refs, ...place })
  }
  /** 横线画在哪一行：落点在某行下半时画在它的下边。 */
  const dropMark = (target: DropTarget): 'before' | 'after' | null => {
    if (over === null) return null
    // 按列排序时落在行上只是进那一组（dropPlace），横线画在那一组的标题行下边，不画在行与行之间。
    if (list.sort && 'ref' in over) {
      if ('ref' in target) return null
      const group = groups.find((item) => item.rows.some((row) => row.ref === over.ref))
      return group?.section?.id === target.section ? 'after' : null
    }
    const same =
      'ref' in target ? 'ref' in over && over.ref === target.ref : 'section' in over && over.section === target.section
    return same ? (over.after ? 'after' : 'before') : null
  }
  return { dragging, onDragStart, endDrag, onDragOver, onDrop, dropMark }
}

export type WatchlistDrag = ReturnType<typeof useWatchlistDrag>
