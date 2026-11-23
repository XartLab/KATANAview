// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450，决策记录 0030 第 3 条）：一份 YAML 描述一个连接，把上游的 HTTP 接口映射到标准数据集（market wire 的 CN_DATASETS）。
// 照 TSP 的自定义数据源（shy3130/tick-stock-panel，MIT，docs/custom-data-source.md，2026-10-23 读）：键名沿用它的 response_path、field_map、rpm、timeout，
// field_map 也是「上游字段 → 标准字段」。和它不同的两处：
// - 单位、时间、代码的写法一律在 formats 里明说，不按数值猜（TSP 只对百分比要求声明，没写时按截面中位数猜，我们不猜）；
// - 能映射的是标准数据集（不是 TSP 的日 K、实时行情那几类），所以哪些字段必填、要什么写法，从标准定义的字段推出来。
// 校验的结果是带路径的问题清单（code + 路径），界面按 code 翻成文字；配置能用之前必须一项问题都没有。

import { CN_DATASETS } from '@katanaview/market/wire/cn/datasets'
import { type DatasetDefinition, type DatasetField } from '@katanaview/market/wire/dataset'
import { parseDocument } from 'yaml'
import { z } from 'zod'

/** 各种单位上游可能怎么写：标准单位 → 允许的写法（换算在 mapping.ts）。 */
export const UNIT_FORMATS: Readonly<Record<string, readonly string[]>> = {
  /** 3.66 表示 3.66%（percent），或 0.0366（fraction）。 */
  '%': ['percent', 'fraction'],
  /** 元、万元、亿元。 */
  CNY: ['CNY', '10kCNY', '100mCNY'],
  /** 股、手（100 股）。 */
  shares: ['shares', 'lots'],
}

/** 时间上游可能怎么写：毫秒、秒、ISO 8601（要带时区）、北京时间的「YYYY-MM-DD HH:MM[:SS]」、日期（YYYY-MM-DD 或 YYYYMMDD，取那天 UTC 0 点，#193 的约定）。 */
export const TIME_FORMATS = ['epoch_ms', 'epoch_s', 'iso', 'beijing_datetime', 'date', 'compact_date'] as const

/** 代码上游可能怎么写：ref（600519.XSHG）、6 位代码（按板块规则认交易所，只认股票）、600519.SH、sh600519。 */
export const SYMBOL_FORMATS = ['ref', 'code', 'suffix', 'prefix'] as const

/** 日期参数怎么传给上游。 */
export const DATE_PARAM_FORMATS = ['date', 'compact_date'] as const

/** 这个字段要不要声明写法、可以是哪些写法；不用声明是 null。 */
export function formatsFor(field: DatasetField): readonly string[] | null {
  if (field.type === 'time') return TIME_FORMATS
  if (field.name === 'symbol') return SYMBOL_FORMATS
  if (field.unit) return UNIT_FORMATS[field.unit] ?? [field.unit]
  return null
}

const upstreamName = z.string().min(1).max(128)

const paramSchema = z.union([
  upstreamName,
  z.object({ name: upstreamName, format: z.string().min(1).max(32).optional() }).strict(),
])

const datasetSchema = z
  .object({
    url: z
      .string()
      .url()
      .max(2048)
      .refine((value) => /^https?:\/\//.test(value), { message: 'http or https only' }),
    method: z.enum(['GET', 'POST']).default('GET'),
    /** 标准参数 → 上游参数名（可带写法）；没写的照原名传。 */
    params: z.record(z.string(), paramSchema).default({}),
    /** 每次都带上的固定参数。 */
    query: z.record(z.string(), z.union([z.string().max(512), z.number()])).default({}),
    /** 响应里行数组在哪：点分路径（data.list）；空是响应本身就是数组。 */
    response_path: z.string().max(256).default(''),
    field_map: z.record(upstreamName, z.string().min(1).max(64)),
    /** 标准字段 → 上游的写法。 */
    formats: z.record(z.string(), z.string().min(1).max(32)).default({}),
    /** 每分钟最多几次（照 TSP 的 rpm）。 */
    rpm: z.number().int().min(1).max(6000).default(60),
    /** 超时（秒，照 TSP：默认 30，最多 300）。 */
    timeout: z.number().positive().max(300).default(30),
  })
  .strict()

const authSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }).strict(),
  z.object({ type: z.literal('bearer') }).strict(),
  z.object({ type: z.literal('header'), header: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('query'), param: z.string().min(1).max(64) }).strict(),
])

const configSchema = z
  .object({
    /** 连接的 id：小写字母开头，字母、数字、短横线。 */
    id: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
    name: z.string().min(1).max(64),
    note: z.string().max(500).optional(),
    auth: authSchema.default({ type: 'none' }),
    datasets: z
      .record(z.string(), datasetSchema)
      .refine((value) => Object.keys(value).length > 0, { message: 'no datasets' }),
  })
  .strict()

export type CustomSourceConfig = z.infer<typeof configSchema>
export type CustomDatasetConfig = z.infer<typeof datasetSchema>
export type CustomAuth = z.infer<typeof authSchema>

/** 配置里的一个问题：在哪（路径）、是哪一种、补充（字段名、zod 的原文）。 */
export type ConfigProblem = {
  path: readonly string[]
  code:
    | 'yaml'
    | 'schema'
    | 'unknown_dataset'
    | 'unknown_field'
    | 'duplicate_field'
    | 'missing_field'
    | 'missing_format'
    | 'bad_format'
    | 'unknown_param'
    /** id 被内置的数据源占了（sources.ts 存的时候查）。 */
    | 'reserved_id'
  detail?: string
}

export type ParsedConfig = { ok: true; config: CustomSourceConfig } | { ok: false; problems: ConfigProblem[] }

const definitionOf = (id: string): DatasetDefinition | undefined => CN_DATASETS.find((item) => item.id === id)

/** 标准参数的名字（定义的 params 是 zod object 时）。 */
const paramNames = (definition: DatasetDefinition): string[] =>
  definition.params instanceof z.ZodObject ? Object.keys(definition.params.shape) : []

/** 参数的写法：date 参数（交易日）、symbol 参数（代码）各有几种；别的参数原样传，不收写法。 */
const paramFormatsFor = (name: string): readonly string[] | null =>
  name === 'date' ? DATE_PARAM_FORMATS : name === 'symbol' ? SYMBOL_FORMATS : null

function checkDataset(id: string, dataset: CustomDatasetConfig): ConfigProblem[] {
  const base = ['datasets', id]
  const definition = definitionOf(id)
  if (!definition) return [{ path: base, code: 'unknown_dataset', detail: id }]
  const problems: ConfigProblem[] = []
  const fields = new Map(definition.fields.map((field) => [field.name, field]))
  const mapped = new Set<string>()
  for (const [upstream, target] of Object.entries(dataset.field_map)) {
    const path = [...base, 'field_map', upstream]
    if (!fields.has(target)) problems.push({ path, code: 'unknown_field', detail: target })
    else if (mapped.has(target)) problems.push({ path, code: 'duplicate_field', detail: target })
    mapped.add(target)
  }
  for (const field of definition.fields)
    if ((field.role === 'key' || field.role === 'time') && !mapped.has(field.name))
      problems.push({ path: [...base, 'field_map'], code: 'missing_field', detail: field.name })
  for (const target of mapped) {
    const field = fields.get(target)
    const allowed = field && formatsFor(field)
    if (!allowed) continue
    const given = dataset.formats[target]
    if (!given) problems.push({ path: [...base, 'formats'], code: 'missing_format', detail: target })
    else if (!allowed.includes(given))
      problems.push({ path: [...base, 'formats', target], code: 'bad_format', detail: allowed.join(', ') })
  }
  for (const target of Object.keys(dataset.formats))
    if (!mapped.has(target))
      problems.push({ path: [...base, 'formats', target], code: 'unknown_field', detail: target })
  const params = paramNames(definition)
  for (const [name, upstream] of Object.entries(dataset.params)) {
    const path = [...base, 'params', name]
    if (!params.includes(name)) {
      problems.push({ path, code: 'unknown_param', detail: name })
      continue
    }
    const allowed = paramFormatsFor(name)
    const format = typeof upstream === 'string' ? undefined : upstream.format
    if (format && (!allowed || !allowed.includes(format)))
      problems.push({ path: [...path, 'format'], code: 'bad_format', detail: (allowed ?? []).join(', ') })
  }
  return problems
}

/** YAML 原文 → 校验过的配置，或者问题清单。重复的键在 YAML 这一层就报（yaml 默认 uniqueKeys）。 */
export function parseConfig(text: string): ParsedConfig {
  const document = parseDocument(text)
  if (document.errors.length > 0)
    return { ok: false, problems: document.errors.map((error) => ({ path: [], code: 'yaml', detail: error.message })) }
  const parsed = configSchema.safeParse(document.toJS())
  if (!parsed.success)
    return {
      ok: false,
      problems: parsed.error.issues.map((issue) => ({
        path: issue.path.map(String),
        code: 'schema',
        detail: issue.message,
      })),
    }
  const problems = Object.entries(parsed.data.datasets).flatMap(([id, dataset]) => checkDataset(id, dataset))
  return problems.length > 0 ? { ok: false, problems } : { ok: true, config: parsed.data }
}

/** 这个连接的一个数据集对应的标准定义（配置校验过，一定有）。 */
export const standardOf = (id: string): DatasetDefinition => definitionOf(id)!
