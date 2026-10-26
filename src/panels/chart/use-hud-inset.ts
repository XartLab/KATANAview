// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from 'react'

/** 卡与图例之间留的空（跟图例离绘图区边的间距一样，8px）。 */
const GAP = 8

/**
 * 右上角的 HUD 卡让主图例让开（#589）：量右上角那一叠卡的宽，写进绘图区根节点（卡这一层的父节点）的 --hud-inset，
 * 主图例从可用宽度里扣掉它（panel.css），写不下的值照常在行尾截掉，不压到卡上。没有卡时清掉。
 * 跟 legend-box.ts 一样不经 React 的状态：卡的宽随十字线那根的读数变，进状态就是整个图表面板每动一下多渲染一遍。
 */
export function useHudInset(stack: HTMLElement | null): void {
  useEffect(() => {
    const root = stack?.parentElement?.parentElement
    if (!stack || !root) return
    const measure = () => root.style.setProperty('--hud-inset', `${stack.offsetWidth + GAP}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stack)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--hud-inset')
    }
  }, [stack])
}
