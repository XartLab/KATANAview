// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useState, type RefObject } from 'react'

/**
 * 元素的内容宽（像素，取整）：挂上就量一次，之后跟着 ResizeObserver 变。还没量到是 fallback。
 * 小图按实际像素画（不靠 viewBox 拉伸），线宽、字与柱子才不跟着容器变形。
 */
export function useBoxWidth(ref: RefObject<HTMLElement | null>, fallback: number): number {
  const [width, setWidth] = useState(fallback)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const read = () => {
      const next = Math.round(element.clientWidth)
      if (next > 0) setWidth(next)
    }
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}
