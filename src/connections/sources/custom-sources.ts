// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { CN_DATASETS } from '@katanaview/market/wire/cn/datasets'
import { type DatasetCell, type DatasetDefinition, type DatasetField } from '@katanaview/market/wire/dataset'
import type { ServiceEndpoint } from '../service/local-service'

// 按配置接的数据源（#450）在界面一侧：本机服务管理接口（/data-sources、/credentials/<id>，服务的 custom/admin.ts）的 HTTP 调用和回答的校验，
// 以及把配置的问题（服务给的代码 + 路径）翻成一句话。不碰 React 与 DOM。token 只经 saveToken 的一次 PUT 交给服务，不存、不回显。
// 服务的包不进前端的依赖图，回答的形状在这里自己校验（同 okx-account.ts）。

const DATA_SOURCES_PATH = '/data-sources'

/** 登记时一致性准入的结果（服务的 admission.ts）：每个 schema 的每项能力过没过、不合格的写哪条规则哪一行。 */
export type AdmissionView = {
  ok: boolean
  at: number
  schemas: Array<{ schema: string; mode: 'history' | 'live'; ok: boolean }>
  failures: Array<{ schema: string | null; mode: string; rule: string; message: string; index?: number }>
  notes: string[]
}

/** 配置里一个记录型 schema：来自 HTTP 历史还是本地文件（格式），有没有轮询（间隔秒）。 */
export type CustomSchemaSummary = { schema: string; history: boolean; file: string | null; poll: number | null }

/** 配置里的一张自定义扩展表（#3034，服务的 tables.ts）：表名（配置里的键）、编号 ext.<连接>.<表名>、中文名、形状、是不是市场级。 */
export type CustomTableSummary = { key: string; id: string; name: string; shape: string; marketLevel: boolean }

export type CustomSourceSummary = {
  id: string
  name: string
  /** 存着的配置原文。 */
  text: string
  datasets: string[]
  /** 自定义扩展表；老的服务不报是空。 */
  tables?: CustomTableSummary[]
  auth: 'none' | 'bearer' | 'header' | 'query'
  tokenStored: boolean
  /** 供数的场所（v2 的记录型源）；只有表格数据集的源可以没有。 */
  venue?: string | null
  schemas?: CustomSchemaSummary[]
  admission?: AdmissionView | null
}

/** 导入前的预览（#2377，服务的 import-preview.ts）：这份配置会登记什么、标识撞不撞。text 是预览所指的原文（换了标识的是改过 id 行的那份）。 */
export type ImportPreview = {
  text: string
  id: string
  name: string
  idState: 'free' | 'exists' | 'reserved'
  suggestedId: string | null
  auth: CustomSourceSummary['auth']
  datasets: string[]
  tables: CustomTableSummary[]
  schemas: Array<{ schema: string; source: 'file' | 'http'; poll: number | null }>
}

/** 用户登记的场所（服务的 venues.ts）。 */
export type CustomVenue = { code: string; name: string; mic?: string; timezone?: string }

export type ConfigProblem = { path: string[]; code: string; detail?: string }

/** 清洗的原因（服务的 tables.ts 的 CLEAN_REASONS）：丢掉的、改写的、只记一句的。 */
export type CleanReason =
  | 'symbol_unrecognized'
  | 'time_unparsed'
  | 'value_unparsed'
  | 'not_object'
  | 'symbol_normalized'
  | 'unit_converted'
  | 'closed_day'
export type CleanEntry = {
  reason: CleanReason
  action: 'dropped' | 'rewritten' | 'noted'
  rows: number
  /** 前几条原样：哪一列（整行的问题是 null）、上游的那一格、上游的整行。 */
  samples: Array<{ field: string | null; value: unknown; row: unknown }>
}
export type CleanStats = {
  input: number
  output: number
  entries: CleanEntry[]
  closedDays: { from: string; to: string; count: number; holidays: string[] } | null
}

export type CustomPreview = {
  columns: DatasetField[]
  rows: Record<string, DatasetCell>[]
  total: number
  /** 试的是扩展表时才有：编号、表名、丢了行的说明、清洗统计。 */
  table?: { dataset: string; name: string; incomplete: string | null; cleaning: CleanStats }
}

export type CustomFailure =
  /** 配置校验不过：逐项的问题。 */
  | { ok: false; error: 'invalid_config'; problems: ConfigProblem[] }
  /** 上游取不到（试取一次）：原因。 */
  | { ok: false; error: 'source_error'; message: string }
  | { ok: false; error: 'network' | 'unauthorized' | 'exists' | 'invalid' | 'other'; message: string }

export type CustomResult<T> = { ok: true; value: T } | CustomFailure

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const AUTH_TYPES = ['none', 'bearer', 'header', 'query'] as const

/** 回答的形状不对（区别于合法的 null）。 */
const INVALID = Symbol('invalid')

export function parseSummary(value: unknown): CustomSourceSummary | null {
  if (!isRecord(value)) return null
  const { id, name, text, datasets, auth, tokenStored } = value
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    typeof text !== 'string' ||
    !Array.isArray(datasets) ||
    !datasets.every((item) => typeof item === 'string') ||
    !(AUTH_TYPES as readonly unknown[]).includes(auth) ||
    typeof tokenStored !== 'boolean'
  )
    return null
  return {
    id,
    name,
    text,
    datasets: datasets as string[],
    auth: auth as CustomSourceSummary['auth'],
    tokenStored,
    tables: parseTables(value.tables),
    venue: typeof value.venue === 'string' ? value.venue : null,
    schemas: parseSchemas(value.schemas),
    admission: parseAdmission(value.admission),
  }
}

function parseTables(value: unknown): CustomTableSummary[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) =>
    isRecord(item) &&
    typeof item.key === 'string' &&
    typeof item.id === 'string' &&
    typeof item.name === 'string' &&
    typeof item.shape === 'string'
      ? [{ key: item.key, id: item.id, name: item.name, shape: item.shape, marketLevel: item.marketLevel === true }]
      : [],
  )
}

function parseSchemas(value: unknown): CustomSchemaSummary[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) =>
    isRecord(item) && typeof item.schema === 'string'
      ? [
          {
            schema: item.schema,
            history: item.history === true,
            file: typeof item.file === 'string' ? item.file : null,
            poll: typeof item.poll === 'number' ? item.poll : null,
          },
        ]
      : [],
  )
}

function parseAdmission(value: unknown): AdmissionView | null {
  if (!isRecord(value) || typeof value.ok !== 'boolean' || typeof value.at !== 'number') return null
  const schemas = Array.isArray(value.schemas) ? value.schemas : []
  const failures = Array.isArray(value.failures) ? value.failures : []
  return {
    ok: value.ok,
    at: value.at,
    schemas: schemas.flatMap((item) =>
      isRecord(item) && typeof item.schema === 'string' && (item.mode === 'history' || item.mode === 'live')
        ? [{ schema: item.schema, mode: item.mode, ok: item.ok === true }]
        : [],
    ),
    failures: failures.flatMap((item) =>
      isRecord(item) && typeof item.rule === 'string' && typeof item.message === 'string'
        ? [
            {
              schema: typeof item.schema === 'string' ? item.schema : null,
              mode: typeof item.mode === 'string' ? item.mode : '',
              rule: item.rule,
              message: item.message,
              ...(typeof item.index === 'number' ? { index: item.index } : {}),
            },
          ]
        : [],
    ),
    notes: Array.isArray(value.notes) ? value.notes.filter((note): note is string => typeof note === 'string') : [],
  }
}

function parseVenue(value: unknown): CustomVenue | null {
  if (!isRecord(value) || typeof value.code !== 'string' || typeof value.name !== 'string') return null
  return {
    code: value.code,
    name: value.name,
    ...(typeof value.mic === 'string' ? { mic: value.mic } : {}),
    ...(typeof value.timezone === 'string' ? { timezone: value.timezone } : {}),
  }
}

function parseProblems(value: unknown): ConfigProblem[] | null {
  if (!Array.isArray(value)) return null
  const problems: ConfigProblem[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.code !== 'string' || !Array.isArray(item.path)) return null
    problems.push({
      path: item.path.map(String),
      code: item.code,
      ...(typeof item.detail === 'string' ? { detail: item.detail } : {}),
    })
  }
  return problems
}

function parseImportPreview(value: unknown): ImportPreview | null {
  if (!isRecord(value)) return null
  const { text, id, name, idState, suggestedId, auth, datasets, schemas } = value
  if (typeof text !== 'string' || typeof id !== 'string' || typeof name !== 'string') return null
  if (idState !== 'free' && idState !== 'exists' && idState !== 'reserved') return null
  if (!(AUTH_TYPES as readonly unknown[]).includes(auth) || !Array.isArray(datasets) || !Array.isArray(schemas))
    return null
  return {
    text,
    id,
    name,
    idState,
    suggestedId: typeof suggestedId === 'string' ? suggestedId : null,
    auth: auth as ImportPreview['auth'],
    datasets: datasets.map(String),
    tables: parseTables(value.tables),
    schemas: schemas.flatMap((item) =>
      isRecord(item) && typeof item.schema === 'string'
        ? [
            {
              schema: item.schema,
              source: item.source === 'file' ? ('file' as const) : ('http' as const),
              poll: typeof item.poll === 'number' ? item.poll : null,
            },
          ]
        : [],
    ),
  }
}

function parsePreview(value: unknown): CustomPreview | null {
  if (!isRecord(value) || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return null
  if (typeof value.total !== 'number') return null
  const columns = value.columns.filter(
    (column): column is DatasetField =>
      isRecord(column) && typeof column.name === 'string' && typeof column.label === 'string',
  )
  if (columns.length !== value.columns.length || !value.rows.every(isRecord)) return null
  const preview: CustomPreview = { columns, rows: value.rows as Record<string, DatasetCell>[], total: value.total }
  const cleaning = parseCleaning(value.cleaning)
  if (typeof value.dataset === 'string' && typeof value.name === 'string' && cleaning)
    preview.table = {
      dataset: value.dataset,
      name: value.name,
      incomplete: typeof value.incomplete === 'string' ? value.incomplete : null,
      cleaning,
    }
  return preview
}

const CLEAN_REASONS: readonly CleanReason[] = [
  'symbol_unrecognized',
  'time_unparsed',
  'value_unparsed',
  'not_object',
  'symbol_normalized',
  'unit_converted',
  'closed_day',
]

function parseCleaning(value: unknown): CleanStats | null {
  if (!isRecord(value) || typeof value.input !== 'number' || typeof value.output !== 'number') return null
  if (!Array.isArray(value.entries)) return null
  const entries = value.entries.flatMap((item): CleanEntry[] =>
    isRecord(item) &&
    (CLEAN_REASONS as readonly unknown[]).includes(item.reason) &&
    (item.action === 'dropped' || item.action === 'rewritten' || item.action === 'noted') &&
    typeof item.rows === 'number'
      ? [
          {
            reason: item.reason as CleanReason,
            action: item.action,
            rows: item.rows,
            samples: Array.isArray(item.samples)
              ? item.samples.filter(isRecord).map((sample) => ({
                  field: typeof sample.field === 'string' ? sample.field : null,
                  value: sample.value,
                  row: sample.row,
                }))
              : [],
          },
        ]
      : [],
  )
  const closed = value.closedDays
  const closedDays =
    isRecord(closed) &&
    typeof closed.from === 'string' &&
    typeof closed.to === 'string' &&
    typeof closed.count === 'number' &&
    Array.isArray(closed.holidays)
      ? { from: closed.from, to: closed.to, count: closed.count, holidays: closed.holidays.map(String) }
      : null
  return { input: value.input, output: value.output, entries, closedDays }
}

/** 一个问题 → 一句话：在哪一项、怎么了。 */
export function describeProblem(problem: ConfigProblem): string {
  const where = problem.path.join(' › ')
  const detail = problem.detail ?? ''
  /** 扩展表的字段是自己写的，不是标准数据集的。 */
  const table = problem.path[0] === 'tables'
  switch (problem.code) {
    case 'yaml':
      return t`YAML 写得不对：${detail}`
    case 'schema':
      return where ? t`${where}：${detail}` : detail
    case 'unknown_dataset':
      return t`没有标准数据集 ${detail}`
    case 'unknown_field':
      return table ? t`${where}：这张表的 fields 里没有 ${detail}` : t`${where}：标准数据集里没有字段 ${detail}`
    case 'duplicate_field':
      return t`${where}：${detail} 已经对上了另一个上游字段`
    case 'missing_field':
      return table ? t`${where}：列 ${detail} 要在 field_map 里对上一个上游字段` : t`${where}：必须映射 ${detail}`
    case 'missing_format':
      return t`${where}：${detail} 要写明上游的写法（单位、时间或代码格式）`
    case 'bad_format':
      return detail === '' ? t`${where}：这一列不用写写法，去掉它` : t`${where}：写法只能是 ${detail}`
    case 'unknown_param':
      return t`${where}：标准数据集没有参数 ${detail}`
    case 'reserved_id':
      return t`id ${detail} 不能用（内置数据源的，或管理接口占了），换一个`
    case 'unsupported_schema':
      return t`${where}：这一版不能按配置接 ${detail}`
    case 'missing_venue':
      return t`${where}：要写 venue（供数的场所，内置的或在下面登记过的）`
    case 'unknown_venue':
      return t`场所 ${detail} 还没登记：先在下面登记它`
    case 'missing_instruments':
      return t`要在 instruments 里列出这个源提供的品种`
    case 'unknown_instrument':
      return t`${where}：${detail} 不在 instruments 里`
    case 'missing_partition':
      return t`${where}：品种怎么传给上游要写明（partition.param，或 url 里写 {symbol}）`
    case 'missing_paging':
      return t`${where}：要配 paginator，或声明 single_page 的 max_records（上游单页上限）。两样都没有时只发一次请求，窗口里的记录比上游一页多就会被悄悄截断，返回的却像完整结果`
    case 'paging_conflict':
      return t`${where}：paginator 与 single_page 只能写一个。有 paginator 就翻到上游给完，single_page 是没法翻页时才声明的单页上限`
    case 'bad_limit_order':
      return t`${where}：limit_order 只在 single_page 时有意义。配了 paginator，每页的条数由 page_size 定`
    case 'single_page_too_small':
      return t`${where}：K 线的单页上限不能小于 ${detail}。取 K 线时每页要比上限少两根，留给上游闭区间窗口两头可能多给的各一根，上限太小一根也取不出来`
    case 'unsafe_dir':
      switch (detail) {
        case 'relative':
          return t`${where}：要写完整的绝对路径（Windows 上以盘符开头，如 D:\\data）。相对路径会按服务的工作目录算，~ 不展开，网络共享与设备路径也不收`
        case 'root':
          return t`${where}：不能是根目录。它决定本地文件源能读哪些文件，根目录等于整台机器，请写到具体的数据目录`
        case 'home_parent':
          return t`${where}：不能是用户主目录的上级目录（如 /home）。它把主目录和别的用户的目录都圈进来了，请写到具体的数据目录`
        case 'app_data':
          return t`${where}：不能是应用数据目录（本服务的数据目录、AppData、~/Library）或它们的上级。里面有各个应用的配置、令牌与本服务的密钥，请写到具体的数据目录`
        case 'system':
          return t`${where}：不能是系统目录（如 /etc、C:\\Windows）。请写到具体的数据目录`
        case 'hidden':
          return t`${where}：不能在点开头的目录里（如 ~/.ssh、~/.aws），那里放的是密钥与配置。请写到具体的数据目录`
        default:
          return t`${where}：不能是用户主目录本身。主目录里有密钥与各种令牌，请写到它下面具体的数据目录`
      }
    case 'bad_extension':
      return t`${where}：文件名要以 ${detail} 结尾，和 format 对上`
    case 'unsafe_url':
      return t`${where}：不能请求 ${detail}。链路本地与云主机元数据地址不连（那里可能交出云主机的临时凭据）；本机与内网的服务可以`
    case 'poll_too_fast':
      return t`${where}：轮询间隔不能短于 ${detail} 秒。每次轮询是一次历史请求，要过 rpm 的限频，再短也只是在排队`
    case 'bad_template':
      return t`${where}：${detail} 这个写法不对`
    case 'missing_history':
      return t`${where}：要写 history（HTTP）或 file（本地文件）`
    case 'bad_source':
      return t`${where}：${detail}`
    case 'bad_probe':
      return t`${where}：准入窗口的起止要是带时区的时间，终点晚于起点`
    case 'builtin':
      return t`场所代码 ${detail} 是内置的，换一个`
    case 'invalid':
      return t`${where}：${detail}`
    case 'admission':
      return t`${where}：没过一致性检查（${detail}）`
    case 'bad_table_name':
      return t`${where}：表名要是小驼峰（小写字母开头，字母和数字，最长 24 个字），拼出的编号 ${detail} 用不了`
    case 'missing_unit':
      return t`${where}：数值列 ${detail} 要写 unit（单位），不猜`
    case 'bad_unit':
      return t`${where}：只有数值列能写单位，${detail} 不是数值列`
    case 'bad_shape':
      return t`${where}：表的形状对不上字段（${detail}）。series 要有时间列或键，event 要有时间列，市场级的表要有时间列`
    case 'table_id_taken': {
      const [id, owner] = detail.split(' ')
      return t`${where}：扩展表编号 ${id} 已被连接 ${owner} 用了（连接 id 去掉短横线后撞上），换个表名或连接 id`
    }
    case 'bad_code_column':
      return detail === 'market_level'
        ? t`${where}：市场级的表（market_level）没有代码列，去掉 role 是 key 的文本列`
        : detail === 'many'
          ? t`${where}：代码列（文本、role 是 key）只能有一个`
          : t`${where}：要有一个代码列（文本、role 是 key）；整张表一个交易日一行的，写 market_level: true`
    default:
      return where ? `${where}: ${problem.code} ${detail}`.trim() : `${problem.code} ${detail}`.trim()
  }
}

/**
 * 配置原文里写了哪些标准数据集（datasets 下的键），给「试取的数据集」做选项；一个都认不出（还没写完）就全部列出。
 * 只是给选项用的粗看，不解析 YAML：配置对不对由本机服务校验。
 */
export function configuredDatasets(text: string): readonly DatasetDefinition[] {
  // 没有 datasets 段（只接记录型 schema 的源）：没有可试取的数据集，保存时由服务做一致性检查。
  // 只有 tables（自定义扩展表，#3034）的源同样没有标准数据集可试，扩展表另列（configuredTables）。
  if (!/^datasets\s*:/m.test(text) && /^(records|tables)\s*:/m.test(text)) return []
  const found = CN_DATASETS.filter((item) =>
    new RegExp(`^\\s+['"]?${item.id.replace('.', '\\.')}['"]?\\s*:`, 'm').test(text),
  )
  return found.length > 0 ? found : CN_DATASETS
}

/** 配置原文有没有 datasets 段（决定界面要不要给「试取一次」）。 */
export const hasDatasetSection = (text: string) => /^datasets\s*:/m.test(text)

/** 配置原文里的一张扩展表（粗看）：表名、中文名（认得出才有）、是不是市场级、形状。 */
export type ConfiguredTable = { key: string; name: string | null; marketLevel: boolean; shape: string }

/**
 * 配置原文里 tables 节下的表（#3034），给「试取的数据集」做选项。同 configuredDatasets，只是粗看、不解析 YAML：
 * 顶层 tables: 之后、下一个顶层键之前，缩进最浅的那一层键是表名；它下面的 name、market_level、shape 认得出就带上。
 */
export function configuredTables(text: string): ConfiguredTable[] {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => /^tables\s*:\s*(#.*)?$/.test(line))
  if (start < 0) return []
  const tables: ConfiguredTable[] = []
  let indent: number | null = null
  let current: ConfiguredTable | null = null
  let depth = 0
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break
    const match = /^(\s+)(['"]?)([A-Za-z][\w-]*)\2\s*:\s*(.*?)\s*(#.*)?$/.exec(line)
    if (!match) continue
    const width = match[1].length
    if (indent === null) indent = width
    if (width === indent) {
      current = { key: match[3], name: null, marketLevel: false, shape: 'table' }
      depth = 0
      tables.push(current)
      continue
    }
    if (!current) continue
    if (depth === 0) depth = width
    if (width !== depth) continue
    const value = match[4].replace(/^(['"])(.*)\1$/, '$2')
    if (match[3] === 'name' && value !== '') current.name = value
    if (match[3] === 'market_level') current.marketLevel = value === 'true'
    if (match[3] === 'shape' && value !== '') current.shape = value
  }
  return tables
}

/** 试取扩展表时给的参数：交易日、品种（市场级的表没有）；起止日只有序列表才给。 */
export const tableParamKeys = (table: Pick<ConfiguredTable, 'marketLevel' | 'shape'>): string[] => [
  'date',
  ...(table.marketLevel ? [] : ['symbol']),
  ...(table.shape === 'series' ? ['startDate', 'endDate'] : []),
]

/** 标准数据集的参数名（date、symbol、venue……），试取一次时一个参数一个输入框。参数是 zod 对象（market 的 cn/*.ts）。 */
export function datasetParamKeys(definition: DatasetDefinition): string[] {
  const shape = (definition.params as { shape?: Record<string, unknown> }).shape
  return shape ? Object.keys(shape) : []
}

/** 输入框里的参数 → 请求里的参数：没填的不带（标准数据集的参数都有默认，例如 date 不写是今天）。 */
export function previewParams(values: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values)
      .map(([key, value]) => [key, value.trim()] as const)
      .filter(([, value]) => value !== ''),
  )
}

/** 单位怎么写给人看：标准单位（服务换算后的元、股）翻成字，别的（用户在扩展表里写的「分」「倍」）原样。 */
export function unitText(unit: string): string {
  if (unit === 'CNY') return t`元`
  if (unit === 'shares') return t`股`
  return unit
}

/** 列头：名字加单位（「涨跌幅 (%)」「成交额 (元)」）。 */
export const columnLabel = (field: DatasetField) =>
  field.unit ? `${field.label} (${unitText(field.unit)})` : field.label

/** 数值列（右对齐、等宽数字）。 */
export const isNumericColumn = (field: DatasetField) => field.type === 'number'

/** 预览表的一格：时间按北京时间写，数值按本地写法，缺的是一条横线。 */
export function formatCell(field: DatasetField, value: DatasetCell | undefined): string {
  if (value === null || value === undefined) return '—'
  // 只有日期的值（date、compact_date）按约定是那天 UTC 0 点（#193），写成日期，不按北京时间写成「08:00:00」。
  // 代价：恰好北京时间 08:00:00 的时刻也会写成日期，A 股这一刻不开市，取舍可接受（#3034）。
  if (field.type === 'time' && typeof value === 'number' && value % 86_400_000 === 0)
    return new Date(value).toISOString().slice(0, 10)
  if (field.type === 'time' && typeof value === 'number')
    return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  if (typeof value === 'number') return value.toLocaleString('en-US', { maximumFractionDigits: 6 })
  if (typeof value === 'boolean') return value ? '✓' : '✗'
  return value
}

export type CustomSourcesClient = {
  list(): Promise<CustomResult<CustomSourceSummary[]>>
  /** 新加（id 取配置里的；已有这个 id 是 exists）。 */
  create(text: string, token?: string): Promise<CustomResult<CustomSourceSummary>>
  update(id: string, text: string, token?: string): Promise<CustomResult<CustomSourceSummary>>
  remove(id: string): Promise<CustomResult<null>>
  /** 试取一次：没存的配置也行；token 不给就用服务里存着的。 */
  preview(
    input: { text: string; params: Record<string, unknown>; token?: string } & (
      | { dataset: string }
      /** 试一张扩展表（#3034）：配置里的表名。 */
      | { table: string }
    ),
  ): Promise<CustomResult<CustomPreview>>
  saveToken(id: string, token: string): Promise<CustomResult<null>>
  clearToken(id: string): Promise<CustomResult<null>>
  /** 导入前预览：不存。给 id 就按这个标识预览（配置原文的 id 行换掉）。 */
  importPreview(input: { text: string; id?: string }): Promise<CustomResult<ImportPreview>>
  /** 用户登记的场所（新加已有的是 exists；有源在用的删不掉，回 exists 带原因）。 */
  venues(): Promise<CustomResult<CustomVenue[]>>
  saveVenue(venue: CustomVenue): Promise<CustomResult<CustomVenue>>
  removeVenue(code: string): Promise<CustomResult<null>>
}

export function customSourcesClient(
  endpoint: ServiceEndpoint,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): CustomSourcesClient {
  async function call<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body: unknown,
    parse: (json: unknown) => T | typeof INVALID,
  ): Promise<CustomResult<T>> {
    let reply: Response
    try {
      reply = await fetchImpl(`${endpoint.url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${endpoint.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: 'no-store',
      })
    } catch {
      return { ok: false, error: 'network', message: t`连不上本机服务` }
    }
    let json: unknown = null
    try {
      json = await reply.json()
    } catch {
      // 不是 JSON：下面按状态码处理
    }
    if (reply.ok) {
      const value = parse(json)
      return value === INVALID ? { ok: false, error: 'other', message: t`本机服务的回答形状不对` } : { ok: true, value }
    }
    const usedBy =
      isRecord(json) && json.error === 'in_use' && Array.isArray(json.usedBy)
        ? json.usedBy.map(String).join(', ')
        : null
    const message =
      usedBy !== null
        ? t`还有数据源在用它：${usedBy}`
        : isRecord(json) && typeof json.message === 'string'
          ? json.message
          : t`本机服务回了 ${reply.status}`
    if (reply.status === 422 && isRecord(json)) {
      const problems = parseProblems(json.problems)
      if (problems) return { ok: false, error: 'invalid_config', problems }
    }
    if (reply.status === 502) return { ok: false, error: 'source_error', message }
    if (reply.status === 401 || reply.status === 403) return { ok: false, error: 'unauthorized', message }
    if (reply.status === 409) return { ok: false, error: 'exists', message }
    if (reply.status === 400) return { ok: false, error: 'invalid', message }
    return { ok: false, error: 'other', message }
  }
  const or = <T>(value: T | null): T | typeof INVALID => (value === null ? INVALID : value)
  /** 只要回的是个对象就算成功，内容不用（删除、存 token）。 */
  const done = (json: unknown) => (isRecord(json) ? null : INVALID)
  const summary = (json: unknown) => or(parseSummary(json))
  const encode = encodeURIComponent
  return {
    list: () =>
      call('GET', DATA_SOURCES_PATH, undefined, (json) => {
        if (!Array.isArray(json)) return INVALID
        const items = json.map(parseSummary)
        return items.every((item) => item !== null) ? (items as CustomSourceSummary[]) : INVALID
      }),
    create: (text, token) => call('POST', DATA_SOURCES_PATH, { text, ...(token ? { token } : {}) }, summary),
    update: (id, text, token) =>
      call('PUT', `${DATA_SOURCES_PATH}/${encode(id)}`, { text, ...(token ? { token } : {}) }, summary),
    remove: (id) => call('DELETE', `${DATA_SOURCES_PATH}/${encode(id)}`, undefined, done),
    preview: (input) => call('POST', `${DATA_SOURCES_PATH}/preview`, input, (json) => or(parsePreview(json))),
    importPreview: (input) =>
      call('POST', `${DATA_SOURCES_PATH}/import-preview`, input, (json) => or(parseImportPreview(json))),
    venues: () =>
      call('GET', `${DATA_SOURCES_PATH}/venues`, undefined, (json) => {
        if (!Array.isArray(json)) return INVALID
        const items = json.map(parseVenue)
        return items.every((item) => item !== null) ? (items as CustomVenue[]) : INVALID
      }),
    saveVenue: (venue) => call('POST', `${DATA_SOURCES_PATH}/venues`, venue, (json) => or(parseVenue(json))),
    removeVenue: (code) => call('DELETE', `${DATA_SOURCES_PATH}/venues/${encode(code)}`, undefined, done),
    saveToken: (id, token) => call('PUT', `/credentials/${encode(id)}`, { token }, done),
    clearToken: (id) => call('DELETE', `/credentials/${encode(id)}`, undefined, done),
  }
}
