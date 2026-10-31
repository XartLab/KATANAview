// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'

// 图表包指标的输入标签、下拉选项、线名与图例短名（#1544，规格 #1537 第 6 条）。图表包的指标定义里只有英文默认，宿主经 `localization.labels` 按 id 给文字：
// `study.<指标>.input.<键>`、`study.<指标>.input.<键>.option.<值>`、`study.<指标>.plot.<键>`、`study.<指标>.short`（chart-labels.ts 转到这里）。
// 中文是源文（从包里搬来），英文在 en.po。这个文件会被浏览器测试在 Node 里直接引入，所以不用宏，写 `i18n._({ id, message })`；
// id 一律字符串字面量（抽取器读不出变量）。线名里的 %n 换成这条线名字里随参数变的数（见包里 Plot.titleValue）。
// study-input-labels.test.ts 查：包里每个已改成英文的输入标签与下拉选项，这里都有一条。

const STUDY_LABELS: Readonly<Record<string, () => string>> = {
}

/** 一条指标文字；这里没有的返回 undefined，图表包用它自带的英文默认。 */
export const studyLabel = (id: string): string | undefined => STUDY_LABELS[id]?.()

/** 这个文件里所有的 id（单测对照图表包的输入用）。 */
export const studyLabelIds = (): string[] => Object.keys(STUDY_LABELS)
