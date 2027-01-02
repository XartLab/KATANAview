// SPDX-License-Identifier: AGPL-3.0-only
import type { PaperStrategy } from '@katanaview/market/wire/trading'
import type { PineInput } from '@katanaview/pine-wasm'

export type LaunchParamItem = {
  id: string
  label: string
  value: number | string | boolean
}

/** 启动模拟户前把当前生效的策略参数整理成可读条目；有声明表按声明顺序与标题展示，否则按输入键名展示。 */
export function launchParamItems(
  inputs: Readonly<Record<string, number | string | boolean>>,
  schema?: readonly Pick<PineInput, 'id' | 'title'>[],
): LaunchParamItem[] {
  const seen = new Set<string>()
  const items: LaunchParamItem[] = []
  if (schema) {
    for (const field of schema) {
      if (!(field.id in inputs)) continue
      seen.add(field.id)
      items.push({
        id: field.id,
        label: field.title?.trim() || field.id,
        value: inputs[field.id]!,
      })
    }
  }
  for (const [id, value] of Object.entries(inputs)) {
    if (seen.has(id)) continue
    items.push({ id, label: id, value })
  }
  return items
}

/** 识别当前待启动策略的完整上下文（含脚本与参数）：任一项变化后，用户先前手工改过的数量与亏损上限不应沿用。 */
export function launchContextKey(
  strategy: Pick<PaperStrategy, 'name' | 'instrument' | 'interval' | 'source' | 'inputs'>,
): string {
  const sortedInputs = Object.entries(strategy.inputs).sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify([strategy.name, strategy.instrument, strategy.interval, strategy.source, sortedInputs])
}
