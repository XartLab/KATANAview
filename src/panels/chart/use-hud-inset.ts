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

/** 右上角的卡、绘图提示离上面那块牌子的空（跟卡离绘图区顶边一样，4px）。 */
const BELOW = 4

/**
 * 绘图区右上角的两块牌子：状态牌（加载、补历史、断线、回放）与拿起绘图工具时的提示，量好写进绘图区根节点（牌子的父节点）：
 * - --hud-clear-badges / --hud-clear-armed：牌子的底边（相对根节点）加 4px。右上角那叠 HUD 卡的顶边不高于它们（#589），
 *   绘图提示的顶边不高于状态牌的（#1110，提示排在状态牌下面）。
 * - --hud-badges-inset：状态牌左边到绘图区右边的宽（#1110）。主图例从可用宽度里扣掉它，跟扣 HUD 卡的 --hud-inset 取大的那个
 *   （panel.css），写不下的值在行尾截掉，不伸到状态牌下面。图例的 max-width 里已经扣了它离右边的 8px，跟图例与牌子之间的 8px 抵掉。
 * 两块一起量：提示排在状态牌下面，状态牌一变高提示就往下挪，而挪动不改提示自己的大小、它的 ResizeObserver 不会响；
 * 所以每次先写状态牌的、再量提示（量的时候浏览器按新写的变量重排，读到的是挪过以后的底边）。牌子没了清掉。
 * 跟 useHudInset 一样不经 React 的状态，也一样写在下一帧（--hud-badges-inset 一改主图例就变宽变窄，图例也被 ResizeObserver 量着）。
 */
export function useCornerClearance(badges: HTMLElement | null, armed: HTMLElement | null): void {
  useEffect(() => {
    const root = (badges ?? armed)?.parentElement
    if (!root) return
    const write = () => {
      if (badges) {
        root.style.setProperty('--hud-clear-badges', `${badges.offsetTop + badges.offsetHeight + BELOW}px`)
        root.style.setProperty('--hud-badges-inset', `${root.clientWidth - badges.offsetLeft}px`)
      }
      if (armed) root.style.setProperty('--hud-clear-armed', `${armed.offsetTop + armed.offsetHeight + BELOW}px`)
    }
    write()
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(write)
    })
    if (badges) observer.observe(badges)
    if (armed) observer.observe(armed)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      for (const property of ['--hud-clear-badges', '--hud-badges-inset', '--hud-clear-armed'])
        root.style.removeProperty(property)
    }
  }, [badges, armed])
}
