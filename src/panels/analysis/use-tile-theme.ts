// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore, type RefObject } from 'react'
import type { BoardFocus } from '../../analysis/adapters/board-focus'
import type { ThemeFocus } from '../../analysis/theme-focus'
import { createThemeFilter, themeLinkOf } from '../../analysis/theme-link'
import { tileText } from './theme-text'

/** 看板给每一格的整屏联动（#3124）：选中的题材，选题材与点股票。 */
export type TileThemes = {
  focus: ThemeFocus
  pick: (name: string) => void
  onStock: (symbol: string) => void
}

const NEVER = () => () => {}

/** 一格怎么跟选中的题材：给 query 的筛行、给件的选中态、格子上的那句话。themes 没给（别的看板）时什么都不做。 */
export function useTileTheme(tool: string, themes: TileThemes | undefined, tile: RefObject<HTMLElement | null>) {
  const active = themes !== undefined
  const link = useMemo(() => (active ? themeLinkOf(tool) : null), [active, tool])
  const filter = useMemo(() => (link && link.kind !== 'none' ? createThemeFilter(link) : null), [link])
  const focus = themes?.focus
  useLayoutEffect(() => {
    if (focus) filter?.set(focus)
  }, [filter, focus])
  const count = useSyncExternalStore(filter?.subscribe ?? NEVER, () => filter?.count() ?? null)
  const pick = themes?.pick
  const name = !focus || focus.status === 'none' ? '' : focus.name
  const field = link?.kind === 'themes' ? link.field : null
  const shared = useMemo<BoardFocus | null>(
    () => (field !== null && pick ? { name, field, pick } : null),
    [name, field, pick],
  )
  // 选中的那一行（那张卡）可能在格子里看不见的地方：在格子里面滚到它，不带动整张看板。
  const here = field !== null && name !== '' && (count?.kept ?? 0) > 0
  useEffect(() => {
    if (!here) return
    const frame = requestAnimationFrame(() => {
      const row = tile.current?.querySelector<HTMLElement>('[data-focused]')
      if (row) scrollInside(row, tile.current!)
    })
    return () => cancelAnimationFrame(frame)
  }, [here, name, tile])
  return {
    linked: link,
    filterRows: filter?.open,
    shared,
    note: link && focus ? tileText(link, focus, count) : null,
  }
}

/** 只动 root 里面的滚动区，让 el 看得见。 */
function scrollInside(el: HTMLElement, root: HTMLElement): void {
  for (let box = el.parentElement; box && root.contains(box) && box !== root; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight || getComputedStyle(box).overflowY === 'visible') continue
    const outer = box.getBoundingClientRect()
    const inner = el.getBoundingClientRect()
    if (inner.top < outer.top || inner.bottom > outer.bottom)
      box.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2
  }
}
