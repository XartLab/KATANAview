// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type DragEvent } from 'react'
import { dropPlace, sectionDropBefore, type DropOver, type RowGroup } from '../kit/watchlist-model'
import { watchlistName } from '../kit/watchlist-name'
import type { Watchlist } from '../kit/watchlists'
import type { WatchlistActions } from './use-watchlist-actions'
import type { WatchlistSelection } from './use-watchlist-selection'

// 自选的拖动（从 WatchlistTable 拆出来，行为不变）：品种拖到别的行或标题行上换位置、进出分组（HTML 拖放，跟工作区标签一样）。
// 落点怎么算在 kit/watchlist-model.ts 的 dropPlace。

/** 拖动中的品种的 MIME：只认自己表里拖出来的，别的东西拖进来不接。 */
export const DRAG_TYPE = 'application/x-katana-watchlist'

/** 拖动中的分组标题的 MIME：跟品种分开，品种的落点逻辑不接它。 */
export const SECTION_DRAG_TYPE = 'application/x-katana-watchlist-section'

/**
 * 拖动时跟着指针的影像：一行一个被拖的品种（最多 5 行，多的写「+N」），代替浏览器自己截的那一行。
 * 照 OpenTrader 的拖影（每个在飞的条目一行，左上角在指针上，2026-11-11 读 watchlist/drag.ts）；它用自己画的浮层跟 dragover，
 * 这里用浏览器的 setDragImage，一次性画好、不用跟随。
 */
export function setDragImage(event: DragEvent<HTMLElement>, labels: readonly string[]) {
  const shown = labels.slice(0, 5)
  const image = document.createElement('div')
  image.className = 'kc-wl-dragimage'
  for (const label of shown) {
    const line = document.createElement('div')
    line.textContent = label
    image.append(line)
  }
  if (labels.length > shown.length) {
    const more = document.createElement('div')
    more.textContent = `+${labels.length - shown.length}`
    image.append(more)
  }
  document.body.append(image)
  event.dataTransfer.setDragImage(image, 0, 0)
  // 浏览器在这一刻已经截了图，下一帧就能去掉。
  setTimeout(() => image.remove(), 0)
}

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
  /** 拖动中的分组标题（id）。 */
  const [draggingSection, setDraggingSection] = useState<string | null>(null)

  /** 拖起的品种：按住的行在选择里就拖整个选择，不然只拖这一行。 */
  const onDragStart = (event: DragEvent<HTMLElement>, ref: string) => {
    const picked = selection.selected.has(ref) ? order.filter((item) => selection.selected.has(item)) : [ref]
    const refs = expand(picked)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(refs))
    const codes = new Map(groups.flatMap((group) => group.rows.map((row) => [row.ref, row.code] as const)))
    setDragImage(
      event,
      refs.map((item) => codes.get(item) ?? item),
    )
    setDragging(refs)
  }
  const onSectionDragStart = (event: DragEvent<HTMLElement>, section: string) => {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(SECTION_DRAG_TYPE, section)
    const name = watchlistName(groups.find((group) => group.section?.id === section)?.section ?? { name: section })
    setDragImage(event, [name])
    setDraggingSection(section)
  }
  const endDrag = () => {
    setDragging(null)
    setDraggingSection(null)
    setOver(null)
  }
  /**
   * 指针在行的上半还是下半；标题行只有最上面四分之一算「上半」（落到上一个分组末尾），其余都算进这个分组：
   * 拖到标题行上就是进这个组（照 TradingView），拖出分组要贴着标题行的上沿。
   */
  const overOf = (event: DragEvent<HTMLElement>, target: DropTarget): DropOver => {
    const box = event.currentTarget.getBoundingClientRect()
    const edge = 'section' in target && draggingSection === null ? box.height / 4 : box.height / 2
    return { ...target, after: event.clientY > box.top + edge }
  }
  const onDragOver = (event: DragEvent<HTMLElement>, target: DropTarget) => {
    const carrying = dragging !== null ? DRAG_TYPE : draggingSection !== null ? SECTION_DRAG_TYPE : null
    if (carrying === null || !event.dataTransfer.types.includes(carrying)) return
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
    if (draggingSection !== null && event.dataTransfer.types.includes(SECTION_DRAG_TYPE)) {
      event.preventDefault()
      const moving = draggingSection
      endDrag()
      const place = sectionDropBefore(list.items, moving, overOf(event, target))
      if (place) act({ type: 'moveSection', list: list.id, section: moving, ...place })
      return
    }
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
    // 拖分组标题时横线按平铺的条目画在落点那一行的上边或下边，跟排序无关。
    if (draggingSection !== null) {
      const same =
        'ref' in target
          ? 'ref' in over && over.ref === target.ref
          : 'section' in over && over.section === target.section
      return same ? (over.after ? 'after' : 'before') : null
    }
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
  return { dragging, draggingSection, onDragStart, onSectionDragStart, endDrag, onDragOver, onDrop, dropMark }
}

export type WatchlistDrag = ReturnType<typeof useWatchlistDrag>
