// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState, type MouseEvent } from 'react'
import type { PanelContext } from '../kit/types'
import { EMPTY_SELECTION, clickSelection, type Selection } from '../kit/watchlist-model'

// 自选的选择与键盘所在行（从 WatchlistTable 拆出来，行为不变）。
// 换列表时选择清掉：父组件按列表给这张表换 key，状态从头来。

export type WatchlistSelection = {
  selection: Selection
  setSelection: (next: Selection | ((current: Selection) => Selection)) => void
  /** 图上现在开着的品种。 */
  opened: string | null
  /** 键盘所在的行（不在看得见的行里就是 null）。 */
  cursor: string | null
  open: (ref: string) => void
  /** 右键菜单与 Delete 作用的行：有选择是选择，没有是键盘所在的那一行。 */
  targets: () => string[]
  onRowClick: (event: MouseEvent, ref: string) => void
}

export function useWatchlistSelection({
  ctx,
  order,
  rowId,
  followMoves,
}: {
  ctx: PanelContext
  /** 看得见的行（折叠的组不算）的顺序，键盘、多选按它走。 */
  order: readonly string[]
  rowId: (ref: string) => string
  /** 手动顺序里键盘那一行被挪了位置（Alt+↑↓）也跟过去；按列排序时行情会把行换来换去，不跟。 */
  followMoves: boolean
}): WatchlistSelection {
  const opened = ctx.instance.symbol
  const [selection, setSelection] = useState<Selection>(() => ({
    ...EMPTY_SELECTION,
    cursor: opened !== null && order.includes(opened) ? opened : null,
  }))
  const cursor = selection.cursor !== null && order.includes(selection.cursor) ? selection.cursor : null

  // 面板外换了品种，键盘也挪到那一行：跟上一次的品种比，在渲染时调整。
  const [followed, setFollowed] = useState(opened)
  if (opened !== followed) {
    setFollowed(opened)
    if (opened !== null && order.includes(opened))
      setSelection((current) => (current.cursor === opened ? current : { ...current, cursor: opened, anchor: opened }))
  }
  const scrollTo = useEffectEvent((ref: string) =>
    document.getElementById(rowId(ref))?.scrollIntoView({ block: 'nearest' }),
  )
  // 只在键盘所在的行变了时滚过去：行情每秒重画，不能每次都把用户滚开的表拉回来。
  const cursorAt = followMoves && cursor !== null ? order.indexOf(cursor) : -1
  useEffect(() => {
    if (cursor !== null) scrollTo(cursor)
  }, [cursor, cursorAt])

  const open = (ref: string) => {
    if (ref !== opened) ctx.dispatch({ type: 'openSymbol', symbol: ref })
  }
  const targets = (): string[] => {
    const picked = order.filter((ref) => selection.selected.has(ref))
    return picked.length ? picked : cursor !== null ? [cursor] : []
  }
  const onRowClick = (event: MouseEvent, ref: string) => {
    const range = event.shiftKey
    const toggle = event.ctrlKey || event.metaKey
    setSelection(clickSelection(order, selection, ref, { range, toggle }))
    if (!range && !toggle) open(ref)
  }
  return { selection, setSelection, opened, cursor, open, targets, onRowClick }
}
