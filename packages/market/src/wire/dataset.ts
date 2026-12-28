// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

// 数据集（决策记录 0030 第 3 条，#441）：数据源提供的一张能查的表。
// - 标准数据集的编号（如 cn.limitUp）、参数、字段与单位只在这里定义一处（DatasetDefinition），不属于某一家；
//   数据源只声明自己能提供哪些标准数据集（DatasetSpec，随 SourceInfo 推给前端），并负责把上游的字段、单位、日期、代码格式换成标准的。
// - 照 TSP 的能力路由矩阵（shy3130/tick-stock-panel，CONTRIBUTING.md，2026-10-21 读）：上层只认标准字段，缺什么明说，不静默换口径。
// - 取不到：数据源抛 WireError（source_error），reason 的代码写清是哪一种（protocol.ts 的 REASON_CODES），不回空表冒充（决策记录 0005）。
// 这个文件不引 protocol.ts（protocol.ts 引它的形状），所以只放形状与纯函数。

/** 字段的值是什么：文本、数值、时间（毫秒 epoch）、布尔。 */
export const FIELD_TYPES = ['text', 'number', 'time', 'boolean'] as const
/** 字段在表里的角色（视图按它挑列）：键、标签、时间、数值、百分比、类别。 */
export const FIELD_ROLES = ['key', 'label', 'time', 'value', 'percent', 'category'] as const

/**
 * 数据集的形状（决策记录 0058）：一行代表什么。视图按形状挂，不按功能挂：同一形状的数据集换着画，不为一个功能加一个组件。
 * 拆法照 Grafana 的 dataplane 契约：数据帧的类型分「数据的种类」与「格式」两层，种类有 timeseries、numeric、logs、heatmap
 * （grafana.com/developers/dataplane 首页，2026-11-21 读；各种类的 meta.type 字符串没逐页核对，待核对）。
 * 我们只留现有数据集用得上的四种，对应 numeric（按行的表）、timeseries、logs、heatmap：
 * - table：一行一个对象（品种、板块、席位、合约），列是它的属性；
 * - series：一行一个 x（时刻或日期），列是那一刻的读数；带键的是长表（一行一个键在一个 x 上，如分时）；
 * - event：一行一件发生过的事，按时刻读（快讯、公告、异动、经济日历）；
 * - matrix：一行一个对象，列是同一量在一串格子上的值（题材 × 最近几天），画成热力格。
 */
export const DATASET_SHAPES = ['table', 'series', 'event', 'matrix'] as const
export type DatasetShape = (typeof DATASET_SHAPES)[number]

const name = z.string().min(1).max(64)

const fieldSchema = z
  .object({
    name,
    /** 给人看的列名。 */
    label: z.string().min(1).max(100),
    type: z.enum(FIELD_TYPES),
    /**
     * 单位，必须写明、不猜（照 TSP 对百分比的要求）：如「元」「股」「%」（3.66 表示 3.66%）、「ratio」（0.0366 表示 3.66%）。
     * 没有单位的（代码、名称、类别）不写。
     */
    unit: z.string().min(1).max(32).optional(),
    role: z.enum(FIELD_ROLES),
    /**
     * 可相加（决策记录 0058）：这一列的值按行相加有意义，部分之和就是整体（成交额、市值、封单额、持仓量、资金流入流出）。
     * 价格、涨跌幅、比率、排名、次数、累计值、有正有负的净额不是。矩形树的大小只从可相加的字段里挑，字段角色（value、percent）区分不了这件事。
     * 只能写在数值、value 角色的字段上；可不写（不写 = 不知道或不能相加，不自动当成能相加）。
     */
    additive: z.literal(true).optional(),
  })
  .strict()
  .refine((field) => field.additive === undefined || (field.type === 'number' && field.role === 'value'), {
    message: 'additive is only allowed on a number field with role value',
    path: ['additive'],
  })
export type DatasetField = z.infer<typeof fieldSchema>

/** 把一个字段标成可相加（标准数据集里逐个字段用）。 */
export const additive = (field: DatasetField): DatasetField => ({ ...field, additive: true })

/** 刷新方式：推送（以后加订阅）、定时（每多少秒取一次）、只取一次。 */
const refreshSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('push') }).strict(),
  z.object({ kind: z.literal('interval'), seconds: z.number().int().positive() }).strict(),
  z.object({ kind: z.literal('once') }).strict(),
])
export type DatasetRefresh = z.infer<typeof refreshSchema>

/** 来源：提供方、是不是官方接口、一句说明（例如「东方财富公开接口，不是官方，随时可能改」）。 */
const originSchema = z
  .object({ provider: z.string().min(1).max(64), official: z.boolean(), note: z.string().max(500) })
  .strict()
export type DatasetOrigin = z.infer<typeof originSchema>

/** 数据集编号：点分的小驼峰（cn.limitUp）。 */
const datasetId = z
  .string()
  .max(64)
  .regex(/^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/)

/** 一个数据源能提供的一个数据集（线上的形状，随 SourceInfo 推给前端）。params 是参数的 JSON Schema，给界面与 Agent 看。 */
export const datasetSpecSchema = z
  .object({
    id: datasetId,
    name: z.string().min(1).max(100),
    params: z.record(z.string(), z.unknown()),
    fields: z.array(fieldSchema).min(1).max(64),
    /** 形状（0058）。标准数据集都写；按配置接的源、运行器给的表可以不写，前端当 table（任何表先能出一张表格，0030）。 */
    shape: z.enum(DATASET_SHAPES).optional(),
    refresh: refreshSchema,
    origin: originSchema,
  })
  .strict()
export type DatasetSpec = z.infer<typeof datasetSpecSchema>

/** 标准数据集的定义：编号、名字、参数（zod）、字段。数据源拿它加上自己的刷新方式与来源，生成能力声明里的那一项。 */
export type DatasetDefinition<Params extends z.ZodTypeAny = z.ZodTypeAny> = {
  id: string
  name: string
  params: Params
  fields: readonly DatasetField[]
  /** 标准数据集必须写形状（0058）。 */
  shape: DatasetShape
}

/** 没写形状的（按配置接的源、运行器）当表格。 */
export const shapeOfSpec = (spec: Pick<DatasetSpec, 'shape'>): DatasetShape => spec.shape ?? 'table'

/**
 * 形状对字段的最低要求（0058）：series 要有一个当 x 的字段（时间角色，或键），event 要有时间角色的字段，
 * matrix 要有键与至少两个数值格。不满足的返回原因（英文，给开发者看），满足的返回 null。
 */
export function shapeProblem(shape: DatasetShape, fields: readonly DatasetField[]): string | null {
  const has = (role: DatasetField['role']) => fields.some((field) => field.role === role)
  if (shape === 'series' && !has('time') && !has('key')) return 'series needs a time-role field or a key as its x'
  if (shape === 'event' && !has('time')) return 'event needs a time-role field'
  if (shape === 'matrix' && (!has('key') || fields.filter((field) => field.role === 'value').length < 2))
    return 'matrix needs a key and at least two value cells'
  return null
}

/** 标准定义 + 这个数据源的刷新方式与来源 → 能力声明里的一项（参数转成 JSON Schema）。 */
export function describeDataset(
  definition: DatasetDefinition,
  provided: { refresh: DatasetRefresh; origin: DatasetOrigin },
): DatasetSpec {
  // zod 4 自带转换（zod-to-json-schema 不认 zod 4 的 schema，会静默输出空 schema）。按 draft-07、取输入形状：
  // 带默认值的参数调用方可以不给，不进 required。
  const problem = shapeProblem(definition.shape, definition.fields)
  if (problem) throw new Error(`dataset ${definition.id}: shape ${definition.shape}: ${problem}`)
  const params = z.toJSONSchema(definition.params, { target: 'draft-07', io: 'input' }) as Record<string, unknown>
  delete params.$schema
  return datasetSpecSchema.parse({
    id: definition.id,
    name: definition.name,
    params,
    fields: definition.fields,
    shape: definition.shape,
    ...provided,
  })
}

/** 表里一格的值：文本、数值、时间（毫秒 epoch）、布尔；缺的是 null。 */
export type DatasetCell = string | number | boolean | null
export type DatasetRow = Record<string, DatasetCell>

/** 一次取数的结果：一张表加上它描述的是哪一刻、什么时候拿得到、实际用了哪个来源。 */
export type DatasetTable = {
  dataset: string
  /** 数据描述的是哪一刻（毫秒 epoch）：例如某个交易日收盘。 */
  asOf: number
  /** 什么时候拿得到（毫秒 epoch）：复盘时不把收盘后才有的数当成盘前就有。 */
  availableAt: number
  /**
   * 实际用了哪个来源：主源，或者备源（写明口径差在哪）。incomplete：这张表不全时写为什么（例如翻页到上限还没收全，#630），
   * 不静默截断；全了不写。
   */
  source: ({ provider: string; fallback: false } | { provider: string; fallback: true; difference: string }) & {
    incomplete?: string
  }
  rows: DatasetRow[]
}
