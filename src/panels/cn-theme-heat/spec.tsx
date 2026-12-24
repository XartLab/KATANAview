// SPDX-License-Identifier: AGPL-3.0-only
import type { THEME_TREND_SORTS } from '@katanaview/market/cn-theme-trend'
import { msg, t } from '@lingui/core/macro'
import { groupTool } from '../kit/toolbar/common-tools'
import type { FieldSpec, PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const CnThemeHeatBody = lazyBody(() => import('./CnThemeHeatBody'), 'CnThemeHeatBody')

// 题材升温退潮（#3145）：目录「A 股」组。题材轮动矩阵 cn.themeMatrix（题材 × 最近 5 个交易日的涨停只数）画成 KatanaUI 的 ThemeHeatMatrix，
// 每个题材判升温 / 持平 / 退潮 / 新晋（口径在市场包 cn-theme-trend.ts），行首记号、行尾 5 日走势，图上方读数、图下答案，点行聚焦看当日成员与龙头（cn.themes）。
// 排序方式在面板上切，存在面板设置里。

const fields = (): FieldSpec[] => [
  {
    key: 'sort',
    label: t`排序`,
    tab: 'view',
    type: 'enum',
    default: 'today',
    options: [
      ['today', t`当日只数`],
      ['total', t`5 日合计`],
      ['lift', t`升温幅度`],
    ] satisfies (readonly [(typeof THEME_TREND_SORTS)[number], string])[],
  },
]

export const cnThemeHeatSpec: PanelSpec = {
  kind: 'cnThemeHeat',
  settingsTitle: msg`题材升温退潮`,
  tabs: [],
  get fields() {
    return fields()
  },
  tools: [groupTool],
  Body: CnThemeHeatBody,
  status: () => 'ready',
}
