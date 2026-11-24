// SPDX-License-Identifier: AGPL-3.0-only
import type { PineInput } from '@katanaview/pine-wasm'
import { SOURCES, type StudyInput, type StudyInputs } from '@katanaview/chart'

// Pine 脚本里声明的 input.*（引擎编译后交回的参数表）↔ 图表引擎的指标参数表（#2151）。
// 能改的：整数、小数、开关、价格来源、颜色，以及带选项的（输入框换成下拉）。
// 不给改、按脚本里的默认：没有选项的字符串、品种、周期、时段、多行文本，和价格来源里我们不认的（如 hlcc4）。

const LIMIT = 1e9
const OUR_SOURCES = new Set<string>(SOURCES.map(([id]) => id))

const label = (input: PineInput) => input.title ?? input.id

/** 选项在下拉里的写法：有 option_titles 用它，没有用值本身。 */
const optionText = (input: PineInput, index: number) =>
  input.option_titles?.[index] ?? String(input.options?.[index] ?? '')

export function pineStudyInputs(inputs: readonly PineInput[]): StudyInput[] {
  const list: StudyInput[] = []
  for (const input of inputs) {
    if (input.control !== 'standard' && input.control !== 'price') continue
    if (input.options && input.options.length > 0 && input.kind !== 'bool' && input.kind !== 'color') {
      // 选项的值有可能是数（input.int 的 options）：下拉里的 key 是它的序号，换回值时按序号取。
      list.push({
        key: input.id,
        label: label(input),
        type: 'enum',
        default: String(input.options.indexOf(input.default)),
        options: input.options.map((_, index) => [String(index), optionText(input, index)] as const),
      })
    } else if ((input.kind === 'int' || input.kind === 'float') && typeof input.default === 'number')
      list.push({
        key: input.id,
        label: label(input),
        type: input.kind,
        default: input.default,
        min: input.min ?? -LIMIT,
        max: input.max ?? LIMIT,
        ...(input.step === null ? {} : { step: input.step }),
      })
    else if (input.kind === 'bool' && typeof input.default === 'boolean')
      list.push({ key: input.id, label: label(input), type: 'bool', default: input.default })
    else if (input.kind === 'source' && typeof input.default === 'string' && OUR_SOURCES.has(input.default))
      list.push({
        key: input.id,
        label: label(input),
        type: 'source',
        default: input.default as (typeof SOURCES)[number][0],
      })
    else if (input.kind === 'color' && typeof input.default === 'string')
      list.push({ key: input.id, label: label(input), type: 'color', default: input.default, legend: false })
  }
  return list
}

/**
 * 图表的参数值 → 递给脚本的 `{输入 id: 值}`：只带跟脚本里的默认不一样的（没改的不传，脚本用自己的默认；
 * 这样参数表还没交回、值是空时，跟交回后没改过的是同一份结果，不会多算一遍）。
 * 给了 options 的输入图表里的值是序号字符串，这里换回脚本要的值。
 */
export function toPineInputs(
  schema: readonly PineInput[],
  values: StudyInputs,
): Record<string, number | boolean | string> {
  const out: Record<string, number | boolean | string> = {}
  for (const input of schema) {
    const value = values[input.id]
    if (value === undefined) continue
    if (input.options && input.options.length > 0 && input.kind !== 'bool' && input.kind !== 'color') {
      const picked = input.options[Number(value)]
      if (picked !== undefined && picked !== null && picked !== input.default) out[input.id] = picked
    } else if (value !== input.default) out[input.id] = value
  }
  return out
}
