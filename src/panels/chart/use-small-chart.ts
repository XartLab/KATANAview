// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react'

// 图表那一格小到什么程度算「小」（#2554）：小了且「边栏」是自动时，不画左侧绘图栏与底部区间条，只留图。
// 两个数是估的，待实测：绘图栏 17 个按钮每个约 34px，全显示要约 580px 高，320 以下连一半都放不下；
// 480 以下图例一行放不下开高低收。
export const SMALL_CHART_HEIGHT = 320
export const SMALL_CHART_WIDTH = 480

export const isSmallChart = (width: number, height: number) =>
  // 还没量到尺寸（0）时不算小，免得首帧先收起再弹出来。
  width > 0 && height > 0 && (height < SMALL_CHART_HEIGHT || width < SMALL_CHART_WIDTH)

/** 挂在图表根上：格子小了就给它写 `data-small`，样式据此收起边栏。直接写属性，不触发 React 重渲染（拖分隔线时每帧都在变）。 */
export function useSmallChart() {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      element.toggleAttribute('data-small', isSmallChart(width, height))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return ref
}
