// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'

// 换品种的两层搜索（悬停的快速下拉、完整搜索窗）的收尾：关掉以后别被补发的指针事件重开，换完品种焦点回到图上。

/**
 * 悬停浮层被用户关掉（选中、Esc、点开完整搜索）以后，鼠标其实没动：浏览器在盖着它的层（浮层、对话框）拆掉、元素重排后
 * 会给停着的鼠标补发一次「指针进入」，悬停浮层于是又开一遍，选中了也关不掉、Esc 也关不掉。
 * 关过以后，要等到鼠标真的移动过（补发的事件位移是 0）才放行下一次悬停。
 */
export function createHoverGuard() {
  let quiet = false
  return {
    /** 用户把浮层关了（不是鼠标离开）。 */
    dismiss: () => {
      quiet = true
    },
    /** 看到一次指针移动。 */
    moved: (event: { movementX: number; movementY: number }) => {
      if (event.movementX !== 0 || event.movementY !== 0) quiet = false
    },
    allows: () => !quiet,
  }
}

export function useHoverGuard() {
  const [guard] = useState(createHoverGuard)
  useEffect(() => {
    const move = (event: PointerEvent) => guard.moved(event)
    document.addEventListener('pointermove', move, true)
    return () => document.removeEventListener('pointermove', move, true)
  }, [guard])
  return guard
}

/** 图表绘图区上标面板 id 的属性：换完品种后要把焦点还到这块区域，找它用。 */
export const plotAttr = 'data-chart-plot'

/**
 * 把焦点放回这个面板的图上（绘图区可聚焦）：接着敲代码、方向键都管用。不是图表、图已经关了就是没找到，返回 false。
 */
export function focusChartPlot(panelId: string, root: Pick<ParentNode, 'querySelector'> = document): boolean {
  const plot = root.querySelector<HTMLElement>(`[${plotAttr}=${JSON.stringify(panelId)}]`)
  plot?.focus({ preventScroll: true })
  return plot !== null
}
