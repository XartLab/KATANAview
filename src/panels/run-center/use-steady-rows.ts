// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent } from 'react'
import { hoverProps } from '../../ui/hover-props'

/** 离开后多久才重排（毫秒）：实测补滚动前后指针离开又回来隔约 60 毫秒，留几倍的余地。 */
const RELEASE_MS = 250

/** 列表里接键盘的那一层（KatanaUI 的 DataGrid；能展开细节的是 treegrid）。 */
const GRID_FOCUS = '[role="treegrid"]'

/** 列表外面能滚的那一层。 */
function scrollerOf(element: Element): Element | null {
  for (let node = element.parentElement; node; node = node.parentElement)
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node
  return null
}

/**
 * 人正指着列表、或键盘停在里面时，行不在手下挪动：先后保持指上去那一刻的样子（held 给 keepOrder 用，null 是没人指着），
 * 列表上方多出、少掉几行时把滚动补回来。移开就照最新的重排。box 是列表连同它的标题：标题里有「排到前面」，指针过去不算移开。
 */
export function useSteadyRows(box: HTMLElement | null, latest: { order: string[]; urgent: ReadonlySet<string> }) {
  const [held, setHeld] = useState<typeof latest | null>(null)
  const leaving = useRef<number>(undefined)
  const hold = () => {
    clearTimeout(leaving.current)
    setHeld((old) => old ?? latest)
  }
  // 上方变高的那一瞬，指针会短暂落到列表外（滚动还没补回来）：等一下再放，回来了就不放。
  const release = () => {
    clearTimeout(leaving.current)
    leaving.current = window.setTimeout(() => setHeld(null), RELEASE_MS)
  }
  useEffect(() => () => clearTimeout(leaving.current), [])
  const holding = held !== null
  useLayoutEffect(() => {
    if (!box || !holding) return
    const scroller = scrollerOf(box)
    if (!(scroller instanceof HTMLElement)) return
    // 浏览器自己也会补滚动，但滚在最上面时不补、有时只补一部分：这段时间只由这里补，免得补两次。
    scroller.style.overflowAnchor = 'none'
    // 列表顶在内容里的位置：滚动不改它，只有上方的东西变高变矮才改。
    const offset = () => box.getBoundingClientRect().top + scroller.scrollTop
    let before = offset()
    // 尺寸变化的通知在画出来之前到，补完再画，看不见跳。
    const observer = new ResizeObserver(() => {
      const now = offset()
      if (now !== before) scroller.scrollTop += now - before
      before = offset()
    })
    for (let node = box.parentElement; node && node !== scroller; node = node.parentElement) observer.observe(node)
    return () => {
      observer.disconnect()
      scroller.style.overflowAnchor = ''
    }
  }, [box, holding])
  const handlers = {
    // hold、release 读 ref，渲染时不能交出去：指针真到了才接上 hoverProps。
    onPointerOver: (event: PointerEvent<HTMLElement>) =>
      hoverProps(hold, () => {
        if (!box?.querySelector(':focus-visible')) release()
      }).onPointerOver(event),
    onFocus: (event: FocusEvent) => {
      if (event.target.matches(':focus-visible')) hold()
    },
    onBlur: (event: FocusEvent) => {
      if (!box?.contains(event.relatedTarget) && !box?.matches(':hover')) release()
    },
  }
  /** 人点了「排到前面」：照这一刻的重排，手还在上面就接着冻住新的先后。 */
  const refresh = () => {
    // 按钮这就没了，键盘停在上面的把焦点交给列表，不然焦点掉到页面开头、也等不到它离开。
    if (box?.querySelector(':focus-visible')) box.querySelector<HTMLElement>(GRID_FOCUS)?.focus()
    setHeld(latest)
  }
  return { held, handlers, refresh }
}
