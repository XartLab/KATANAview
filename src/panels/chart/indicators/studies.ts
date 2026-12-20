// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  computeStudy,
  resolveInputs,
  sourceOptions,
  studyDef,
  studyInputList,
  studyLabelId,
  studyShortName,
  type Bar,
  type StudyDef,
  type StudySpec,
} from '@katanaview/chart'
import { outputColorKey, parseScript, SCRIPT_REF } from '../../../analysis/script/definition'
import { pineError, pineStudy } from '../../../analysis/pine/study'
import { scriptError, scriptStudy } from '../../../analysis/script/study'
import type { Layer, LayerInput, LayerParams } from '../../kit/types'
import { chartLabel } from '../chart-labels'
import { compareViews, isCompare } from '../appearance/compare'
import { indicatorDef, requirementOf } from './indicators'
import { bundledPineSource } from './pine-bundled'

// 图表面板的图层（指标实例）与 @katanaview/chart 指标引擎之间的映射：哪些能算、参数表、图例上的名字。

/** 用户写的 Pine 脚本图层的 ref：源码存在图层的 script 上（跟指标脚本一样）；自带的 Pine 指标是 `pine-<id>`（pine-bundled.ts），源码按 id 取。 */
export const PINE_REF = 'pine'

/** 这个图层是 Pine 图层的话，它的源码；不是 Pine 图层是 undefined。图层带了 script 的用它（用户改过的），自带的没带就用自带源码。 */
export function pineSource(layer: Layer): string | undefined {
  if (layer.ref === PINE_REF) return layer.script
  return bundledPineSource(layer.ref) === undefined ? undefined : (layer.script ?? bundledPineSource(layer.ref))
}

/** 图层是 Pine 图层（用户的脚本或自带指标）：指标由 Worker 里的 Pine 引擎算，图层带宿主给的定义（StudySpec.def）。 */
export const isPineLayer = (layer: Layer): boolean =>
  layer.ref === PINE_REF || bundledPineSource(layer.ref) !== undefined

/** 图层对应的引擎指标：注册表里的、指标脚本（定义合规时）或 Pine 指标；都不是是 undefined。 */
export function layerDef(layer: Layer): StudyDef | undefined {
  if (layer.ref === SCRIPT_REF) return (layer.script !== undefined && scriptStudy(layer.script)) || undefined
  if (isPineLayer(layer)) {
    const source = pineSource(layer)
    return source === undefined ? undefined : pineStudy(source)
  }
  return studyDef(layer.ref)
}

/** 指标脚本图层写在图例上的问题：定义不合规的原因，或最近一次运行的错误；没问题是 null。 */
export function scriptNote(layer: Layer): string | null {
  if (isPineLayer(layer)) {
    const error = pineError(pineSource(layer) ?? '')
    return error && error.split('\n')[0]
  }
  if (layer.ref !== SCRIPT_REF) return null
  const check = parseScript(layer.script ?? '')
  if (!check.ok) return check.problems.join(t`；`)
  const error = scriptError(layer.script ?? '')
  return error && error.split('\n')[0]
}

/** 这些图层用到的脚本文本（去重）：图例据此只订阅本图的脚本结果。 */
export function scriptTexts(layers: readonly Layer[]): string[] {
  return [
    ...new Set(
      layers.flatMap((layer) =>
        layer.ref === SCRIPT_REF ? [layer.script ?? ''] : isPineLayer(layer) ? [pineSource(layer) ?? ''] : [],
      ),
    ),
  ]
}

/** 图层 → 引擎指标。注册表里没有计算实现的（要逐笔 / L2 的）不进引擎，图例上标明还差什么。 */
export function studySpecs(layers: readonly Layer[]): StudySpec[] {
  return layers.flatMap((layer) => {
    const def = layerDef(layer)
    if (!def) return []
    return [
      {
        id: layer.id,
        type: layer.ref,
        inputs: layer.params,
        visible: !layer.hidden,
        ...(layer.ref === SCRIPT_REF || isPineLayer(layer) ? { def } : {}),
      },
    ]
  })
}

// 取色用的一根柱：要主动买卖的指标柱上一点都没有时不出线，带上主动买入量它才出。
const COLOR_PROBE: readonly Bar[] = [{ time: 0, open: 1, high: 1, low: 1, close: 1, volume: 1, buyVolume: 1 }]

/**
 * 图层在设置栏对象菜单里的色点：指标取第一条线（没有线时第一个图形）的颜色，跟图上画的是同一个值（取自指标定义本身）；
 * 比较品种取它的线色；算不出图形的（还没实现的、画成表格的）没有颜色，不放点。
 */
export function layerColor(layer: Layer): string | undefined {
  if (isCompare(layer)) return compareViews([layer])[0]?.color
  // Pine 指标的线色要跑一遍引擎才知道，设置栏的色点不为它去起 Worker：不放点。
  if (isPineLayer(layer)) return undefined
  if (layer.ref === SCRIPT_REF) {
    // 指标脚本取第一个输出的颜色（改过的按改过的），不用跑脚本。
    const check = parseScript(layer.script ?? '')
    if (!check.ok) return undefined
    const color = layer.params?.[outputColorKey(0)]
    return typeof color === 'string' ? color : check.definition.outputs[0]?.color
  }
  const def = studyDef(layer.ref)
  if (!def) return undefined
  const plots = computeStudy(def, COLOR_PROBE, layer.params).plots
  return (plots.find((plot) => plot.kind === 'line') ?? plots[0])?.color
}

/** 还不能算的指标差什么数据。 */
export function pendingNote(ref: string): string {
  const item = indicatorDef(ref)
  const need = item ? requirementOf(item) : null
  return need === t`逐笔`
    ? t`要逐笔成交，下一步做`
    : need === 'L2'
      ? t`要 L2 订单簿，下一步做`
      : need
        ? t`要${need}数据，下一步做`
        : t`还没有计算实现`
}

/** 设置窗的参数表，照指标定义生成（指标脚本按它声明的参数，外加每条线的颜色）。 */
export function layerInputs(layer: Layer): readonly LayerInput[] | string {
  const def = layerDef(layer)
  if (!def) return layer.ref === SCRIPT_REF || isPineLayer(layer) ? (scriptNote(layer) ?? '') : pendingNote(layer.ref)
  // 表格行的先后在图上拖行名改，参数窗里不出现。
  return studyInputList(chartLabel, def).flatMap((input): LayerInput[] => {
    if (input.type === 'order') return []
    if (input.type === 'source')
      return [
        {
          key: input.key,
          label: input.label,
          type: 'enum',
          default: input.default,
          options: sourceOptions(chartLabel),
        },
      ]
    if (input.type === 'enum')
      return [{ key: input.key, label: input.label, type: 'enum', default: input.default, options: input.options }]
    if (input.type === 'bool') return [{ key: input.key, label: input.label, type: 'bool', default: input.default }]
    if (input.type === 'color') return [{ key: input.key, label: input.label, type: 'color', default: input.default }]
    return [
      {
        key: input.key,
        label: input.label,
        type: 'number',
        default: input.default,
        min: input.min,
        max: input.max,
        step: input.step ?? 1,
      },
    ]
  })
}

/** 图例上的名字照 TradingView：短名 + 参数值（「RSI 14 收盘」）。开关类、先后、标了不进图例的（样式、过滤一类）不列。 */
export function studyLabel(def: StudyDef, params: LayerParams | undefined): string {
  const { name, args } = studyLabelParts(def, params)
  return [name, ...args].join(' ')
}

/** 图例名字的两截：短名，和后面写的参数值（设置 › 状态栏能分别关掉）。 */
export function studyLabelParts(def: StudyDef, params: LayerParams | undefined): { name: string; args: string[] } {
  const values = resolveInputs(def, params)
  const args = def.inputs
    .filter(
      (input) => input.type !== 'bool' && input.type !== 'order' && input.type !== 'color' && input.legend !== false,
    )
    .map((input) => {
      const value = values[input.key]
      // 0 有专门意思的数值参数（大单的最小量、最大量，#1132）：图例写「自动」「不限」，不写「0 0」。
      if ((input.type === 'int' || input.type === 'float') && input.zero && value === 0)
        return input.zero === 'auto' ? t`自动` : t`不限`
      const options = input.type === 'source' ? sourceOptions(chartLabel) : input.type === 'enum' ? input.options : null
      const option = options?.find(([id]) => id === value)
      if (!options) return String(value)
      // 图例每次重画都走这里：只换写在图例上的那个选项的文字，不把整张输入表都换一遍。
      return (
        (input.type === 'enum' && option ? chartLabel(studyLabelId.option(def.id, input.key, option[0])) : undefined) ??
        option?.[1] ??
        String(value)
      )
    })
  return { name: studyShortName(chartLabel, def), args }
}
