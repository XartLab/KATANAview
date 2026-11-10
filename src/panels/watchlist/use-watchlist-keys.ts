// SPDX-License-Identifier: AGPL-3.0-only
import type { BaseUIEvent } from '@base-ui/react/types'
import { useRef, type KeyboardEvent, type MouseEvent } from 'react'
import { matchHotkey } from '../../hotkeys/match'
import type { PanelContext } from '../kit/types'
import { moveCursor, nextWrapping } from '../kit/watchlist-model'
import { FLAG_COLORS, type Watchlist } from '../kit/watchlists'
import type { WatchlistActions } from './use-watchlist-actions'
import type { WatchlistSelection } from './use-watchlist-selection'
import { flaggedAs } from './watchlist-menu-entries'

// 自选的键盘与右键入口（从 WatchlistTable 拆出来，行为不变）。键位照 OpenMarket 的键位表：
// ↑↓ 移一行并在图上打开、Home / End 到头到尾、Enter 打开、Delete / Backspace 移除、Esc 清掉选择、Alt+↑↓ 挪行、菜单键 / Shift+F10 开行菜单。

export type MenuOn = 'rows' | 'panel' | { section: string }

export function useWatchlistKeys({
  ctx,
  lists,
  order,
  rowId,
  picking,
  actions,
  setMenuOn,
}: {
  ctx: PanelContext
  lists: readonly Watchlist[]
  order: readonly string[]
  rowId: (ref: string) => string
  picking: WatchlistSelection
  actions: WatchlistActions
  setMenuOn: (on: MenuOn) => void
}) {
  const { selection, setSelection, cursor, open, targets } = picking
  const { nudge, remove, flag } = actions
  /** 键盘打开菜单时自己发的那个 contextmenu：落在表本身上，但菜单对行生效（鼠标点在空白处是面板的菜单）。 */
  const keyboardMenu = useRef(false)
  /** 上次按菜单键、Shift+F10 的时刻。 */
  const menuKeyAt = useRef(-Infinity)

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // 列头的按钮上按 Enter 是排序，不是打开。
    if (event.target !== event.currentTarget) return
    const action = matchHotkey(event, ['watchlist'])
    if (action === 'watchlist.moveUp' || action === 'watchlist.moveDown') {
      event.preventDefault()
      nudge(action === 'watchlist.moveUp' ? 'up' : 'down')
      return
    }
    if (action === 'watchlist.flag') {
      // 照 TradingView 的 Alt+Enter（Flag/Unflag）：有旗就摘，没旗就插红旗（色点里的第一种）。
      event.preventDefault()
      const refs = targets()
      if (refs.length) flag(refs, flaggedAs(lists, refs) === null ? FLAG_COLORS[0] : null)
      return
    }
    if (action === 'watchlist.nextSymbol') {
      event.preventDefault()
      const next = nextWrapping(order, cursor)
      if (next === null) return
      setSelection({ selected: new Set([next]), anchor: next, cursor: next })
      open(next)
      return
    }
    if (action === 'watchlist.openLists') {
      event.preventDefault()
      ctx.openPanelDialog('lists')
      return
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const step = ({ ArrowUp: 'up', ArrowDown: 'down', Home: 'first', End: 'last' } as const)[
      event.key as 'ArrowUp' | 'ArrowDown' | 'Home' | 'End'
    ]
    if (step) {
      event.preventDefault()
      const next = moveCursor(order, cursor, step)
      if (next === null) return
      setSelection({ selected: new Set([next]), anchor: next, cursor: next })
      // 照 OpenMarket：上下键移过去就在图上打开，Home / End 只跳过去。
      if (step === 'up' || step === 'down') open(next)
      return
    }
    if (event.key === 'Enter' && cursor !== null) {
      event.preventDefault()
      open(cursor)
      return
    }
    // 菜单键、Shift+F10（照 OpenMarket 的键位表）：在键盘所在的那一行下面打开行菜单。
    // 自己发一个 contextmenu，跟右键走同一条路；浏览器不是每个平台都替键盘发这个事件。
    if (action === 'watchlist.contextMenu') {
      event.preventDefault()
      const target = (cursor !== null ? document.getElementById(rowId(cursor)) : null) ?? event.currentTarget
      const box = target.getBoundingClientRect()
      keyboardMenu.current = true
      menuKeyAt.current = performance.now()
      target.dispatchEvent(
        new globalThis.MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: box.left + 24,
          clientY: box.bottom,
        }),
      )
      return
    }
    if (action === 'watchlist.remove') {
      event.preventDefault()
      remove(targets())
      return
    }
    if (event.key === 'Escape' && selection.selected.size > 0) {
      event.stopPropagation()
      setSelection({ ...selection, selected: new Set() })
    }
  }

  // 右键点在行上：这一行不在选择里就只选它，菜单对选择生效；点在空白、列头上是面板的菜单。
  // 键盘（Shift+F10、菜单键）打开时事件落在表本身上，菜单对选择或键盘所在的那一行生效。
  const onMenu = (event: BaseUIEvent<MouseEvent<HTMLElement>>) => {
    // 有的平台按菜单键时浏览器自己还会再发一个 contextmenu（松开时）：菜单已经在键盘那一行下面打开了，这一个不要，
    // 也不弹浏览器自己的菜单。
    if (event.nativeEvent.isTrusted && performance.now() - menuKeyAt.current < 1000) {
      event.preventDefault()
      event.preventBaseUIHandler()
      return
    }
    const fromKeyboard = keyboardMenu.current
    keyboardMenu.current = false
    const section = (event.target as HTMLElement).closest<HTMLElement>('.kc-wl-section')?.dataset.section
    if (section !== undefined) {
      setMenuOn({ section })
      return
    }
    const ref = (event.target as HTMLElement).closest<HTMLElement>('.kc-wl-row')?.dataset.ref
    if (ref !== undefined) {
      setMenuOn('rows')
      if (!selection.selected.has(ref)) setSelection({ selected: new Set([ref]), anchor: ref, cursor: ref })
    } else setMenuOn(fromKeyboard && targets().length ? 'rows' : 'panel')
  }
  return { onKeyDown, onMenu }
}
