// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef } from 'react'
import { noteToolbarCompact } from '../kit/toolbar/toolbar-compact'

// 图表那一格小到什么程度算「小」（#2554）：小了且「边栏」是自动时，不画左侧绘图栏与底部区间条，只留图；
// 再小一档，标题栏的工具也全收进「»」（2026-12-02 用户定：格子太小时只要看到行情就够）。
// 两个数是估的，待实测：绘图栏 17 个按钮每个约 34px，全显示要约 580px 高，320 以下连一半都放不下；
// 480 以下图例一行放不下开高低收。
export const SMALL_CHART_HEIGHT = 320
export const SMALL_CHART_WIDTH = 480

// 标题栏的工具什么时候全收：比收边栏更严。工具条占的是宽，480 以下品种之外只摆得下三四个；高到 200 以下图只剩十来格价位，
// 这时格子就是拿来盯行情的。默认布局里的图（约 670×275）不算，工具照常显示。两个数同样是估的，待实测。
const COMPACT_TOOLBAR_HEIGHT = 200

export const isCompactToolbar = (width: number, height: number) =>
  width > 0 && height > 0 && (height < COMPACT_TOOLBAR_HEIGHT || width < SMALL_CHART_WIDTH)

export const isSmallChart = (width: number, height: number) =>
  // 还没量到尺寸（0）时不算小，免得首帧先收起再弹出来。
  width > 0 && height > 0 && (height < SMALL_CHART_HEIGHT || width < SMALL_CHART_WIDTH)

/**
 * 收工具的判定用的高度：格子分两行时（#2357），第二行的工具条占掉图的一截，要加回去。不加的话，卡在 200 上下的格子
 * 收了工具 → 回到一行 → 图变高 → 展开工具 → 又分两行，来回跳（#2365 审查）。收边栏仍按图实际的高度。
 */
export const heightWithoutToolRow = (element: Element, height: number) => {
  const row = element.closest('.kc-pane')?.querySelector<HTMLElement>('.kc-pane-toolrow')
  return row ? height + row.offsetHeight : height
}

/**
 * 挂在图表根上：格子小了就给它写 `data-small`，样式据此收起边栏。直接写属性，不触发 React 重渲染（拖分隔线时每帧都在变）。
 * auto（「边栏」设置是自动）时，格子再小一档（isCompactToolbar）还让标题栏把工具全收进「»」；「都显示」「都收起」只管边栏，不动工具条。
 */
export function useSmallChart(panelId: string, auto: boolean) {
  const ref = useRef<HTMLDivElement | null>(null)
  // 首帧上屏前就量一次：等 ResizeObserver 回话时绘图栏已经画出来又收掉，绘图区跟着左移一截。
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const apply = (width: number, height: number) => {
      const small = isSmallChart(width, height)
      element.toggleAttribute('data-small', small)
      noteToolbarCompact(panelId, auto && isCompactToolbar(width, heightWithoutToolRow(element, height)))
    }
    apply(element.clientWidth, element.clientHeight)
    const observer = new ResizeObserver(([entry]) => apply(entry.contentRect.width, entry.contentRect.height))
    observer.observe(element)
    return () => {
      observer.disconnect()
      noteToolbarCompact(panelId, false)
    }
  }, [panelId, auto])
  return ref
}
