// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState, type RefObject } from 'react'

// 横向滚动的一条（监控通知格的类型筛选，#2849 设计评审）哪一侧还有被截掉的内容：给那一侧加渐隐，看得出还能往那边滚。
// 滚动、容器或内容变宽窄时重算；没有溢出两侧都是 false。

/** 判断「到头」留的余量（px）：缩放下 scrollLeft 是小数，差不到一像素也算到头。 */
const SLACK = 1

export type OverflowEdges = { start: boolean; end: boolean }

export function useOverflowEdges(ref: RefObject<HTMLElement | null>): OverflowEdges {
  const [edges, setEdges] = useState<OverflowEdges>({ start: false, end: false })
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => {
      const start = node.scrollLeft > SLACK
      const end = node.scrollLeft + node.clientWidth < node.scrollWidth - SLACK
      setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }))
    }
    measure()
    node.addEventListener('scroll', measure, { passive: true })
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    for (const child of node.children) observer.observe(child)
    return () => {
      node.removeEventListener('scroll', measure)
      observer.disconnect()
    }
  })
  return edges
}
