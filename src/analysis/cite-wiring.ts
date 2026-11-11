// SPDX-License-Identifier: AGPL-3.0-only
import type { AnalysisComponent, AnalysisDefinition } from './definition'

// 来源角标的接线（#1069）：定义里 Readout、Headline 写 "cite": true，渲染前由这里把它接到值里的 field 调用上：
// 每个 field 调用拿一个键（args.cite），field 取数时把来源写进数据模型的 /cite/<键>；组件的 cite 换成这些路径的清单，
// 由 A2UI 按路径读。来源因此跟值同一次算出，不是定义里另写一份（Agent 想写也写不了：checkDefinition 不许 field 带 cite）。
// 纯函数，不改传进来的定义。

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 把一棵值里的 field 调用都标上键（复制一份，不改原来的）；keys 里追加用到的键。 */
function tag(value: unknown, next: () => string, keys: string[]): unknown {
  if (Array.isArray(value)) return value.map((item) => tag(item, next, keys))
  if (!isRecord(value)) return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) out[key] = tag(item, next, keys)
  if (value['@call'] === 'field') {
    const key = next()
    keys.push(key)
    out.args = { ...(isRecord(out.args) ? out.args : {}), cite: key }
  }
  return out
}

export type Wired = { components: AnalysisComponent[]; keys: string[] }

/** 接线：components 是换过的一份，keys 是所有 /cite/<键> 的键（建 surface 时先在数据模型里写成 null）。 */
export function wireCites(components: readonly AnalysisComponent[]): Wired {
  let count = 0
  const next = () => `c${count++}`
  const allKeys: string[] = []
  const wired = components.map((item): AnalysisComponent => {
    if (item.cite !== true) return item
    const keys: string[] = []
    const source = item.component === 'Headline' ? 'parts' : 'value'
    const tagged = tag(item[source], next, keys)
    allKeys.push(...keys)
    return { ...item, [source]: tagged, cite: keys.map((key) => ({ '@path': `/cite/${key}` })) }
  })
  return { components: wired, keys: allKeys }
}

/**
 * 「打开原表」开的面板的定义：只含一个 Table，query 同一个数据集、同一份参数（点击那一刻已经解析好的值）。
 * 我们自己生成，不经 Agent。Table 不写 columns，按数据集的字段说明出列。
 */
export function sourceTableDefinition(
  title: string,
  dataset: string,
  params: Readonly<Record<string, unknown>>,
): AnalysisDefinition {
  const args: Record<string, unknown> = { dataset }
  if (Object.keys(params).length > 0) args.params = params
  return {
    title,
    components: [{ id: 'root', component: 'Table', rows: { '@call': 'query', args } }],
  }
}
