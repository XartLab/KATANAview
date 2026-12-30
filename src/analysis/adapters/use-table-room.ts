// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

// 看板格子里的长表：表高收到格子剩下的高，在表里滚。
// 原来表有多少行就多高、由格子滚：两百行全挂着（六千个节点），切一次页签、来一批数据都要整批重算；表头也跟着滚走。
// 收住以后 DataGrid 的虚拟列表只挂看得见的十来行，表头一直在。
// 表上面有别的东西、剩下的高放不下几行时不收，照旧由格子滚。

/** 剩下的高不到这么多就不收：表头加 6 行，行高 20px（同 board.css 图下面那张表的下限）。 */
const MIN_ROOM_PX = 144
/** 还没量到时先按这么高挂：比看板里常见的格子高一点，量到后只会减行，不会先挂满再拆。 */
const FIRST_ROOM_PX = 400

/** 往外找第一层纵向能滚的元素，找到看板格子的正文为止。 */
export function scrollHostOf(node: HTMLElement): HTMLElement | null {
  for (let at = node.parentElement; at; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY
    if (overflow === 'auto' || overflow === 'scroll') return at
    if (at.classList.contains('kc-board-tile-body')) return null
  }
  return null
}

/** 表能占多高：格子看得见的高，减去表上面、下面别的内容；放不下几行是 null（不收）。 */
export function roomFor(view: number, above: number, below: number): number | null {
  const room = Math.floor(view - above - below)
  return room >= MIN_ROOM_PX ? room : null
}

/** natural 是全部行摆开的高；返回这张表的最大高度。active 是假时原样返回 natural。 */
export function useTableRoom(wrap: RefObject<HTMLElement | null>, natural: number, active: boolean): number {
  const [room, setRoom] = useState<number | null>(FIRST_ROOM_PX)
  /** 表下面别的内容的高：表收住以后格子不再溢出，量不出来，所以记着上一次量到的。 */
  const below = useRef(0)
  const long = active && natural > FIRST_ROOM_PX
  const read = useRef(() => {})
  useLayoutEffect(() => {
    const node = wrap.current
    if (!long || !node) return
    const host = scrollHostOf(node)
    if (!host) return
    const measure = () => {
      const grid = node.querySelector<HTMLElement>('.kc-an-grid')
      if (!grid || host.clientHeight === 0) return
      const top = grid.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop
      const over = host.scrollHeight > host.clientHeight + 1
      if (over) below.current = Math.max(0, host.scrollHeight - top - grid.offsetHeight)
      else below.current = Math.max(below.current, Number.parseFloat(getComputedStyle(host).paddingBottom) || 0)
      setRoom(roomFor(host.clientHeight, top, below.current))
    }
    read.current = measure
    measure()
    const observer = new ResizeObserver(() => {
      below.current = 0
      measure()
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [wrap, long])
  // 收住以后再量一次：第一次按估的高挂，表下面还有没有东西要等它收住才看得出来。
  useEffect(() => {
    if (long) read.current()
  }, [long, room])
  return long && room !== null ? Math.min(natural, room) : natural
}
