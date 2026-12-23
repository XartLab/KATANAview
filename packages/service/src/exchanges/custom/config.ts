// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450，决策记录 0030 第 3 条；v2 见 #2258、决策记录 0044 的「用户源」一节）：一份 YAML 描述一个连接，把上游的 HTTP 接口映射到标准：
// - datasets：标准表格数据集（market wire 里全部，datasets.ts），走 query；
// - records：0044 的记录型 schema（ohlcv-*、trades、mbp-1、definition、statistics、x-liquidation，records.ts），走 request，可再配 poll 实现 subscribe。
// v2 的请求形状照 Airbyte 低代码 connector（docs.airbyte.com 的 YAML 组件页，2026-11-21 读）：requester（url、method、params、auth）、
// record_selector（response_path）、paginator、partition（一次请求一个品种）；时间窗用标准参数 start、end、limit。
// 照 TSP 的自定义数据源（shy3130/tick-stock-panel，MIT，docs/custom-data-source.md，2026-10-23 读）：键名沿用它的 response_path、field_map、rpm、timeout，
// field_map 也是「上游字段 → 标准字段」。和它不同的两处：
// - 单位、时间、代码的写法一律在 formats 里明说，不按数值猜（TSP 只对百分比要求声明，没写时按截面中位数猜，我们不猜）；
// - 能映射的是标准数据集（不是 TSP 的日 K、实时行情那几类），所以哪些字段必填、要什么写法，从标准定义的字段推出来。
// 校验的结果是带路径的问题清单（code + 路径），界面按 code 翻成文字；配置能用之前必须一项问题都没有。

import { ASSET_CLASSES, isOhlcvSchema, type SchemaName } from '@katanaview/market/wire/standard/records'
import { venueCodeSchema, VENUES } from '@katanaview/market/wire/standard/venue'
import {
  FIELD_ROLES,
  FIELD_TYPES,
  shapeProblem,
  type DatasetDefinition,
  type DatasetField,
} from '@katanaview/market/wire/dataset'
import { parseDocument } from 'yaml'
import { z } from 'zod'
import { definitionOf, isCnDataset } from './datasets.ts'
import { FILE_EXTENSIONS, hasFileExtension, localDirPolicy, unsafeDir, type FileFormat } from './file-access.ts'
import {
  RECORD_FIELDS,
  RECORD_TIME_FORMATS,
  fieldSpecOf,
  isConfigurableSchema,
  recordFormatsFor,
  type ConfigurableSchema,
} from './records.ts'
import { blockedTarget } from './url-guard.ts'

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
export const TIME_FORMATS = [
  'epoch_ms',
  'epoch_s',
  'epoch_us',
  'epoch_ns',
  'iso',
  'beijing_datetime',
  'date',
  'compact_date',
] as const

/**
 * 代码上游可能怎么写：ref（600519.XSHG）、6 位代码（按板块规则认交易所，只认股票）、600519.SH、sh600519；
 * as_is（上游的值原样就是我们的代码，场所用配置里的 venue）、template:…（见 TEMPLATE_PREFIX）。
 */
export const SYMBOL_FORMATS = ['ref', 'code', 'suffix', 'prefix', 'as_is'] as const

/** 日期参数怎么传给上游。 */
export const DATE_PARAM_FORMATS = ['date', 'compact_date'] as const

/**
 * 代码的模板写法 `template:<文字>`，文字里的 {名字} 是占位：
 * - 写给上游（partition、symbol 参数）：{code} {venue} {ref} {base} {quote}，base、quote 取自配置的 instruments；
 * - 读上游的行（symbol 字段）：{名字} 是上游这一行的字段（可以是点分路径），拼出来的是我们的代码，场所用配置里的 venue。
 */
export const TEMPLATE_PREFIX = 'template:'
export const WRITE_TEMPLATE_FIELDS = ['code', 'venue', 'ref', 'base', 'quote'] as const

export const templateNames = (format: string): string[] =>
  [...format.slice(TEMPLATE_PREFIX.length).matchAll(/\{([^{}]*)\}/g)].map((match) => match[1])

/** 模板写法的形状对不对（有占位、占位名不空）；写给上游的还要占位名在 WRITE_TEMPLATE_FIELDS 里。 */
export function validTemplate(format: string, direction: 'read' | 'write'): boolean {
  if (!format.startsWith(TEMPLATE_PREFIX)) return false
  const names = templateNames(format)
  if (names.length === 0 || names.some((name) => name === '')) return false
  const body = format.slice(TEMPLATE_PREFIX.length).replace(/\{[^{}]*\}/g, '')
  if (/[{}]/.test(body)) return false
  return direction === 'read' || names.every((name) => (WRITE_TEMPLATE_FIELDS as readonly string[]).includes(name))
}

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
  z
    .object({
      name: upstreamName,
      format: z.string().min(1).max(128).optional(),
      /** 标准值 → 上游的值（如 period 的 H1 写成 1h）；没列出的值原样传。 */
      values: z.record(z.string(), z.string().max(64)).optional(),
    })
    .strict(),
])

const httpUrl = z
  .string()
  .url()
  .max(2048)
  .refine((value) => /^https?:\/\//.test(value), { message: 'http or https only' })

/** 请求这一半，表格数据集与记录的 history 共用：requester + record_selector + 限频。 */
const requestShape = {
  url: httpUrl,
  method: z.enum(['GET', 'POST']).default('GET'),
  /** 标准参数 → 上游参数名（可带写法）；没写的照原名传。 */
  params: z.record(z.string(), paramSchema).default({}),
  /** 每次都带上的固定参数。 */
  query: z.record(z.string(), z.union([z.string().max(512), z.number()])).default({}),
  /** 响应里行数组在哪：点分路径（data.list，数组下标也是一段）；空是响应本身就是数组。 */
  response_path: z.string().max(256).default(''),
  field_map: z.record(upstreamName, z.string().min(1).max(64)),
  /** 标准字段 → 上游的写法。 */
  formats: z.record(z.string(), z.string().min(1).max(128)).default({}),
  /**
   * 每分钟最多几次（照 TSP 的 rpm）。上限 6000 取的是币安现货每分钟的权重上限（binance/endpoints.ts 的 DEFAULT_WEIGHT_LIMIT，2026-10-17 在真接口上量到的）：
   * 已接的上游里给得最宽的，一次请求至少占 1 个权重，再高在这类上游上只会被限频或封 IP。
   */
  rpm: z.number().int().min(1).max(6000).default(60),
  /** 超时（秒，照 TSP：默认 30，最多 300）。 */
  timeout: z.number().positive().max(300).default(30),
}

const datasetSchema = z.object(requestShape).strict()

const paginatorSchema = z.discriminatedUnion('type', [
  /** 响应里给下一页的游标：next_path 是它在响应里的位置，param 是把它传回去的上游参数；没有游标（空、缺）就是最后一页。 */
  z
    .object({
      type: z.literal('cursor'),
      param: upstreamName,
      next_path: z.string().min(1).max(256),
      page_size: z.number().int().positive().optional(),
    })
    .strict(),
  /** 页码：param 是页码参数，first 是第一页的页码；一页不满 page_size 就是最后一页。 */
  z
    .object({
      type: z.literal('page'),
      param: upstreamName,
      first: z.number().int().min(0).default(1),
      page_size: z.number().int().positive(),
    })
    .strict(),
  /** 偏移：param 是偏移参数，每页加 page_size；一页不满就是最后一页。 */
  z.object({ type: z.literal('offset'), param: upstreamName, page_size: z.number().int().positive() }).strict(),
  /** 按时间：下一页从上一页最后一条的时间起（上游的 start 一般是闭区间，重复的那条框架去掉）；一页不满就是最后一页。 */
  z.object({ type: z.literal('time'), page_size: z.number().int().positive() }).strict(),
])

const partitionSchema = z
  .object({
    /** 载着品种的上游参数名；不写就必须在 url 里写 {symbol}。 */
    param: upstreamName.optional(),
    /** 我们的品种怎么写给上游：as_is（代码）、code、ref、suffix、prefix 或 template:…（占位见 TEMPLATE_PREFIX）。 */
    format: z.string().min(1).max(128).default('as_is'),
  })
  .strict()

const historySchema = z
  .object({
    ...requestShape,
    partition: partitionSchema.default({ format: 'as_is' }),
    paginator: paginatorSchema.optional(),
    /**
     * 没有 paginator 时必须写：上游一次最多给多少条（单页上限，照上游文档写）。一次 request 只发一次请求，
     * 返回条数到了这个数就说明窗口里可能还有，报 truncated，不拿部分结果冒充完整。
     */
    single_page: z.object({ max_records: z.number().int().positive() }).strict().optional(),
    /**
     * 只在 single_page 时有意义：上游的 limit 给的是时间窗里最早的 N 条（earliest，0044 的语义，不写就是它）还是最近的 N 条（latest）。
     * latest 的上游给不了「最早的 limit 条」，所以只有上游给的条数不到 max_records、或页里已有早于 start 的记录才算取全。
     */
    limit_order: z.enum(['earliest', 'latest']).optional(),
    /** 上游不给、标准要的字段的固定值（如 definition 的 currency）。 */
    constants: z.record(z.string(), z.union([z.string().max(128), z.number(), z.boolean()])).default({}),
  })
  .strict()
export type CustomHistoryConfig = z.infer<typeof historySchema>

/**
 * 实时 v1 = 声明式轮询（决策记录 0044 的「用户源」一节）：每 interval 秒重新取 history，只推新的与变了的。
 * lookback 是第一次与每次轮询往回看多久（秒），要盖得住两次轮询之间可能新出的记录。
 * interval 的下限是推导的临时值（checkRecord）：不短于 history 限频的最小间隔 gapMsOf(rpm)，短了每次轮询都只是在限频队列里排队，名义间隔是假的；
 * 合理的下限待测（#2259）。lookback 不许短于 interval（推导：短了两次轮询之间有一段取不到）。
 */
const pollSchema = z
  .object({ interval: z.number().positive().max(86_400), lookback: z.number().positive().max(86_400) })
  .strict()

/** 准入（0044 的一致性套件）要问的窗口：套件拿它去问用户的源；每个声明的 schema 都要有。 */
const probeSchema = z
  .object({
    /** 品种的代码（instruments 里有的）。 */
    instrument: z.string().min(1).max(64),
    start: z.string().min(1).max(40),
    end: z.string().min(1).max(40),
    min_records: z.number().int().positive().default(1),
  })
  .strict()

export const FILE_FORMATS = ['dbn', 'parquet', 'csv'] as const satisfies readonly FileFormat[]

/** csv 能用的分隔符：逗号（RFC 4180）、分号（逗号作小数点的地区的表格软件导出的）、制表符（TSV）、竖线。只收这几种，不拿任意字符把别的文本切成表。 */
export const CSV_DELIMITERS = [',', ';', '\t', '|'] as const

/**
 * 本地文件（#2258 第 5 步）：目录是配置顶层的 dir，path 是它下面的相对路径模板，{code} 换成品种的代码。
 * dbn 的记录布局是固定的（字段与写法不用声明）；parquet 与 csv 的列照 history 同一套 field_map、formats、constants 映射。
 */
const fileSchema = z
  .object({
    format: z.enum(FILE_FORMATS),
    path: z.string().min(1).max(256),
    /** csv 的分隔符（CSV_DELIMITERS 之一），默认逗号。 */
    delimiter: z.enum(CSV_DELIMITERS).optional(),
    field_map: z.record(upstreamName, z.string().min(1).max(64)).default({}),
    formats: z.record(z.string(), z.string().min(1).max(128)).default({}),
    constants: z.record(z.string(), z.union([z.string().max(128), z.number(), z.boolean()])).default({}),
  })
  .strict()
export type CustomFileConfig = z.infer<typeof fileSchema>

const recordSchemaConfig = z
  .object({
    history: historySchema.optional(),
    file: fileSchema.optional(),
    poll: pollSchema.optional(),
    probe: probeSchema,
  })
  .strict()
export type CustomRecordConfig = z.infer<typeof recordSchemaConfig>

const instrumentSchema = z
  .object({
    /** 品种的代码（我们的，不含场所）；「代码.场所」是品种 id。 */
    code: z.string().min(1).max(64).regex(/^\S+$/),
    base: z.string().min(1).max(32),
    quote: z.string().min(1).max(16),
    /** 最小价位：目录里要给，不从价格猜。 */
    tick: z.number().positive().finite(),
    precision: z.number().int().min(0).max(9).optional(),
    name: z.string().min(1).max(100).optional(),
    product: z.enum(['spot', 'perp', 'future', 'option']).default('spot'),
    category: z.enum(ASSET_CLASSES).default('crypto'),
  })
  .strict()
export type CustomInstrument = z.infer<typeof instrumentSchema>

const authSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }).strict(),
  z.object({ type: z.literal('bearer') }).strict(),
  z.object({ type: z.literal('header'), header: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('query'), param: z.string().min(1).max(64) }).strict(),
])

/**
 * 自定义扩展表（#3034，TSP X03 的「扩展数据」）：不映射到标准数据集，自己建一张表，编号 ext.<连接>.<表名>（tables.ts 的 tableDatasetId）。
 * 照 TSP 的 CreateExtReq（shy3130/tick-stock-panel backend/app/services/ext_data_schema.py，提交 2eb4920c，2026-12-23 读）：
 * 一张表有中文名、字段、market_level（没有代码列、一个交易日一行）；TSP 的 mode（snapshot / timeseries）对应我们的 shape（table / series），另加 event。
 * 跟 TSP 不同：TSP 的 FieldDef 只有 dtype（string/int/float/bool），百分比靠猜，代码靠 symbol_map 一种方法；
 * 这里每列都写 type、role、unit，数值列必须写单位，代码与单位的上游写法照 formats 明说（checkTable）。
 * 只做按需取数（跟 datasets 同一套 requester），不做定时拉取入库（X08 不做，用户 2026-11-21 定）；matrix 形状不开（票里定的）。
 */
export const TABLE_SHAPES = ['table', 'series', 'event'] as const

/** 表名与字段名：小驼峰（编号 ext.<连接>.<表名> 要过 wire 的 datasetId 正则）。表名最长 24 个字：编号上限 64，ext. 与连接 id（最长 32）占去 37。 */
const TABLE_NAME = /^[a-z][A-Za-z0-9]{0,23}$/
const tableFieldSchema = z
  .object({
    name: z.string().regex(/^[a-z][A-Za-z0-9_]{0,63}$/),
    label: z.string().min(1).max(100),
    type: z.enum(FIELD_TYPES),
    role: z.enum(FIELD_ROLES),
    unit: z.string().min(1).max(32).optional(),
  })
  .strict()

const tableSchema = z
  .object({
    /** 给人看的表名（中文名）。 */
    name: z.string().min(1).max(100),
    shape: z.enum(TABLE_SHAPES).default('table'),
    /** 市场级的表（照 TSP 的 market_level）：没有代码列，一个交易日一行（择时、情绪这类）。 */
    market_level: z.boolean().default(false),
    fields: z.array(tableFieldSchema).min(1).max(64),
    ...requestShape,
  })
  .strict()
export type CustomTableConfig = z.infer<typeof tableSchema>
export type CustomTableField = z.infer<typeof tableFieldSchema>

/** 扩展表能收的参数（都可不写）：交易日、品种（市场级的表没有）、序列的起止日。 */
export const TABLE_PARAMS = ['date', 'symbol', 'startDate', 'endDate'] as const
export const tableParamNames = (table: Pick<CustomTableConfig, 'market_level'>): string[] =>
  TABLE_PARAMS.filter((name) => !(table.market_level && name === 'symbol'))

/** 代码列：文本、角色是键的字段（一张表最多一个）。清洗把它统一成「代码.场所」。 */
export const isCodeField = (field: Pick<CustomTableField, 'type' | 'role'>) =>
  field.type === 'text' && field.role === 'key'

const configSchema = z
  .object({
    /** 连接的 id：小写字母开头，字母、数字、短横线。 */
    id: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
    name: z.string().min(1).max(64),
    note: z.string().max(500).optional(),
    auth: authSchema.default({ type: 'none' }),
    /** 这个源供数的场所：内置的，或用户登记的（venues.ts）。cn.* 数据集不写时是沪、深、北；记录型 schema 与别的数据集必须写。 */
    venue: venueCodeSchema.optional(),
    /** 本地文件源的目录（绝对路径）：records 里写了 file 的才要；只读这个目录下的文件。 */
    dir: z.string().min(1).max(512).optional(),
    /** 这个源提供的品种：图表的品种目录，也是代码模板里 {base}、{quote} 的来源。 */
    instruments: z.array(instrumentSchema).max(5000).default([]),
    datasets: z.record(z.string(), datasetSchema).default({}),
    records: z.record(z.string(), recordSchemaConfig).default({}),
    tables: z.record(z.string(), tableSchema).default({}),
  })
  .strict()
  .refine(
    (value) =>
      Object.keys(value.datasets).length + Object.keys(value.records).length + Object.keys(value.tables).length > 0,
    { message: 'no datasets, records or tables' },
  )

export type CustomSourceConfig = z.infer<typeof configSchema>
export type CustomDatasetConfig = z.infer<typeof datasetSchema>
export type CustomAuth = z.infer<typeof authSchema>

/** 限频的最小间隔（毫秒）：每分钟 rpm 次，按毫秒向上取整（query.ts 的请求口照这个排队）。 */
export const gapMsOf = (rpm: number) => Math.ceil(60_000 / rpm)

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
    /** records 里的 schema 这一版不能按配置接。 */
    | 'unsupported_schema'
    | 'missing_venue'
    | 'unknown_venue'
    | 'missing_instruments'
    | 'unknown_instrument'
    | 'missing_partition'
    /** history 没配 paginator 也没声明 single_page：上游一页装不下窗口时会悄悄截断。 */
    | 'missing_paging'
    /** paginator 与 single_page 同时写了。 */
    | 'paging_conflict'
    /** limit_order 配在没有 single_page 的 history 上。 */
    | 'bad_limit_order'
    /** K 线 history 的 single_page.max_records 太小（detail 是最小值），扣掉留的余量后一根也取不出来。 */
    | 'single_page_too_small'
    /** 本地文件源的 dir 不能给：detail 是 file-access.ts 的 UnsafeDir（relative、root、home、home_parent、app_data、system、hidden）。 */
    | 'unsafe_dir'
    /** file.path 的扩展名对不上 format（detail 是这个格式认的扩展名，逗号隔开）。 */
    | 'bad_extension'
    /** url 指向不连的地址（链路本地、云主机元数据；detail 是那个地址，url-guard.ts）。 */
    | 'unsafe_url'
    /** poll.interval 比 history 限频的最小间隔还短（detail 是下限，秒）。 */
    | 'poll_too_fast'
    | 'bad_template'
    | 'missing_history'
    /** history 与 file 只能写一个、poll 要配 history、file 要配 dir、file 的 path 要安全。 */
    | 'bad_source'
    | 'bad_probe'
    /** 登记前的一致性准入没过（detail 写规则、哪一行、哪里不对）。 */
    | 'admission'
    /** 扩展表的表名不对（小驼峰、最长 24 个字），或拼出来的编号过不了 datasetId（detail 是拼出来的编号）。 */
    | 'bad_table_name'
    /** 扩展表的数值列没写单位（detail 是字段名）：单位必须写明，不猜。 */
    | 'missing_unit'
    /** 单位只能写在数值列上（detail 是字段名）。 */
    | 'bad_unit'
    /** 扩展表的形状对字段的最低要求没满足（detail 是 wire 的 shapeProblem 原因）。 */
    | 'bad_shape'
    /** 不是市场级的表要有一个代码列（文本、角色 key），市场级的表不能有（detail 是原因）。 */
    | 'bad_code_column'
    /**
     * 扩展表的编号跟别的连接的撞了（detail 是「编号 撞上的连接 id」）：连接 id 转小驼峰不是一一对应（a1 与 a-1 都成 a1），
     * sources.ts 存的时候查（#3037 Codex 审查 P2）。
     */
    | 'table_id_taken'
  detail?: string
}

export type ParsedConfig = { ok: true; config: CustomSourceConfig } | { ok: false; problems: ConfigProblem[] }

export type ParseOptions = {
  /** 用户登记过的场所（venues.ts）；内置的场所不用列。 */
  venues?: readonly string[]
  /** 不许当本地文件源 dir 的目录（本服务的数据目录），它本身、里面、上级都不行（file-access.ts）。 */
  protectedDirs?: readonly string[]
}

/** 标准参数的名字（定义的 params 是 zod object 时）。 */
const paramNames = (definition: DatasetDefinition): string[] =>
  definition.params instanceof z.ZodObject ? Object.keys(definition.params.shape) : []

/** 参数的写法：date 参数（交易日）、symbol 参数（代码）、时间窗的参数各有几种；别的参数原样传，不收写法。 */
const paramFormatsFor = (name: string): readonly string[] | null =>
  name === 'date' || name === 'startDate' || name === 'endDate'
    ? DATE_PARAM_FORMATS
    : name === 'symbol'
      ? SYMBOL_FORMATS
      : name === 'from' || name === 'to' || name === 'start' || name === 'end'
        ? RECORD_TIME_FORMATS
        : null

const formatAllowed = (allowed: readonly string[], given: string, direction: 'read' | 'write'): boolean =>
  allowed.includes(given) || (allowed.includes('as_is') && validTemplate(given, direction))

const KNOWN_VENUES: readonly string[] = VENUES.map((venue) => venue.code)

function checkParams(
  base: readonly string[],
  params: CustomDatasetConfig['params'],
  names: readonly string[],
): ConfigProblem[] {
  const problems: ConfigProblem[] = []
  for (const [name, upstream] of Object.entries(params)) {
    const path = [...base, 'params', name]
    if (!names.includes(name)) {
      problems.push({ path, code: 'unknown_param', detail: name })
      continue
    }
    const allowed = paramFormatsFor(name)
    const format = typeof upstream === 'string' ? undefined : upstream.format
    if (format && (!allowed || !formatAllowed(allowed, format, 'write')))
      problems.push({ path: [...path, 'format'], code: 'bad_format', detail: (allowed ?? []).join(', ') })
  }
  return problems
}

function checkDataset(id: string, dataset: CustomDatasetConfig, venue: string | undefined): ConfigProblem[] {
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
    else if (!formatAllowed(allowed, given, 'read'))
      problems.push({ path: [...base, 'formats', target], code: 'bad_format', detail: allowed.join(', ') })
    else if (
      field.name === 'symbol' &&
      given !== 'ref' &&
      given !== 'suffix' &&
      given !== 'prefix' &&
      given !== 'code' &&
      !venue
    )
      // as_is 与模板拼出来的只是代码，场所要配置给。
      problems.push({ path: [...base, 'formats', target], code: 'missing_venue', detail: given })
  }
  for (const target of Object.keys(dataset.formats))
    if (!mapped.has(target))
      problems.push({ path: [...base, 'formats', target], code: 'unknown_field', detail: target })
  problems.push(...checkParams(base, dataset.params, paramNames(definition)))
  return problems
}

/** wire 的 datasetId 正则（packages/market/src/wire/dataset.ts，那里没导出）：点分的小驼峰，最长 64。 */
const DATASET_ID = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/

/** 扩展表的编号：ext.<连接 id 的小驼峰写法>.<表名>（连接 id 的短横线去掉、后一个字母大写：my-feed → myFeed）。 */
export const tableDatasetId = (connection: string, table: string): string =>
  `ext.${connection.replace(/-+([a-z0-9])/g, (_, next: string) => next.toUpperCase())}.${table}`

/**
 * 扩展表的代码列只收这几种严格写法：清洗后一定是 A 股的「代码.场所」（6 位数字加 XSHG / XSHE / BJSE），认不出的行丢掉。
 * as_is 与模板不收：它们把上游的任意文字原样拼成代码，前端的 agent-trust.ts 按「只有代码列与数值」把表判成平台数据，
 * 靠的就是代码列里不会有上游写的文字（#3037 Codex 审查 P1）。要放开这两种写法，先改那边的判定。
 */
export const TABLE_SYMBOL_FORMATS = ['ref', 'code', 'suffix', 'prefix'] as const

function checkTable(name: string, table: CustomTableConfig, config: CustomSourceConfig): ConfigProblem[] {
  const base = ['tables', name]
  const problems: ConfigProblem[] = []
  const id = tableDatasetId(config.id, name)
  if (!TABLE_NAME.test(name)) problems.push({ path: base, code: 'bad_table_name', detail: name })
  else if (id.length > 64 || !DATASET_ID.test(id)) problems.push({ path: base, code: 'bad_table_name', detail: id })
  const fields = new Map<string, CustomTableField>()
  table.fields.forEach((field, index) => {
    const path = [...base, 'fields', String(index)]
    if (fields.has(field.name)) problems.push({ path, code: 'duplicate_field', detail: field.name })
    fields.set(field.name, field)
    if (field.type === 'number' && !field.unit) problems.push({ path, code: 'missing_unit', detail: field.name })
    if (field.type !== 'number' && field.unit) problems.push({ path, code: 'bad_unit', detail: field.name })
  })
  const codes = table.fields.filter(isCodeField)
  if (table.market_level && codes.length > 0)
    problems.push({ path: [...base, 'fields'], code: 'bad_code_column', detail: 'market_level' })
  if (!table.market_level && codes.length !== 1)
    problems.push({ path: [...base, 'fields'], code: 'bad_code_column', detail: codes.length === 0 ? 'none' : 'many' })
  if (table.market_level && !table.fields.some((field) => field.role === 'time'))
    problems.push({ path: [...base, 'fields'], code: 'bad_shape', detail: 'market_level needs a time-role field' })
  const shape = shapeProblem(table.shape, table.fields)
  if (shape) problems.push({ path: [...base, 'shape'], code: 'bad_shape', detail: shape })
  const mapped = new Set<string>()
  for (const [upstream, target] of Object.entries(table.field_map)) {
    const path = [...base, 'field_map', upstream]
    if (!fields.has(target)) problems.push({ path, code: 'unknown_field', detail: target })
    else if (mapped.has(target)) problems.push({ path, code: 'duplicate_field', detail: target })
    mapped.add(target)
  }
  // 自己声明的列都要对上一个上游字段：没对上的列永远是空的，多半是写漏了。
  for (const field of table.fields)
    if (!mapped.has(field.name))
      problems.push({ path: [...base, 'field_map'], code: 'missing_field', detail: field.name })
  for (const field of table.fields) {
    if (!mapped.has(field.name)) continue
    // 要写法的：时间、代码列、能换算的单位（%、元、股）。别的单位写在字段上就是声明，值原样收。
    const allowed: readonly string[] | null =
      field.type === 'time'
        ? TIME_FORMATS
        : isCodeField(field)
          ? TABLE_SYMBOL_FORMATS
          : field.unit && UNIT_FORMATS[field.unit]
            ? UNIT_FORMATS[field.unit]
            : null
    const given = table.formats[field.name]
    if (!allowed) {
      if (given) problems.push({ path: [...base, 'formats', field.name], code: 'bad_format', detail: '' })
      continue
    }
    if (!given) problems.push({ path: [...base, 'formats'], code: 'missing_format', detail: field.name })
    else if (!allowed.includes(given))
      problems.push({ path: [...base, 'formats', field.name], code: 'bad_format', detail: allowed.join(', ') })
  }
  for (const target of Object.keys(table.formats))
    if (!fields.has(target))
      problems.push({ path: [...base, 'formats', target], code: 'unknown_field', detail: target })
  problems.push(...checkParams(base, table.params, tableParamNames(table)))
  return problems
}

const CODE_ONLY_WRITE = new Set(['as_is', 'code', 'ref', 'suffix', 'prefix'])

const SAFE_FILE_PATH = /^[A-Za-z0-9._{}/-]+$/
const FILE_SCHEMAS: ReadonlySet<string> = new Set(['ohlcv-1s', 'ohlcv-1m', 'ohlcv-1h', 'ohlcv-1d', 'trades', 'mbp-1'])

function checkRecord(schema: string, record: CustomRecordConfig, config: CustomSourceConfig): ConfigProblem[] {
  const base = ['records', schema]
  if (!isConfigurableSchema(schema)) return [{ path: base, code: 'unsupported_schema', detail: schema }]
  const problems: ConfigProblem[] = []
  const { history, file } = record
  if (!history && !file) return [{ path: base, code: 'missing_history', detail: schema }]
  if (history && file) return [{ path: base, code: 'bad_source', detail: 'history + file' }]
  if (record.poll && !history)
    problems.push({ path: [...base, 'poll'], code: 'bad_source', detail: 'poll needs history' })
  // lookback 比 interval 短，两次轮询之间新出的记录有一段谁也取不到，悄悄丢了；推导出的下限，不是测量值。
  if (record.poll && record.poll.lookback < record.poll.interval)
    problems.push({ path: [...base, 'poll', 'lookback'], code: 'bad_source', detail: 'lookback < interval' })
  // 轮询的计时器按毫秒取整（source.ts 的 clock.every），每次轮询是一次 history 请求、过 rpm 的限频：间隔短于限频的最小间隔，
  // 轮询只会在限频队列里排队（0.0001 秒还会取整成 0、计时器空转）。推导出的临时下限，合理值待测（#2259）。
  if (record.poll && history && Math.round(record.poll.interval * 1000) < gapMsOf(history.rpm))
    problems.push({
      path: [...base, 'poll', 'interval'],
      code: 'poll_too_fast',
      detail: String(gapMsOf(history.rpm) / 1000),
    })
  const where = history ? 'history' : 'file'
  const mapping = (history ?? file)!
  const fixedLayout = file?.format === 'dbn'
  if (file) {
    if (!config.dir) problems.push({ path: ['dir'], code: 'bad_source', detail: 'file needs dir' })
    if (
      !SAFE_FILE_PATH.test(file.path) ||
      file.path.startsWith('/') ||
      // 点开头的一段（.. 与 .ssh 这类隐藏目录）都不许，读的时候解开链接后再判一遍（files.ts）
      file.path.split('/').some((part) => part === '' || part.startsWith('.')) ||
      !file.path.includes('{code}') ||
      file.path.replaceAll('{code}', '').includes('{')
    )
      problems.push({ path: [...base, 'file', 'path'], code: 'bad_template', detail: file.path })
    else if (!hasFileExtension(file.path, file.format))
      problems.push({
        path: [...base, 'file', 'path'],
        code: 'bad_extension',
        detail: FILE_EXTENSIONS[file.format].join(', '),
      })
    if (file.format === 'dbn' && !FILE_SCHEMAS.has(schema))
      problems.push({ path: base, code: 'unsupported_schema', detail: `dbn ${schema}` })
    if (fixedLayout && (Object.keys(file.field_map).length > 0 || Object.keys(file.formats).length > 0))
      problems.push({ path: [...base, 'file'], code: 'bad_source', detail: 'dbn has a fixed layout' })
    for (const item of config.instruments)
      if (!/^[A-Za-z0-9._-]+$/.test(item.code) || item.code === '.' || item.code === '..')
        problems.push({ path: ['instruments', item.code], code: 'bad_template', detail: item.code })
  }
  const specs = RECORD_FIELDS[schema as ConfigurableSchema]
  const mapped = new Set<string>()
  if (!fixedLayout) {
    for (const [upstream, target] of Object.entries(mapping.field_map)) {
      const path = [...base, where, 'field_map', upstream]
      if (!fieldSpecOf(schema as ConfigurableSchema, target))
        problems.push({ path, code: 'unknown_field', detail: target })
      else if (mapped.has(target)) problems.push({ path, code: 'duplicate_field', detail: target })
      mapped.add(target)
    }
    for (const name of Object.keys(mapping.constants)) {
      const path = [...base, where, 'constants', name]
      if (!fieldSpecOf(schema as ConfigurableSchema, name)) problems.push({ path, code: 'unknown_field', detail: name })
      else if (mapped.has(name)) problems.push({ path, code: 'duplicate_field', detail: name })
      mapped.add(name)
    }
    // 必填的字段没映射也没给常量；有默认值的（definition 的 raw_symbol、exchange 等）不在必填里。
    for (const spec of specs)
      if (spec.required && !mapped.has(spec.name))
        problems.push({ path: [...base, where, 'field_map'], code: 'missing_field', detail: spec.name })
    if (schema === 'statistics' && !mapped.has('price') && !mapped.has('quantity'))
      problems.push({ path: [...base, where, 'field_map'], code: 'missing_field', detail: 'price | quantity' })
    for (const target of mapped) {
      const spec = fieldSpecOf(schema as ConfigurableSchema, target)
      const allowed = spec && recordFormatsFor(spec.kind)
      if (!allowed) continue
      const given = mapping.formats[target]
      if (!given) problems.push({ path: [...base, where, 'formats'], code: 'missing_format', detail: target })
      else if (!allowed.includes(given))
        problems.push({ path: [...base, where, 'formats', target], code: 'bad_format', detail: allowed.join(', ') })
    }
    for (const target of Object.keys(mapping.formats))
      if (!mapped.has(target))
        problems.push({ path: [...base, where, 'formats', target], code: 'unknown_field', detail: target })
  }
  if (history) {
    problems.push(...checkParams([...base, 'history'], history.params, ['start', 'end', 'limit']))
    problems.push(...checkPartition(base, history))
    problems.push(...checkCompleteness(base, schema, history))
  }
  problems.push(...checkProbe(base, record, config))
  return problems
}

/** K 线的单页上限至少要多少：每页少要两根留余量，再加上至少一根要取的。 */
const MIN_BAR_PAGE_RECORDS = 3

/** 悄悄截断的口子：上游一页装不下窗口时，要么翻页，要么声明单页上限（满了就报 truncated）。 */
function checkCompleteness(base: readonly string[], schema: string, history: CustomHistoryConfig): ConfigProblem[] {
  const path = [...base, 'history']
  const { paginator, single_page: singlePage, limit_order: limitOrder } = history
  if (paginator && singlePage) return [{ path, code: 'paging_conflict' }]
  if (!paginator && !singlePage) return [{ path, code: 'missing_paging' }]
  if (limitOrder && !singlePage) return [{ path: [...path, 'limit_order'], code: 'bad_limit_order' }]
  // K 线取数每页比单页上限少要两根（闭区间的上游窗口两头各可能多给一根，不然满页就撞 truncated；sources.ts 的 barsPerRequest，771da3c），
  // 上限不到 3 就一根也取不出来，K 线永远取不到：保存时拒绝，不留到看图时才发现。
  if (singlePage && isOhlcvSchema(schema as SchemaName) && singlePage.max_records < MIN_BAR_PAGE_RECORDS)
    return [
      {
        path: [...path, 'single_page', 'max_records'],
        code: 'single_page_too_small',
        detail: String(MIN_BAR_PAGE_RECORDS),
      },
    ]
  return []
}

function checkPartition(base: readonly string[], history: CustomHistoryConfig): ConfigProblem[] {
  const problems: ConfigProblem[] = []
  // 品种怎么传：参数或 url 里的 {symbol}，二者至少一个；写法要认得。
  const { partition } = history
  if (!partition.param && !history.url.includes('{symbol}'))
    problems.push({ path: [...base, 'history', 'partition'], code: 'missing_partition' })
  if (!CODE_ONLY_WRITE.has(partition.format) && !validTemplate(partition.format, 'write'))
    problems.push({
      path: [...base, 'history', 'partition', 'format'],
      code: 'bad_template',
      detail: partition.format,
    })
  return problems
}

function checkProbe(base: readonly string[], record: CustomRecordConfig, config: CustomSourceConfig): ConfigProblem[] {
  const problems: ConfigProblem[] = []
  // 准入窗口里的品种要在 instruments 里；时间要能读。
  if (!config.instruments.some((item) => item.code === record.probe.instrument))
    problems.push({
      path: [...base, 'probe', 'instrument'],
      code: 'unknown_instrument',
      detail: record.probe.instrument,
    })
  const start = Date.parse(record.probe.start)
  const end = Date.parse(record.probe.end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    problems.push({ path: [...base, 'probe'], code: 'bad_probe' })
  return problems
}

/** YAML 原文 → 校验过的配置，或者问题清单。重复的键在 YAML 这一层就报（yaml 默认 uniqueKeys）。 */
export function parseConfig(text: string, options: ParseOptions = {}): ParsedConfig {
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
  const config = parsed.data
  const venues = options.venues ?? []
  const problems: ConfigProblem[] = []
  const needsVenue =
    Object.keys(config.records).length > 0 || Object.keys(config.datasets).some((id) => !isCnDataset(id))
  if (needsVenue && !config.venue) problems.push({ path: ['venue'], code: 'missing_venue' })
  if (config.venue && !KNOWN_VENUES.includes(config.venue) && !venues.includes(config.venue))
    problems.push({ path: ['venue'], code: 'unknown_venue', detail: config.venue })
  if (Object.keys(config.records).length > 0 && config.instruments.length === 0)
    problems.push({ path: ['instruments'], code: 'missing_instruments' })
  if (config.dir && Object.values(config.records).some((record) => record.file)) {
    // 只读 dir 下的文件，所以 dir 越大授权越宽；规则（先解开符号链接、不分大小写地比）在 file-access.ts，读文件时 files.ts 再判一遍。
    const reason = unsafeDir(config.dir, localDirPolicy(options.protectedDirs))
    if (reason) problems.push({ path: ['dir'], code: 'unsafe_dir', detail: reason })
  }
  // url 里字面写着链路本地、云主机元数据的地址：保存时就拒（域名要解析，请求时 url-guard.ts 再判）
  const urls = [
    ...Object.entries(config.datasets).map(([id, dataset]) => [['datasets', id, 'url'], dataset.url] as const),
    ...Object.entries(config.records).flatMap(([schema, record]) =>
      record.history ? [[['records', schema, 'history', 'url'], record.history.url] as const] : [],
    ),
    ...Object.entries(config.tables).map(([name, table]) => [['tables', name, 'url'], table.url] as const),
  ]
  for (const [path, url] of urls) {
    const blocked = blockedTarget(url)
    if (blocked) problems.push({ path, code: 'unsafe_url', detail: blocked })
  }
  for (const [id, dataset] of Object.entries(config.datasets)) problems.push(...checkDataset(id, dataset, config.venue))
  for (const [schema, record] of Object.entries(config.records)) problems.push(...checkRecord(schema, record, config))
  for (const [name, table] of Object.entries(config.tables)) problems.push(...checkTable(name, table, config))
  // 同一个问题可能从几处报出来（venue 缺），去重。
  const seen = new Set<string>()
  const unique = problems.filter((problem) => {
    const key = `${problem.path.join('.')}|${problem.code}|${problem.detail ?? ''}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return unique.length > 0 ? { ok: false, problems: unique } : { ok: true, config }
}

/** 这个连接的一个数据集对应的标准定义（配置校验过，一定有）。 */
export const standardOf = (id: string): DatasetDefinition => definitionOf(id)!
