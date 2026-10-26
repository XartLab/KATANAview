// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyData } from '@katanaview/chart'

/**
 * 磁吸「吸附到指标」的候选（照 TradingView 磁吸菜单的 Snap to indicators，2026-10-26 读自其博客
 * 「Magnet snaps to indicators instantly」：左侧工具栏打开 Magnet 菜单，打开 Snap to indicators）：
 * 主图第 index 根上看得见的指标每条线的值。绘图层只在主图上，所以副图指标不算；隐藏的指标不在 studyData 里。
 * 那篇博客没写只吸叠加指标还是全部，也没写要不要先开磁吸：这里只吸主图上的线、磁吸开着才吸，待核对。
 */
export function indicatorSnapValues(studies: readonly StudyData[], index: number): number[] {
  const out: number[] = []
  for (const study of studies) {
    if (study.pane !== 'main') continue
    for (const plot of study.plots) {
      const value = plot.values[index]
      if (value != null && Number.isFinite(value)) out.push(value)
    }
  }
  return out
}
