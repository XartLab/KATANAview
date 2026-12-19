// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useState } from 'react'

/**
 * 一个元素的宽（CSS 像素，取整），随它变；没有元素是 null。在布局效果里先量一次：挂上后第一帧画之前就拿到宽度，
 * 按宽度切换的东西（状态牌的新闻说明）不会先画一帧全文再缩。整数宽没变时 React 不重渲染（同值的 setState）。
 */
export function useWidthOf(element: Element | null): number | null {
  const [width, setWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!element) return
    const read = () => setWidth(Math.round(element.getBoundingClientRect().width))
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return element ? width : null
}
