// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/DrawingStylePopovers.tsx、ColorPanel.tsx、LineEndSelect.tsx，取自 28b5ede（2026-10-22）。
// 改写。这几处的选项表：线宽、高亮笔线宽、字号、线型的虚线写法、线端的图形，值照抄。线型的文字在各自的组件里翻成中文。

/** 编辑条线宽菜单的档位。 */
export const LINE_WIDTHS = [1, 2, 3, 4] as const
/** 高亮笔在编辑条上的线宽档位（这一组没有预览线）。 */
export const HIGHLIGHTER_WIDTHS = [8, 12, 20, 32, 48, 64, 80, 96] as const
/** 编辑条「字号」菜单的档位。 */
export const FONT_SIZES = [8, 10, 11, 12, 14, 16, 18, 20, 22, 24, 28, 32, 40] as const

/** 线型菜单预览线的虚线写法。 */
export const LINE_STYLE_DASH: Record<'solid' | 'dashed' | 'dotted', string | undefined> = {
  solid: undefined,
  dashed: '6 4',
  dotted: '2 3',
}

/** 线端（0 普通，1 箭头）的图形路径，28×28 的画布；右端用同一份镜像。 */
export const LINE_END_PATHS: Record<0 | 1, string> = {
  0: 'M8.5 13.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm0 0H24',
  1: 'M4.5 13.5H24m-19.5 0L8 17m-3.5-3.5L8 10',
}
