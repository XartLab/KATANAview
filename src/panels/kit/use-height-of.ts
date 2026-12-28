// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useState } from 'react'

/**
 * 一个元素的高（CSS 像素，取整），随它变；没有元素是 null。做法同 use-width-of.ts：布局效果里先量一次，第一帧画之前就有，
 * 表的行高这类只能在脚本里定的东西（DataGrid 的 density）不会先画一帧大的再缩。
 */
export function useHeightOf(element: HTMLElement | null): number | null {
  const [height, setHeight] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!element) return
    const read = () => setHeight(element.offsetHeight)
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return element ? height : null
}
