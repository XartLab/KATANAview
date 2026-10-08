import { resolveInputs, SOURCES, studyDef, type StudyDef, type StudySpec } from '@katanaview/chart'
import type { Layer, LayerInput, LayerParams } from '../kit/types'
import { indicatorDef, requirementOf } from './indicators'

// 图表面板的图层（指标实例）与 @katanaview/chart 指标引擎之间的映射：哪些能算、参数表、图例上的名字。

/** 图层 → 引擎指标。注册表里没有计算实现的（要逐笔 / L2 的）不进引擎，图例上标明还差什么。 */
export function studySpecs(layers: readonly Layer[]): StudySpec[] {
  return layers.filter((layer) => studyDef(layer.ref)).map((layer) => ({ id: layer.id, type: layer.ref, inputs: layer.params, visible: !layer.hidden }))
}

/** 还不能算的指标差什么数据。 */
export function pendingNote(ref: string): string {
  const item = indicatorDef(ref)
  const need = item ? requirementOf(item) : null
  return need === '逐笔' ? '要逐笔成交，下一步做' : need === 'L2' ? '要 L2 盘口，下一步做' : need ? `要${need}数据，下一步做` : '还没有计算实现'
}

/** 设置窗的参数表，照指标定义生成。 */
export function layerInputs(ref: string): readonly LayerInput[] | string {
  const def = studyDef(ref)
  if (!def) return pendingNote(ref)
  // 表格行的先后在图上拖行名改，参数窗里不出现。
  return def.inputs.filter((input) => input.type !== 'order').map((input): LayerInput => {
    if (input.type === 'source') return { key: input.key, label: input.label, type: 'enum', default: input.default, options: SOURCES }
    if (input.type === 'enum') return { key: input.key, label: input.label, type: 'enum', default: input.default, options: input.options }
    if (input.type === 'bool') return { key: input.key, label: input.label, type: 'bool', default: input.default }
    return { key: input.key, label: input.label, type: 'number', default: input.default, min: input.min, max: input.max, step: input.step ?? 1 }
  })
}

/** 图例上的名字照 TradingView：短名 + 参数值（「RSI 14 收盘」）。开关类参数不列；画成表格的只有行开关与显示设置，只写短名。 */
export function studyLabel(def: StudyDef, params: LayerParams | undefined): string {
  if (def.table) return def.short
  const values = resolveInputs(def, params)
  const shown = def.inputs.filter((input) => input.type !== 'bool' && input.type !== 'order').map((input) => {
    const value = values[input.key]
    const options = input.type === 'source' ? SOURCES : input.type === 'enum' ? input.options : null
    return options ? options.find(([id]) => id === value)?.[1] ?? String(value) : String(value)
  })
  return [def.short, ...shown].join(' ')
}
