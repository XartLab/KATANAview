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
    const write = () => root.style.setProperty('--hud-inset', `${stack.offsetWidth + GAP}px`)
    write()
    // 写在下一帧：这里一改，主图例就变宽变窄，而图例自己也被 ResizeObserver 量着（legend-box.ts），它比卡浅，
    // 同一轮里改了它的大小浏览器会报「ResizeObserver loop completed with undelivered notifications」。
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(write)
    })
    observer.observe(stack)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      root.style.removeProperty('--hud-inset')
    }
  }, [stack])
}

/** 右上角的卡离上面那块牌子的空（跟卡离绘图区顶边一样，4px）。 */
const BELOW = 4

/**
 * 右上角的 HUD 卡让开同一个角上的牌子（#589）：状态牌（加载、补历史、断线、回放）、拿起绘图工具时的提示。
 * 量牌子的底边（相对绘图区根节点，即牌子的父节点），加 4px 写进根节点的 --hud-clear-<name>，右上角那叠卡的顶边不高于它（panel.css），
 * 卡排到牌子下面。牌子没了清掉。跟 useHudInset 一样不经 React 的状态。
 */
export function useHudClearance(element: HTMLElement | null, name: 'badges' | 'armed'): void {
  useEffect(() => {
    const root = element?.parentElement
    if (!element || !root) return
    const property = `--hud-clear-${name}`
    const measure = () => root.style.setProperty(property, `${element.offsetTop + element.offsetHeight + BELOW}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => {
      observer.disconnect()
      root.style.removeProperty(property)
    }
  }, [element, name])
}
