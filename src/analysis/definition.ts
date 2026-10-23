// SPDX-License-Identifier: AGPL-3.0-only
// 分析组件的定义：A2UI 1.0 的组件清单（平铺、按 id 引用、id 为 root 的是根）加初始的数据模型（决策记录 0011）。
// 内置工具、Agent 给的、存下来的都是这个形状。渲染前先在这里挑一遍错，挑出来的不进渲染：
// 渲染器对这些情况只画一行英文的红字，说不清是哪一个组件错了。

export type AnalysisComponent = { id: string; component: string } & Record<string, unknown>

/**
 * dataModel 里放参数（周期、根数、品种清单），不放数据：显示的数只来自平台函数。
 * /symbol 由宿主写：面板所在联动组的品种（没有就是空的），定义里写了也会被盖掉。
 */
export type AnalysisDefinition = { title: string; components: AnalysisComponent[]; dataModel?: Record<string, unknown> }

export type DefinitionCheck = { ok: true; definition: AnalysisDefinition } | { ok: false; problems: string[] }

/** 一份定义最多多大：几个读数、一张表、两三张图是几 KB，远超这个就不是分析组件了。 */
export const MAX_DEFINITION_CHARS = 64_000
export const MAX_COMPONENTS = 200

/**
 * 目录里的组件名：定义校验用（目录外的组件不进渲染）。跟 katana-catalog.tsx 登记的组件一一对应（测试钉住）；
 * 写在这里不写在目录里，是因为对话里的工具卡也要校验，不该为了一张名单把 A2UI 那一摊拉进首屏。
 */
export const COMPONENT_NAMES: readonly string[] = [
  'Column',
  'Row',
  'Text',
  'Readout',
  'Table',
  'GroupedList',
  'FilterPills',
  'SegmentBar',
  'Gauge',
  'Sparkline',
  'Histogram',
  'BarList',
  'Feed',
  'Series',
  'Treemap',
  'Waterfall',
  'Badge',
  'Button',
]

// 能取到东西的地址：http(s):// 或协议相对的 //host.tld（照 OpenAlgo 的 render_ui，2026-10-09 读自其源码）。
// 分析组件不取任何外部地址，数据只走平台函数。
const URL = /https?:\/\/|\/\/[^\s/]*\.[a-z]/i

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const item of value) strings(item, out)
  else if (isObject(value))
    for (const key of Object.keys(value)) {
      out.push(key)
      strings(value[key], out)
    }
  return out
}

/**
 * 显示数据的属性：只许是平台函数调用（{ call, args }），不许写字面量，也不许绑到数据模型（数据模型由 Agent 写）。
 * 函数的参数可以是字面量或路径：那是品种、周期这类参数，不是显示的数。
 */
const DATA_PROPS: Readonly<Record<string, readonly string[]>> = {
  Readout: ['value'],
  Table: ['rows'],
  GroupedList: ['rows'],
  SegmentBar: ['rows'],
  Gauge: ['value'],
  BarList: ['rows'],
  Feed: ['rows'],
  Series: ['rows'],
  Treemap: ['rows'],
  Waterfall: ['rows'],
  Sparkline: ['values'],
}

/** 两个里给一个就行的显示数据的属性：分布可以画一列数（values），也可以画分好档的表（rows）。 */
const EITHER_PROPS: Readonly<Record<string, readonly string[]>> = {
  Histogram: ['values', 'rows'],
}

/** 定义里用到的子组件 id：Column、Row 的 children（静态写的 id 清单）。 */
const childIds = (component: AnalysisComponent): string[] =>
  Array.isArray(component.children) ? component.children.filter((id): id is string => typeof id === 'string') : []

/** names：目录里的组件名。 */
export function checkDefinition(value: unknown, names: readonly string[] = COMPONENT_NAMES): DefinitionCheck {
  if (!isObject(value)) return { ok: false, problems: ['定义要是一个对象：{ title, components, dataModel }'] }
  const problems: string[] = []
  if (JSON.stringify(value).length > MAX_DEFINITION_CHARS)
    problems.push(`定义太大（超过 ${MAX_DEFINITION_CHARS} 个字符）`)
  if (typeof value.title !== 'string' || !value.title.trim()) problems.push('缺标题（title）')
  if (value.dataModel !== undefined && !isObject(value.dataModel)) problems.push('dataModel 要是一个对象')
  const components = Array.isArray(value.components) ? value.components : null
  if (!components || components.length === 0) problems.push('没有组件（components）')
  else if (components.length > MAX_COMPONENTS) problems.push(`组件太多（超过 ${MAX_COMPONENTS} 个）`)
  const ids = new Set<string>()
  for (const [i, item] of (components ?? []).entries()) {
    if (!isObject(item) || typeof item.id !== 'string' || !item.id) {
      problems.push(`第 ${i + 1} 个组件缺 id`)
      continue
    }
    if (ids.has(item.id)) problems.push(`组件 id 重复：${item.id}`)
    ids.add(item.id)
    if (typeof item.component !== 'string' || !names.includes(item.component))
      problems.push(`组件 ${item.id} 的类型不在目录里：${String(item.component)}`)
    for (const prop of DATA_PROPS[String(item.component)] ?? []) {
      const given = item[prop]
      if (!isObject(given) || typeof given.call !== 'string')
        problems.push(`组件 ${item.id} 的 ${prop} 要来自平台函数（{ "call": … }），不能写死或绑到数据模型`)
    }
    const either = EITHER_PROPS[String(item.component)]
    if (either) {
      const given = either.filter((prop) => item[prop] !== undefined)
      if (
        given.length !== 1 ||
        !given.every((prop) => isObject(item[prop]) && typeof (item[prop] as Record<string, unknown>).call === 'string')
      )
        problems.push(`组件 ${item.id} 的 ${either.join(' 或 ')} 要给一个，并且来自平台函数（{ "call": … }）`)
    }
    if (item.component === 'FilterPills') {
      const bound = item.value
      if (!isObject(bound) || typeof bound.path !== 'string')
        problems.push(`组件 ${item.id} 的 value 要绑到数据模型的路径（{ "path": "/…" }），别的组件按它筛`)
    }
  }
  if (components?.length && !ids.has('root')) problems.push('没有根组件（id 为 root 的那个）')
  for (const item of components ?? []) {
    if (!isObject(item) || typeof item.id !== 'string') continue
    for (const child of childIds(item as AnalysisComponent))
      if (!ids.has(child)) problems.push(`组件 ${item.id} 引用了不存在的子组件：${child}`)
  }
  if (strings(value).some((text) => URL.test(text)))
    problems.push('定义里有网址：分析组件不取外部地址，数据只走平台函数')
  return problems.length ? { ok: false, problems } : { ok: true, definition: value as AnalysisDefinition }
}

/** 定义里绑到哪些顶层数据（{ path: '/symbol' } 这样的绑定）：面板据此知道这份定义要不要品种、要不要自选列表。 */
export function boundKeys(definition: AnalysisDefinition): Set<string> {
  const keys = new Set<string>()
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (!isObject(value)) return
    if (typeof value.path === 'string' && value.path.startsWith('/')) keys.add(value.path.slice(1).split('/')[0])
    for (const key of Object.keys(value)) walk(value[key])
  }
  walk(definition.components)
  return keys
}

/** 定义里 query 取的数据集（写成字面量的那些）：面板按它看有没有连接提供（#442）。 */
export function boundDatasets(definition: AnalysisDefinition): Set<string> {
  const datasets = new Set<string>()
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (!isObject(value)) return
    if (value.call === 'query' && isObject(value.args) && typeof value.args.dataset === 'string')
      datasets.add(value.args.dataset)
    for (const key of Object.keys(value)) walk(value[key])
  }
  walk(definition.components)
  return datasets
}

/** 从 JSON 文字读一份定义再校验：对话里 Agent 交的、面板设置里存的都是文字。 */
export function parseDefinition(json: string): DefinitionCheck {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch (error) {
    return { ok: false, problems: [`不是合法的 JSON：${error instanceof Error ? error.message : String(error)}`] }
  }
  return checkDefinition(value)
}
