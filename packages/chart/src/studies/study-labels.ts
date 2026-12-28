// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartLabels, StudyLabelId } from '../model/types'
import {
  SOURCES,
  type MarkText,
  type Plot,
  type Source,
  type StudyDef,
  type StudyInput,
  type StudyNote,
  type StudyOutput,
} from './types'

// 指标里给人看的文字（输入标签、下拉选项、线的名字、图例短名）在指标定义里只有英文默认。宿主经 `localization.labels` 按 id 给当前语言的文字
// （图表包不带翻译表，同 #1468 的做法）；id 用指标 id 加稳定的键，所以改默认的英文不会让宿主的翻译对不上。

export const studyLabelId = {
  input: (study: string, key: string): StudyLabelId => `study.${study}.input.${key}`,
  option: (study: string, key: string, value: string): StudyLabelId => `study.${study}.input.${key}.option.${value}`,
  plot: (study: string, key: string): StudyLabelId => `study.${study}.plot.${key}`,
  short: (study: string): StudyLabelId => `study.${study}.short`,
  text: (study: string, key: string): StudyLabelId => `study.${study}.text.${key}`,
}

/** 图例上的短名。 */
export const studyShortName = (labels: ChartLabels | null | undefined, def: StudyDef): string =>
  labels?.(studyLabelId.short(def.id)) ?? def.short

/** 一条线的名字（图例读数、导出数据的列名）。 */
export function studyPlotTitle(labels: ChartLabels | null | undefined, study: string, plot: Plot): string {
  const text = labels?.(studyLabelId.plot(study, plot.key), plot.titleValues)
  return text ?? plot.title
}

/** 读数旁的说明（StudyNote）：宿主给了 `study.<指标>.text.<key>` 就用当前语言（values 填占位符），没给用英文默认。 */
export function studyNoteText(
  labels: ChartLabels | null | undefined,
  study: string,
  note: StudyNote | null | undefined,
): string | null {
  if (!note) return null
  return labels?.(studyLabelId.text(study, note.key), note.values) ?? note.text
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

/** 价格来源的下拉选项（收盘、开盘……）：文字按 study.source.<值> 给，没给就用包里的英文。所有用 source 类输入的指标共用。 */
export const sourceOptions = (labels: ChartLabels | null | undefined): readonly (readonly [Source, string])[] =>
  SOURCES.map(([value, text]) => [value, labels?.(`study.source.${value}`) ?? text] as const)

/** 一句 MarkText 换成当前语言：给了 id 且宿主有这条翻译就用它（values 填占位符），否则留英文默认。 */
export const localText = (labels: ChartLabels | null | undefined, text: MarkText): string =>
  (text.id ? labels?.(text.id, text.values) : undefined) ?? text.text

/** 指标图上写的字：带 textId 的边（最大价位线上的时段等）、带 localized 的形状标注，宿主给了 labels 就换成当前语言，没给留英文。在视图里每帧做一次。 */
export function localizeOutput(labels: ChartLabels | null | undefined, output: StudyOutput): StudyOutput {
  const edges = output.marks?.edges
  const shapes = output.marks?.shapes
  const edgesNeed = edges?.some((edge) => edge.textId) ?? false
  const shapesNeed = shapes?.some((shape) => shape.localized) ?? false
  if (!labels || (!edgesNeed && !shapesNeed)) return output
  return {
    ...output,
    marks: {
      ...output.marks,
      ...(edges && edgesNeed
        ? { edges: edges.map((edge) => (edge.textId ? { ...edge, text: labels(edge.textId) ?? edge.text } : edge)) }
        : {}),
      ...(shapes && shapesNeed
        ? {
            shapes: shapes.map(({ localized, ...shape }) =>
              localized
                ? {
                    ...shape,
                    ...(localized.text ? { text: localText(labels, localized.text) } : {}),
                    ...(localized.tooltip
                      ? { tooltip: localized.tooltip.map((line) => localText(labels, line)).join('\n') }
                      : {}),
                  }
                : shape,
            ),
          }
        : {}),
    },
  }
}
