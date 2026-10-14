import type { LegendBox } from '@katanaview/chart'
import { useEffect, useState } from 'react'

// 图例是盖在图上的 DOM，引擎看不到；量好它占的矩形告诉引擎，图上的标注（极值）才不压在它上面（#218）。

const same = (a: LegendBox | null, b: LegendBox) =>
  a !== null && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height

/**
 * 主图例占的矩形（相对图表左上角，CSS 像素）：element 是图例的根节点。大小变了（换行、多一行指标）重量；
 * shift 是左价格轴的宽（它挪动图例的位置但不改大小），变了也重量。没挂上是 null。
 */
export function useLegendBox(element: HTMLElement | null, shift: number): LegendBox | null {
  const [box, setBox] = useState<LegendBox | null>(null)
  useEffect(() => {
    if (!element) return
    const measure = () => {
      const next = {
        left: element.offsetLeft,
        top: element.offsetTop,
        width: element.offsetWidth,
        height: element.offsetHeight,
      }
      setBox((current) => (same(current, next) ? current : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, shift])
  return box
}
