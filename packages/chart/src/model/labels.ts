// SPDX-License-Identifier: AGPL-3.0-only
// 图表包自带的界面文字：只有英文默认（高低价、买一卖一、窗格与导航按钮的名字与提示）。
// 包不带翻译表、不依赖国际化库：宿主经 `localization.labels` 按 id 给当前语言的文字，给 undefined 就回到这里的英文。
// 默认英文取 TradingView 的原名（High、Low、Bid、Ask、Prev Close）；按钮提示 TradingView 没有逐字对应的，是我们定的英文（2026-10-30）。

export const DEFAULT_LABELS = {
  'line.high': 'High',
  'line.low': 'Low',
  'line.bid': 'Bid',
  'line.ask': 'Ask',
  'line.prevClose': 'Prev Close',
  'pane.group': 'Pane buttons',
  'pane.moveUp': 'Move pane up',
  'pane.moveDown': 'Move pane down',
  'pane.collapse': 'Collapse pane',
  'pane.expand': 'Expand pane',
  'pane.maximize': 'Maximize pane',
  'pane.restore': 'Restore pane',
  'nav.group': 'Chart navigation',
  'nav.zoomOut': 'Zoom out',
  'nav.zoomIn': 'Zoom in',
  'nav.scrollLeft': 'Scroll left',
  'nav.scrollRight': 'Scroll right',
  'nav.reset': 'Reset chart view',
  'nav.latest': 'Scroll to latest bar',
} as const

/** 图表包里宿主可以换的界面文字的 id（点分名）。 */
export type ChartLabelId = keyof typeof DEFAULT_LABELS

/**
 * 指标文字的 id（`study.<指标 id>.…`）：输入标签 `study.<id>.input.<键>`、下拉选项 `study.<id>.input.<键>.option.<值>`、
 * 线的名字 `study.<id>.plot.<键>`、图例短名 `study.<id>.short`。默认值是指标定义里的英文，宿主给了就用宿主的（见 studies/study-labels.ts）。
 */
export type StudyLabelId = `study.${string}`

/** 宿主给的文字回调：按 id 返回当前语言的文字，返回 undefined 用包内的英文默认。 */
export type ChartLabels = (
  id: ChartLabelId | StudyLabelId,
  values?: Readonly<Record<string, string | number>>,
) => string | undefined

/** 读一条文字：宿主的 labels 回调返回字符串就用它，返回 undefined 或没给回调就用英文默认。 */
export function chartLabel(labels: ChartLabels | null | undefined, id: ChartLabelId): string {
  return labels?.(id) ?? DEFAULT_LABELS[id]
}
