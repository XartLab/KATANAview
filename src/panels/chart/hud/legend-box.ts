// SPDX-License-Identifier: AGPL-3.0-only
import type { LegendBox } from '@katanaview/chart'
import { useEffect } from 'react'
import type { ChartFeatureEnv } from '../feature-env'

// 图例是盖在图上的 DOM，引擎看不到；量好它占的矩形告诉引擎，图上的标注（极值）才不压在它上面（#218）。

const same = (a: LegendBox | null, b: LegendBox) =>
  a !== null && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height

/**
 * 量主图例占的矩形（相对图表左上角，CSS 像素）直接告诉引擎：element 是图例的根节点。大小变了（换行、多一行指标、读数变长）重量；
 * shift 是左价格轴的宽（它挪动图例的位置但不改大小），变了也重量。
 * 不经 React 的状态：读数随十字线变，图例宽度跟着变，进状态就是整个图表面板每动一下多渲染一遍（拖慢第一帧与十字线）。
 */
export function useLegendBox({ api, legend: element, legendShift: shift }: ChartFeatureEnv): void {
  useEffect(() => {
    if (!api || !element) return
    let last: LegendBox | null = null
    const measure = () => {
      const next = {
        left: element.offsetLeft,
        top: element.offsetTop,
        width: element.offsetWidth,
        height: element.offsetHeight,
      }
      if (same(last, next)) return
      last = next
      api.applyOptions({ legendBox: next })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [api, element, shift])
}
