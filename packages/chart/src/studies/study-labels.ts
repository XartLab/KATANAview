// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartLabels, StudyLabelId } from '../model/types'
import type { Plot, StudyDef, StudyInput } from './types'

// 指标里给人看的文字（输入标签、下拉选项、线的名字、图例短名）在指标定义里只有英文默认。宿主经 `localization.labels` 按 id 给当前语言的文字
// （图表包不带翻译表，同 #1468 的做法）；id 用指标 id 加稳定的键，所以改默认的英文不会让宿主的翻译对不上。

export const studyLabelId = {
  input: (study: string, key: string): StudyLabelId => `study.${study}.input.${key}`,
  option: (study: string, key: string, value: string): StudyLabelId => `study.${study}.input.${key}.option.${value}`,
  plot: (study: string, key: string): StudyLabelId => `study.${study}.plot.${key}`,
  short: (study: string): StudyLabelId => `study.${study}.short`,
}

/** 图例上的短名。 */
export const studyShortName = (labels: ChartLabels | null | undefined, def: StudyDef): string =>
  labels?.(studyLabelId.short(def.id)) ?? def.short

/** 一条线的名字（图例读数、导出数据的列名）。 */
export function studyPlotTitle(labels: ChartLabels | null | undefined, study: string, plot: Plot): string {
  const text = labels?.(studyLabelId.plot(study, plot.key))
  return text === undefined ? plot.title : text.replace('%n', String(plot.titleValue ?? ''))
}

/** 指标的输入表，标签与下拉选项的文字换成宿主给的当前语言；没给的留英文默认。 */
export function studyInputList(labels: ChartLabels | null | undefined, def: StudyDef): StudyInput[] {
  if (!labels) return def.inputs
  return def.inputs.map((input) => {
    const label = labels(studyLabelId.input(def.id, input.key)) ?? input.label
    if (input.type !== 'enum') return { ...input, label }
    const options = input.options.map(
      ([value, text]) => [value, labels(studyLabelId.option(def.id, input.key, value)) ?? text] as const,
    )
    return { ...input, label, options }
  })
}
