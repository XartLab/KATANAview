// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type RefObject } from 'react'
import type { BoardFocus, BoardRelated } from '../../analysis/adapters/board-focus'
import type { ThemeFocus } from '../../analysis/theme-focus'
import { createThemeCounter, themeLinkOf } from '../../analysis/theme-link'
import { tileText } from './theme-text'

/** 看板给每一格的整屏联动（#3124）：选中的题材，选题材与点股票。 */
export type TileThemes = {
  focus: ThemeFocus
  pick: (name: string) => void
  onStock: (symbol: string) => void
}

const NEVER = () => () => {}

/** 一格怎么跟选中的题材：给 query 的记数、给件的选中态或名单、格子上的那句话。themes 没给（别的看板）时什么都不做。 */
export function useTileTheme(tool: string, themes: TileThemes | undefined, tile: RefObject<HTMLElement | null>) {
  const active = themes !== undefined
  const link = useMemo(() => (active ? themeLinkOf(tool) : null), [active, tool])
  const counter = useMemo(() => (link && link.kind !== 'none' ? createThemeCounter(link) : null), [link])
  const focus = themes?.focus
  useLayoutEffect(() => {
    if (focus) counter?.set(focus)
  }, [counter, focus])
  const count = useSyncExternalStore(counter?.subscribe ?? NEVER, () => counter?.count() ?? null)
  const pick = themes?.pick
  const name = !focus || focus.status === 'none' ? '' : focus.name
  const field = link?.kind === 'themes' ? link.field : null
  const shared = useMemo<BoardFocus | null>(
    () => (field !== null && pick ? { name, field, pick } : null),
    [name, field, pick],
  )
  const byStock = link?.kind === 'stocks' || link?.kind === 'news'
  const related = useMemo<BoardRelated | null>(
    () => (byStock && focus?.status === 'ready' ? { name: focus.name, members: focus.members } : null),
    [byStock, focus],
  )
  // 选中的那一行、第一只有关的票可能在格子里看不见的地方：在格子里面滚到它，不带动整张看板。
  const here = link !== null && link.kind !== 'none' && name !== '' && (count?.kept ?? 0) > 0
  useEffect(() => {
    if (!here) return
    const frame = requestAnimationFrame(() => {
      const row = tile.current?.querySelector<HTMLElement>('[data-focused], [data-related]')
      if (row) scrollInside(row, tile.current!)
    })
    return () => cancelAnimationFrame(frame)
  }, [here, name, tile])
  // 表里有它的票，格子这会儿不一定列着（拖了时间、折起来的日子、只看连板）：看画出来的，不说亮着。
  const [listed, setListed] = useState(true)
  useEffect(() => {
    const root = tile.current
    if (!here || !byStock || !root) return
    const look = () => setListed(root.querySelector('[data-related]') !== null)
    const frame = requestAnimationFrame(look)
    const observer = new MutationObserver(look)
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-related'] })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [here, byStock, name, tile])
  return {
    linked: link,
    watchRows: counter?.open,
    shared,
    related,
    note: link && focus ? tileText(link, focus, count, listed) : null,
  }
}

/** 只动 root 里面的滚动区，让 el 看得见。 */
function scrollInside(el: HTMLElement, root: HTMLElement): void {
  for (let box = el.parentElement; box && root.contains(box) && box !== root; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight || getComputedStyle(box).overflowY === 'visible') continue
    const outer = box.getBoundingClientRect()
    const inner = el.getBoundingClientRect()
    if (inner.top >= outer.top && inner.bottom <= outer.bottom) continue
    // 表头粘在顶上的居中，免得被表头盖住；别的放到最上面，上沿不留半行切断的字。
    const middle = box.querySelector('thead') ? (outer.height - inner.height) / 2 : 0
    box.scrollTop += inner.top - outer.top - middle
  }
}
