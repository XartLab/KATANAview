// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useState } from 'react'

/** 量一个元素的宽高（px），给按像素画的图用；差不到半个像素不算变。元素晚一点才出来（数据到了才画）也量得到。 */
export function useSize<T extends HTMLElement>() {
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
