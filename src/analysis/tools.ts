// SPDX-License-Identifier: AGPL-3.0-only
import { boundDatasets, boundKeys, checkDefinition, parseDefinition, type AnalysisDefinition } from './definition'

// 内置的分析工具：分析组件面板里直接能选的几份定义。跟 Agent 给的一样只用目录里的组件与函数，数都由平台函数现算。
// 参数从数据模型里取，由面板写（AnalysisSurface 的 data）：
// - /symbol：面板所在联动组的品种
// - /watchlist：面板选的自选列表里的品种
// - /interval、/count：面板设置里的周期与根数

/** 工具要用什么（从定义里读出来，不手写，免得和定义对不上）：要不要品种、自选列表，取哪些数据集。 */
export type ToolNeeds = { symbol: boolean; watchlist: boolean; datasets: readonly string[] }

/**
 * group：目录里挂在哪一组（「A 股」「分析工具」…）。markets：只在这些市场的工作区出现，省略是所有市场
 * （取值同 panels/catalog 的 MarketScope，这一层在它下面，不引它的类型；目录的测试钉住取值合法）。
 */
export type BuiltInTool = {
  id: string
  name: string
  description: string
  group: string
  markets?: readonly string[]
  needs: ToolNeeds
  definition: AnalysisDefinition
}

export const toolNeeds = (definition: AnalysisDefinition): ToolNeeds => {
  const keys = boundKeys(definition)
  return { symbol: keys.has('symbol'), watchlist: keys.has('watchlist'), datasets: [...boundDatasets(definition)] }
}

const builtIn = (tool: Omit<BuiltInTool, 'needs'>): BuiltInTool => ({ ...tool, needs: toolNeeds(tool.definition) })

const closes = {
  call: 'closes',
  args: { symbol: { path: '/symbol' }, interval: { path: '/interval' }, count: { path: '/count' } },
}
const returns = { call: 'returns', args: { values: closes } }

const returnsAndVolatility: AnalysisDefinition = {
  title: '收益与波动',
  components: [
    { id: 'root', component: 'Column', children: ['readouts', 'spark', 'dist', 'note'] },
    { id: 'readouts', component: 'Row', children: ['last', 'day', 'range', 'vol', 'dd'] },
    {
      id: 'last',
      component: 'Readout',
      label: '最新价',
      size: 'lg',
      format: 'price',
      value: { call: 'quote', args: { symbol: { path: '/symbol' }, field: 'last' } },
    },
    {
      id: 'day',
      component: 'Readout',
      label: '24 小时涨跌',
      format: 'percent',
      value: { call: 'quote', args: { symbol: { path: '/symbol' }, field: 'change24h' } },
    },
    {
      id: 'range',
      component: 'Readout',
      label: '区间涨跌',
      format: 'percent',
      value: { call: 'change', args: { values: closes } },
    },
    {
      id: 'vol',
      component: 'Readout',
      label: '每根收益的波动',
      format: 'percent',
      signed: false,
      value: { call: 'volatility', args: { values: returns } },
    },
    {
      id: 'dd',
      component: 'Readout',
      label: '最大回撤',
      format: 'percent',
      value: { call: 'maxDrawdown', args: { values: closes } },
    },
    { id: 'spark', component: 'Sparkline', label: '收盘价', values: closes },
    {
      id: 'dist',
      component: 'Histogram',
      label: '每根收益的分布',
      values: returns,
      bins: 30,
      signed: true,
      format: 'percent',
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: '按联动组的品种、设置里的周期与根数现算；波动是每根收益的样本标准差，没有年化。',
    },
  ],
}

const watchlistRisk: AnalysisDefinition = {
  title: '自选的波动与回撤',
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      link: 'symbol',
      sortBy: 'volatility',
      descending: true,
      columns: [
        { key: 'symbol', label: '品种', format: 'text' },
        { key: 'last', label: '最新价', format: 'price' },
        { key: 'change', label: '区间涨跌', format: 'percent' },
        { key: 'volatility', label: '每根波动', format: 'percent', signed: false },
        { key: 'maxDrawdown', label: '最大回撤', format: 'percent' },
      ],
      rows: {
        call: 'stats',
        args: { symbols: { path: '/watchlist' }, interval: { path: '/interval' }, count: { path: '/count' } },
      },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: '自选列表里的品种，按每根波动从大到小；点一行，同一联动组的面板换到那个品种。',
    },
  ],
}

export const BUILT_IN_TOOLS: readonly BuiltInTool[] = [
  builtIn({
    id: 'returns-volatility',
    name: '收益与波动',
    description: '联动品种的最新价、涨跌、波动、最大回撤，收盘价走势与收益分布',
    group: '分析工具',
    definition: returnsAndVolatility,
  }),
  builtIn({
    id: 'watchlist-risk',
    name: '自选的波动与回撤',
    description: '自选列表里每个品种的涨跌、波动、最大回撤，点一行联动',
    group: '分析工具',
    definition: watchlistRisk,
  }),
]

// ---- 我的工具（决策记录 0030 第 2 条，#445）----
// 从一份内置工具（或另一份我的工具）复制出来的定义，存在个人偏好里（跟账户走，不属于哪个工作区）。改参数就是改这份定义数据模型里的
// 默认值，加上面板的周期与根数的默认值；不做可视化的组件编辑器。面板的 tool 设置里存它的 id（my-…），面板按 id 从偏好里取。

export const MAX_MY_TOOLS = 50
export const MAX_MY_TOOL_NAME = 64
const MY_TOOL_ID = /^my-[a-z0-9]{4,24}$/
const INTERVAL = /^[A-Za-z0-9]{1,8}$/
export const MIN_COUNT = 20
export const MAX_COUNT = 2000
/** 数据模型里由宿主写的几项（见上）：不在「参数」里改。 */
export const HOST_KEYS: readonly string[] = ['symbol', 'watchlist', 'interval', 'count']

export type MyTool = {
  id: string
  name: string
  /** 面板选上这份工具时带上的周期与根数。 */
  interval: string
  count: number
  definition: AnalysisDefinition
}

export const isMyToolId = (value: unknown): value is string => typeof value === 'string' && MY_TOOL_ID.test(value)

/** 数据模型里可以改的参数：字符串或数字，不含宿主写的几项。 */
export const toolParams = (definition: AnalysisDefinition): [key: string, value: string | number][] =>
  Object.entries(definition.dataModel ?? {}).filter(
    (entry): entry is [string, string | number] =>
      !HOST_KEYS.includes(entry[0]) &&
      (typeof entry[1] === 'string' || (typeof entry[1] === 'number' && Number.isFinite(entry[1]))),
  )

const trimmed = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= MAX_MY_TOOL_NAME ? value.trim() : null
const validCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_COUNT && value <= MAX_COUNT

export function decodeMyTools(value: unknown): MyTool[] {
  if (!Array.isArray(value)) return []
  const out: MyTool[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const raw = item as Record<string, unknown>
    const name = trimmed(raw.name)
    const check = checkDefinition(raw.definition)
    if (!isMyToolId(raw.id) || !name || !check.ok) continue
    if (typeof raw.interval !== 'string' || !INTERVAL.test(raw.interval) || !validCount(raw.count)) continue
    if (out.some((tool) => tool.id === raw.id)) continue
    out.push({ id: raw.id, name, interval: raw.interval, count: raw.count, definition: check.definition })
    if (out.length >= MAX_MY_TOOLS) break
  }
  return out
}

export type MyToolAction =
  /** 从内置工具或另一份我的工具复制；周期与根数不给就用面板默认的 H1 与 200。 */
  | { type: 'copy'; from: string; name?: string; interval?: string; count?: number }
  | { type: 'rename'; id: string; name: string }
  /** 改参数：周期、根数的默认值，数据模型里的参数（只能改已经有的键，类型不变）。 */
  | { type: 'params'; id: string; interval?: string; count?: number; model?: Record<string, string | number> }
  | { type: 'delete'; id: string }

export type MyToolResult = { ok: true; id?: string; message?: string } | { ok: false; message: string }

const nameTaken = (list: readonly MyTool[], name: string, except?: string) =>
  list.some((tool) => tool.id !== except && tool.name.toLowerCase() === name.toLowerCase())

/** 唯一修改入口：吃当前清单和动作，吐新清单（失败时原样返回同一个数组）和结果。 */
export function applyMyToolAction(
  list: readonly MyTool[],
  action: MyToolAction,
  newId: () => string,
): { list: MyTool[]; result: MyToolResult } {
  const fail = (message: string) => ({ list: list as MyTool[], result: { ok: false, message } as MyToolResult })
  if (typeof action !== 'object' || action === null) return fail('动作不合法')
  if (action.type === 'copy') {
    const source =
      BUILT_IN_TOOLS.find((tool) => tool.id === action.from) ?? list.find((tool) => tool.id === action.from)
    if (!source) return fail('没有这份工具')
    if (list.length >= MAX_MY_TOOLS) return fail(`我的工具满了（最多 ${MAX_MY_TOOLS} 份），先删几份`)
    const interval = action.interval ?? ('interval' in source ? source.interval : 'H1')
    const count = action.count ?? ('count' in source ? source.count : 200)
    if (!INTERVAL.test(interval) || !validCount(count))
      return fail(`周期不合法，或根数不在 ${MIN_COUNT} 到 ${MAX_COUNT}`)
    let name = action.name === undefined ? `${source.name} 的副本` : trimmed(action.name)
    if (!name) return fail(`名字要 1 到 ${MAX_MY_TOOL_NAME} 个字`)
    if (action.name === undefined) for (let n = 2; nameTaken(list, name); n += 1) name = `${source.name} 的副本 ${n}`
    else if (nameTaken(list, name)) return fail(`已经有叫「${name}」的工具`)
    const id = `my-${newId()}`
    if (!isMyToolId(id)) return fail('新工具的编号不合法')
    const definition = { ...structuredClone(source.definition), title: name }
    return {
      list: [...list, { id, name, interval, count, definition }],
      result: { ok: true, id, message: `已复制为「${name}」` },
    }
  }
  const found = list.find((tool) => tool.id === action.id)
  if (!found) return fail('没有这份我的工具')
  if (action.type === 'delete')
    return { list: list.filter((tool) => tool !== found), result: { ok: true, message: `已删「${found.name}」` } }
  if (action.type === 'rename') {
    const name = trimmed(action.name)
    if (!name) return fail(`名字要 1 到 ${MAX_MY_TOOL_NAME} 个字`)
    if (nameTaken(list, name, found.id)) return fail(`已经有叫「${name}」的工具`)
    const next = { ...found, name, definition: { ...found.definition, title: name } }
    return {
      list: list.map((tool) => (tool === found ? next : tool)),
      result: { ok: true, message: `已改名为「${name}」` },
    }
  }
  if (action.type !== 'params') return fail('动作不合法')
  const interval = action.interval ?? found.interval
  const count = action.count ?? found.count
  if (!INTERVAL.test(interval) || !validCount(count)) return fail(`周期不合法，或根数不在 ${MIN_COUNT} 到 ${MAX_COUNT}`)
  const model: Record<string, unknown> = { ...found.definition.dataModel }
  for (const [key, value] of Object.entries(action.model ?? {})) {
    const current = model[key]
    if (HOST_KEYS.includes(key) || (typeof current !== 'string' && typeof current !== 'number'))
      return fail(`参数「${key}」不存在`)
    if (typeof value !== typeof current || (typeof value === 'number' && !Number.isFinite(value)))
      return fail(`参数「${key}」要是${typeof current === 'number' ? '数字' : '文字'}`)
    model[key] = value
  }
  const definition = { ...found.definition, ...(Object.keys(model).length ? { dataModel: model } : {}) }
  const check = checkDefinition(definition)
  if (!check.ok) return fail(check.problems.join('；'))
  const next = { ...found, interval, count, definition: check.definition }
  return { list: list.map((tool) => (tool === found ? next : tool)), result: { ok: true, message: '已改参数' } }
}

export const builtInTool = (id: unknown): BuiltInTool =>
  BUILT_IN_TOOLS.find((tool) => tool.id === id) ?? BUILT_IN_TOOLS[0]

/**
 * 面板现在用哪份工具：设置里存了定义（对话里 Agent 交、人点了「放到工作区」的，#182）就用它，否则用选的内置工具。
 * 存的定义坏了（手改过存档）不回退到内置工具，problems 写原因，面板照实说。
 */
export type ActiveTool = {
  /** 设置里存的定义（Agent 给的，不是内置工具）。 */
  custom: boolean
  /** 选的是「我的工具」（个人偏好里的）。 */
  mine: boolean
  name: string
  description: string
  definition: AnalysisDefinition | null
  problems: readonly string[]
  /** 定义绑到哪些顶层数据（要不要品种、自选列表）。 */
  keys: ReadonlySet<string>
  /** 定义里 query 取的数据集（#442）：面板按它看有没有连接提供。 */
  datasets: ReadonlySet<string>
}

export function activeTool(tool: unknown, definition: unknown, mine: readonly MyTool[] = []): ActiveTool {
  if (typeof definition === 'string' && definition) {
    const check = parseDefinition(definition)
    if (!check.ok)
      return {
        custom: true,
        mine: false,
        name: '工具定义不合规',
        description: '存下的工具定义不合规',
        definition: null,
        problems: check.problems,
        keys: new Set(),
        datasets: new Set(),
      }
    const { definition: parsed } = check
    return {
      custom: true,
      mine: false,
      name: parsed.title,
      description: 'Agent 给的工具',
      definition: parsed,
      problems: [],
      keys: boundKeys(parsed),
      datasets: boundDatasets(parsed),
    }
  }
  if (isMyToolId(tool)) {
    const own = mine.find((item) => item.id === tool)
    // 我的工具被删了：不悄悄换成内置的第一份，照实说
    if (!own)
      return {
        custom: false,
        mine: true,
        name: '这份我的工具已经删了',
        description: '这份我的工具已经删了',
        definition: null,
        problems: ['这份「我的工具」已经删了；在工具条上换一份'],
        keys: new Set(),
        datasets: new Set(),
      }
    return {
      custom: false,
      mine: true,
      name: own.name,
      description: '我的工具',
      definition: own.definition,
      problems: [],
      keys: boundKeys(own.definition),
      datasets: boundDatasets(own.definition),
    }
  }
  const builtInOne = builtInTool(tool)
  return {
    custom: false,
    mine: false,
    name: builtInOne.name,
    description: builtInOne.description,
    definition: builtInOne.definition,
    problems: [],
    keys: boundKeys(builtInOne.definition),
    datasets: boundDatasets(builtInOne.definition),
  }
}
