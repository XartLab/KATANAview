// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { shapeOfSpec, type DatasetField, type DatasetShape, type DatasetSpec } from '@katanaview/market/wire/dataset'
import { callName, pathOf } from './binding'
import type { AnalysisComponent, AnalysisDefinition } from './definition'
import { INTENT_VIEWS, VIEW_SHAPES, viewsFor } from './shapes'

// 同一份数据换画法（决策记录 0058「落地」第 2 步，issue #2225）：涨停池能在表格、条形榜、矩形树之间换，快讯能在消息流、时间线之间换，
// 不为每种画法写一份工具。纯函数，不碰界面：给一份工具定义，列出它能换成哪些组件（viewCandidates），选了一个就把那个数据组件换掉（applyView）。
// 候选按 viewsFor(形状) 列，有意图的（0059）先列 INTENT_VIEWS 里的；换了以后按数据集的字段角色自动把必填属性绑上，绑不上的组件不进候选。
// 参照：TradingView 选股器的视图切换（概览 / 表现 / 估值…），只借「同一份结果换着看」这件事。

/** 数据集的说明里换画法要用的两样：字段（带角色）与形状。 */
export type ViewSource = (dataset: string) => Pick<DatasetSpec, 'fields' | 'shape'> | null

type Row = Record<string, unknown>
const isObject = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value)

/** 候选在菜单里写什么（按界面语言）。 */
const VIEW_NAMES: Readonly<Record<string, ReturnType<typeof msg>>> = {
  Table: msg`表格`,
  GroupedList: msg`分组列表`,
  BarList: msg`条形榜`,
  Treemap: msg`矩形树`,
  Attribution: msg`贡献条`,
  Series: msg`序列图`,
  AiInsightCard: msg`数据洞察`,
  Feed: msg`消息流`,
  Timeline: msg`时间线`,
  // 下面几个现在不会进候选（绑不上），但原来的组件可能是它们：默认项要有名字。
  SegmentBar: msg`比例条`,
  Histogram: msg`分布柱`,
  Waterfall: msg`瀑布图`,
  Plot: msg`图`,
  Ladder: msg`梯队`,
  Calendar: msg`日历`,
  Rating: msg`评级`,
  Sparkline: msg`迷你图`,
  MarketPulse: msg`市场全景`,
  ThemeCards: msg`题材卡`,
  LimitTimeline: msg`涨停时间线`,
  Sentiment: msg`情绪温度`,
  Candles: msg`日 K`,
  Intraday: msg`分时`,
  ScoreCycle: msg`分数周期`,
}

/** 组件在界面上的名字；没登记的原样写组件名。 */
export const viewName = (i18n: I18n, component: string): string =>
  VIEW_NAMES[component] ? i18n._(VIEW_NAMES[component]) : component

/** 字段角色整理出来的几样（决策记录 0030、0058：标签、键、时间、数值、百分比、类别）。 */
type Roles = {
  /** 名称：第一个 label，没有就 key。 */
  name?: DatasetField
  labels: DatasetField[]
  key?: DatasetField
  /** 数值：role 为 value 的（金额、数量、价格）。 */
  values: DatasetField[]
  /** 可相加的数值：数据集标了 additive 的（成交额、市值）；价格、次数这类标不上，所以不能由 values 推出（#2231）。 */
  additives: DatasetField[]
  /** 百分比：role 为 percent 的（查询里已经是小数）。 */
  percents: DatasetField[]
  time?: DatasetField
  categories: DatasetField[]
}

function rolesOf(fields: readonly DatasetField[]): Roles {
  const of = (role: DatasetField['role']) => fields.filter((field) => field.role === role)
  const labels = of('label')
  const key = of('key')[0]
  return {
    name: labels[0] ?? key,
    labels,
    key,
    values: of('value'),
    additives: fields.filter((field) => field.additive === true && field.type === 'number' && field.role === 'value'),
    percents: of('percent'),
    time: of('time')[0],
    categories: of('category'),
  }
}

type Bind = { rows: unknown; title: string; label: (field: DatasetField) => string }
type Binder = (roles: Roles, bind: Bind) => Row | null

/** 数值列：第一个 value，没有就第一个 percent（issue #2225 第 3 条）。 */
const numberOf = (roles: Roles): DatasetField | undefined => roles.values[0] ?? roles.percents[0]
const formatOf = (field: DatasetField): Row => (field.role === 'percent' ? { format: 'percent' } : {})
/** AI 定义和「切换视图」都从数据集的字段角色取坐标。 */
export function insightAxes(fields: readonly DatasetField[], overrides: { xField?: string; valueField?: string } = {}) {
  const roles = rolesOf(fields)
  const value = overrides.valueField ? fields.find((f) => f.name === overrides.valueField) : numberOf(roles)
  return {
    xField: overrides.xField ?? roles.time?.name,
    valueField: overrides.valueField ?? value?.name,
    format: value?.role === 'percent' ? ('percent' as const) : undefined,
  }
}

/** 矩形树「大小来自」最多给几项：目录里 sizes 的上限（katana-catalog 的 TreemapApi）。 */
const TREEMAP_SIZES = 6

/**
 * 每个组件怎么从字段角色绑必填属性；返回 null 就是绑不上，那个组件不进候选。
 * 没有登记的组件（SegmentBar、Histogram、Waterfall、Ladder、Rating、Calendar、Plot）要的是角色推不出来的东西
 * （档、起点与步骤、状态、评级、国家、Vega-Lite 规格），不自动绑。
 * Attribution 这次仍不登记（#2231）：它要的是能正能负、按项相加的量（净流入、盈亏贡献），`additive` 只说「按行相加有意义」，
 * 区分不了有没有正负；等有真实需要时给字段再加一个「可为负」的标记，再放回来。
 * Treemap 的大小只从 `additive` 字段里挑（成交额、市值），不能按「第一个 value」绑：那会绑到现价、画出来是错的；
 * 没有 `additive` 字段就绑不上、不进候选。
 */
const BINDERS: Readonly<Record<string, Binder>> = {
  Table: (_roles, bind) => ({ rows: bind.rows }),
  GroupedList: (roles, bind) => {
    const group = roles.categories.find((field) => field.type === 'text')
    return group ? { rows: bind.rows, groupBy: group.name } : null
  },
  // 条形榜画以 0 为中线的涨跌幅条、数按百分比写（BarListView），所以数值只认百分比列；金额列画出来会是几千个百分点。
  BarList: (roles, bind) =>
    roles.name && roles.percents[0]
      ? { rows: bind.rows, nameField: roles.name.name, valueField: roles.percents[0].name }
      : null,
  Treemap: (roles, bind) =>
    roles.name && roles.additives.length > 0 && roles.percents[0]
      ? {
          rows: bind.rows,
          nameField: roles.name.name,
          sizes: roles.additives
            .slice(0, TREEMAP_SIZES)
            .map((field) => ({ label: bind.label(field), field: field.name })),
          colors: [{ label: bind.label(roles.percents[0]), field: roles.percents[0].name }],
        }
      : null,
  AiInsightCard: (roles, bind) => {
    const value = numberOf(roles)
    return roles.time && value
      ? { label: bind.title, rows: bind.rows, xField: roles.time.name, valueField: value.name, ...formatOf(value) }
      : null
  },
  Series: (roles, bind) => {
    const x = roles.time ?? roles.key
    const value = numberOf(roles)
    return x && value
      ? {
          label: bind.title,
          rows: bind.rows,
          xField: x.name,
          series: [{ field: value.name, label: bind.label(value) }],
          ...formatOf(value),
        }
      : null
  },
  Feed: (roles, bind) => {
    const type = roles.categories[0]
    if (!roles.time || !roles.name || !type) return null
    // 布尔的类别（快讯的「重要」）：真值标字段名、假值不标，照内置「大盘直播」的写法；别的类别原样写取值。
    const map = type.type === 'boolean' ? { map: { true: bind.label(type), false: '' } } : {}
    const detail = roles.name === roles.labels[0] ? roles.labels[1] : undefined
    return {
      rows: bind.rows,
      timeField: roles.time.name,
      nameField: roles.name.name,
      typeField: type.name,
      ...map,
      ...(detail ? { detailField: detail.name } : {}),
      ...(roles.key ? { keyField: roles.key.name } : {}),
    }
  },
  Timeline: (roles, bind) =>
    roles.time && roles.name
      ? { label: bind.title, rows: bind.rows, timeField: roles.time.name, labelField: roles.name.name }
      : null,
}

/** 换了以后原来组件上哪些属性跟着带过去（目标组件认的才带）：联动、排序、截几行。 */
const CARRY: Readonly<Record<string, readonly string[]>> = {
  Table: ['columns', 'link', 'linkAs', 'sortBy', 'descending', 'absolute', 'limit', 'empty'],
  GroupedList: ['columns', 'link', 'linkAs', 'sortBy', 'descending', 'absolute', 'limit', 'empty'],
  BarList: ['link', 'linkAs', 'sortBy', 'descending', 'limit'],
  // 矩形树的 limit 是色例两端，不是行数，不带；它不做排序。
  Treemap: ['link', 'linkAs'],
  AiInsightCard: ['link', 'linkAs'],
  Series: ['link', 'linkAs'],
  Feed: ['link', 'linkAs', 'limit'],
}

/** 筛选用的属性（配 FilterPills、板块联动）：只有表与分组列表认；原来的组件带着它们，就只能在这两个之间换，不然筛选悄悄失效。 */
const FILTERS = ['filterField', 'filterValues', 'matchField', 'matchValue', 'matchEmpty']
const FILTER_TARGETS: ReadonlySet<string> = new Set(['Table', 'GroupedList'])

const PARAM_PATH = /^\/params\/([A-Za-z_$][\w$]*)$/

/** 面板存的输入控件的值（JSON 文本）；坏了当没有。 */
export function parseSaved(text: unknown): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(typeof text === 'string' && text ? text : '{}')
    return isObject(value) ? value : {}
  } catch {
    return {}
  }
}

/** 存下的「工具编号 → 组件名」（面板设置 views、看板格的 views 的 JSON 文本）；坏了当没有。 */
export function parseViews(text: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(parseSaved(text)).filter(([, view]) => typeof view === 'string')) as Record<
    string,
    string
  >
}

/** 数据组件：吃表的、读一个数的、写数的句子。工具里只有一个才出切换（issue #2225 第 1 条）。 */
const isDataComponent = (component: AnalysisComponent): boolean => {
  const takes = VIEW_SHAPES[component.component]
  return Array.isArray(takes) || takes === 'value' || component.component === 'Headline'
}

type Target = { component: AnalysisComponent; fields: DatasetField[]; shape: DatasetShape }

/** 数据集写成 { '@path': '/params/名字' }（涨停池的池子下拉）时，它能取哪几个：绑着那个路径的 Select 的各选项；没有 Select 就用 dataModel 里的默认值。 */
function datasetsOf(definition: AnalysisDefinition, given: unknown): string[] {
  if (typeof given === 'string') return [given]
  const path = pathOf(given)
  if (path === undefined) return []
  const name = PARAM_PATH.exec(path)?.[1]
  if (name === undefined) return []
  const select = definition.components.find((item) => item.component === 'Select' && pathOf(item.value) === path)
  if (select && Array.isArray(select.options))
    return select.options.flatMap((option) =>
      isObject(option) && typeof option.value === 'string' ? [option.value] : [],
    )
  const fallback = isObject(definition.dataModel?.params) ? definition.dataModel.params[name] : undefined
  return typeof fallback === 'string' ? [fallback] : []
}

/**
 * rows 背后的那次 query：rows 就是 query，或是套在一层 transform 里（涨停池要算状态、连板那几列）。
 * transform 多算出来的列不在数据集说明里，换画法绑字段只看数据集说明的角色，用不到它们；rows 原样带过去，算出来的列还在。
 */
function queryOf(rows: unknown): { args: Record<string, unknown> } | null {
  if (!isObject(rows)) return null
  const name = callName(rows)
  if (name === 'transform' && isObject(rows.args)) return queryOf(rows.args.input)
  return name === 'query' && isObject(rows.args) ? { args: rows.args } : null
}

/**
 * 这份工具里能换画法的那个数据组件：整份只有一个数据组件、它的 rows 来自一次 query、数据集的说明都查得到且形状一样。
 * 数据集随下拉变的（几个池子）取各数据集都有的字段（名字与角色都一样）：不管下拉选哪个，绑的字段都在。
 */
function targetOf(definition: AnalysisDefinition, source: ViewSource): Target | null {
  const data = definition.components.filter(isDataComponent)
  if (data.length !== 1) return null
  const component = data[0]
  const rows = queryOf(component.rows)
  if (!rows) return null
  const specs = datasetsOf(definition, rows.args.dataset).map(source)
  if (specs.length === 0 || specs.some((spec) => spec === null)) return null
  const found = specs as Pick<DatasetSpec, 'fields' | 'shape'>[]
  const shape = shapeOfSpec(found[0])
  if (found.some((spec) => shapeOfSpec(spec) !== shape)) return null
  // 可相加也要每个数据集都标了才算：只有一家标了的，换到另一家就绑到不能相加的量上。
  const fields = found[0].fields
    .filter((field) =>
      found.every((spec) => spec.fields.some((item) => item.name === field.name && item.role === field.role)),
    )
    .map((field) =>
      field.additive &&
      !found.every((spec) => spec.fields.some((item) => item.name === field.name && item.additive === true))
        ? { ...field, additive: undefined }
        : field,
    )
  return { component, fields, shape }
}

/** 能换成的组件，绑好属性的整份。 */
function swaps(
  target: Target,
  definition: AnalysisDefinition,
  label: (field: DatasetField) => string,
): Map<string, AnalysisComponent> {
  const { component } = target
  const roles = rolesOf(target.fields)
  const bind: Bind = { rows: component.rows, title: definition.title, label }
  const filtered = FILTERS.some((name) => component[name] !== undefined)
  const out = new Map<string, AnalysisComponent>()
  for (const [name, binder] of Object.entries(BINDERS)) {
    if (filtered && !FILTER_TARGETS.has(name)) continue
    const bound = binder(roles, bind)
    if (!bound) continue
    const carried = Object.fromEntries(
      (CARRY[name] ?? []).flatMap((prop) => (component[prop] !== undefined ? [[prop, component[prop]]] : [])),
    )
    // 绑出来的属性盖过带过来的（如 GroupedList 的 groupBy 是它自己的分组字段）。
    out.set(name, { ...carried, ...bound, id: component.id, component: name })
  }
  return out
}

export type ViewOptions = {
  /** 字段在界面上叫什么（按语言翻译过的）；不给用数据集说明里的列名。 */
  label?: (field: DatasetField) => string
}

const defaultLabel = (field: DatasetField): string => field.label

type Plan = { target: Target; swaps: Map<string, AnalysisComponent>; names: string[] }

/** 候选的整份计划：原来的组件，加上能换成的（带绑好的属性）与它们的次序；没有切换是 null。 */
function planOf(definition: AnalysisDefinition, source: ViewSource, options: ViewOptions): Plan | null {
  const target = targetOf(definition, source)
  if (!target) return null
  const built = swaps(target, definition, options.label ?? defaultLabel)
  const drawable = viewsFor(target.shape)
  const intended = (definition.intent ? INTENT_VIEWS[definition.intent] : []).filter((name) => drawable.includes(name))
  const current = target.component.component
  const names = [...new Set([...intended, ...drawable])].filter((name) => name !== current && built.has(name))
  return names.length > 0 ? { target, swaps: built, names } : null
}

/**
 * 这份工具能换成哪些组件：第一项永远是原来的（默认），后面先列 INTENT_VIEWS[意图] 里同时能画这种形状的，再列 viewsFor(形状) 里剩下的，
 * 都是字段角色绑得上的。没有切换（不止一个数据组件、rows 不是单次 query、没有候选）返回空。
 */
export function viewCandidates(
  definition: AnalysisDefinition,
  source: ViewSource,
  options: ViewOptions = {},
): string[] {
  const plan = planOf(definition, source, options)
  return plan ? [plan.target.component.component, ...plan.names] : []
}

/**
 * 按选的组件换掉那个数据组件，别的原样（id 不变，root、子组件引用都还对）。view 没选、是原来的、不在候选里（换过工具、数据集换了形状）
 * 都原样返回同一个定义对象：面板按引用判断要不要重建。
 */
export function applyView(
  definition: AnalysisDefinition,
  view: string | undefined,
  source: ViewSource,
  options: ViewOptions = {},
): AnalysisDefinition {
  if (!view) return definition
  const plan = planOf(definition, source, options)
  const replacement = plan?.names.includes(view) ? plan.swaps.get(view) : undefined
  return plan && replacement
    ? {
        ...definition,
        components: definition.components.map((item) => (item === plan.target.component ? replacement : item)),
      }
    : definition
}
