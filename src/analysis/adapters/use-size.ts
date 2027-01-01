// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useLayoutEffect, useState } from 'react'

/** 量一个元素的宽高（px），给按像素画的图用；差不到半个像素不算变。元素晚一点才出来（数据到了才画）也量得到。 */
export function useSize<T extends Element>() {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const ref = useCallback((node: T | null) => {
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      setSize((old) =>
        Math.abs(old.width - width) < 0.5 && Math.abs(old.height - height) < 0.5 ? old : { width, height },
      )
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

const contentWidth = (element: HTMLElement): number => {
  const { paddingLeft, paddingRight } = getComputedStyle(element)
  return element.clientWidth - (Number.parseFloat(paddingLeft) || 0) - (Number.parseFloat(paddingRight) || 0)
}

/**
 * 一个元素的内容宽（px，取整），随它变；没有元素、量不了时是 null。挂上后第一帧画之前先量一次：按宽窄换排法的件
 * 不会先按宽的画一帧再跳成窄的。
 */
export function useContentWidth(element: HTMLElement | null): number | null {
  const [width, setWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') return
    const read = () => setWidth(Math.round(contentWidth(element)))
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return element ? width : null
}
