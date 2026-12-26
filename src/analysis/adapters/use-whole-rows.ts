// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useLayoutEffect, useRef, useState } from 'react'

/**
 * 能滚的一片里，最下面那行露不全就整行不画：高度多出来的那一截裁掉，滚到哪里都不会切着半行。
 * 只改 clip-path，不动布局，量一次就稳。row 是「一行」的选择器，item 是要数的那些；返回下面还有几个没露出来。
 */
export function useWholeRows<T extends HTMLElement>(row: string, item: string, key: unknown) {
  const node = useRef<T | null>(null)
  const [below, setBelow] = useState(0)
  const measure = useCallback(() => {
    const box = node.current
    if (!box) return
    const { top, bottom } = box.getBoundingClientRect()
    const shown = [...box.querySelectorAll(row)].map((el) => el.getBoundingClientRect()).filter((rect) => rect.height)
    // 露了一部分的行里最靠上的那一行；比整片还高的行不管。
    const cut = shown.filter((rect) => rect.top > top && rect.top < bottom && rect.bottom > bottom + 0.5)
    const edge = cut.length > 0 ? Math.min(...cut.map((rect) => rect.top)) : bottom
    box.style.clipPath = edge < bottom ? `inset(0 0 ${Math.ceil(bottom - edge)}px 0)` : ''
    setBelow([...box.querySelectorAll(item)].filter((el) => el.getBoundingClientRect().bottom > edge + 0.5).length)
  }, [row, item])
  useLayoutEffect(measure, [measure, key])
  const ref = useCallback(
    (next: T | null) => {
      node.current = next
      if (!next) return
      const observer = new ResizeObserver(measure)
      observer.observe(next)
      for (const child of next.children) observer.observe(child)
      next.addEventListener('scroll', measure, { passive: true })
      return () => {
        observer.disconnect()
        next.removeEventListener('scroll', measure)
        node.current = null
      }
    },
    [measure],
  )
  return [ref, below] as const
}
