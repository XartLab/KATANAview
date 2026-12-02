// SPDX-License-Identifier: AGPL-3.0-only
import { callName, isCall, pathOf } from './binding'
import type { AnalysisDefinition } from './definition'

// 原数一栏的「读数从哪来」（决策记录 0037，#660）：定义里每个绑到平台函数的属性，写成一行表达式，
// 例如 volatility(values: returns(values: closes(symbol: /symbol, interval: /interval, count: /count)))。
// 数据路径照原样写（/symbol），字面量写 JSON；只列绑了函数的属性，写死的字面量不算读数。

/** 一个绑了函数的属性：哪个组件（id 与它的 label）、哪个属性、表达式。 */
export type CallBinding = { component: string; label: string | null; prop: string; expression: string }

<<<<<<< HEAD
const isCall = (value: unknown): value is { '@call': string; args?: Record<string, unknown> } =>
  typeof value === 'object' && value !== null && typeof (value as Record<string, unknown>)['@call'] === 'string'

const isPath = (value: unknown): value is { '@path': string } =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Record<string, unknown>)['@path'] === 'string' &&
  Object.keys(value).length === 1

=======
>>>>>>> origin/main
/** 一个参数值写成文字：函数调用递归展开，数据路径照原样，别的写 JSON（太长的截断）。 */
export function describeValue(value: unknown): string {
  if (isCall(value)) {
    const args = Object.entries(value.args ?? {}).map(([name, arg]) => `${name}: ${describeValue(arg)}`)
<<<<<<< HEAD
    return `${value['@call']}(${args.join(', ')})`
  }
  if (isPath(value)) return value['@path']
=======
    return `${callName(value)}(${args.join(', ')})`
  }
  const path = pathOf(value)
  if (path !== undefined) return path
>>>>>>> origin/main
  const json = JSON.stringify(value) ?? 'null'
  return json.length > 80 ? `${json.slice(0, 79)}…` : json
}

const SKIP = new Set(['id', 'component', 'children', 'action'])

export function callBindings(definition: AnalysisDefinition): CallBinding[] {
  const out: CallBinding[] = []
  for (const component of definition.components as readonly Record<string, unknown>[]) {
    const label = typeof component.label === 'string' ? component.label : null
    for (const [prop, value] of Object.entries(component)) {
      if (SKIP.has(prop) || !isCall(value)) continue
      out.push({ component: String(component.id), label, prop, expression: describeValue(value) })
    }
  }
  return out
}
