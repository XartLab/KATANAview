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

export type CustomSourceSummary = {
  id: string
  name: string
  /** 存着的配置原文。 */
  text: string
  datasets: string[]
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
  schemas: Array<{ schema: string; source: 'file' | 'http'; poll: number | null }>
}

/** 用户登记的场所（服务的 venues.ts）。 */
export type CustomVenue = { code: string; name: string; mic?: string; timezone?: string }

export type ConfigProblem = { path: string[]; code: string; detail?: string }

export type CustomPreview = { columns: DatasetField[]; rows: Record<string, DatasetCell>[]; total: number }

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
    venue: typeof value.venue === 'string' ? value.venue : null,
    schemas: parseSchemas(value.schemas),
    admission: parseAdmission(value.admission),
  }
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
  return { columns, rows: value.rows as Record<string, DatasetCell>[], total: value.total }
}

/** 一个问题 → 一句话：在哪一项、怎么了。 */
export function describeProblem(problem: ConfigProblem): string {
  const where = problem.path.join(' › ')
  const detail = problem.detail ?? ''
  switch (problem.code) {
    case 'yaml':
      return t`YAML 写得不对：${detail}`
    case 'schema':
      return where ? t`${where}：${detail}` : detail
    case 'unknown_dataset':
      return t`没有标准数据集 ${detail}`
    case 'unknown_field':
      return t`${where}：标准数据集里没有字段 ${detail}`
    case 'duplicate_field':
      return t`${where}：${detail} 已经对上了另一个上游字段`
    case 'missing_field':
      return t`${where}：必须映射 ${detail}`
    case 'missing_format':
      return t`${where}：${detail} 要写明上游的写法（单位、时间或代码格式）`
    case 'bad_format':
      return t`${where}：写法只能是 ${detail}`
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
      return t`${where}：配 paginator 或 single_page.max_records，否则会被截断`
    case 'paging_conflict':
      return t`${where}：paginator 和 single_page 只能写一个`
    case 'bad_limit_order':
      return t`${where}：limit_order 只在 single_page 时才有效`
    case 'single_page_too_small':
      return t`${where}：K 线的单页上限不能小于 ${detail}，每页要比上限少两根，留给上游窗口两头可能多给的各一根`
    case 'unsafe_dir':
      switch (detail) {
        case 'relative':
          return t`${where}：要写完整的绝对路径（Windows 上以盘符开头，如 D:\\data）。相对路径会按服务的工作目录算，~ 不展开，网络共享与设备路径也不收`
        case 'root':
          return t`${where}：不能是根目录。根目录等于整台机器，请写到具体的数据目录`
        case 'home_parent':
          return t`${where}：不能是用户主目录的上级目录（如 /home），请写到具体的数据目录`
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
      return t`${where}：不能请求 ${detail}。链路本地和云元数据地址都不能连，那里可能交出临时凭据；本机和内网可以连`
    case 'poll_too_fast':
      return t`${where}：轮询间隔不能短于 ${detail} 秒，每次轮询都要过 rpm 的限频`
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
  if (!/^datasets\s*:/m.test(text) && /^records\s*:/m.test(text)) return []
  const found = CN_DATASETS.filter((item) =>
    new RegExp(`^\\s+['"]?${item.id.replace('.', '\\.')}['"]?\\s*:`, 'm').test(text),
  )
  return found.length > 0 ? found : CN_DATASETS
}

/** 配置原文有没有 datasets 段（决定界面要不要给「试取一次」）。 */
export const hasDatasetSection = (text: string) => /^datasets\s*:/m.test(text)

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

/** 列头：名字加单位（「Change (%)」）。 */
export const columnLabel = (field: DatasetField) => (field.unit ? `${field.label} (${field.unit})` : field.label)

/** 预览表的一格：时间按北京时间写，数值按本地写法，缺的是一条横线。 */
export function formatCell(field: DatasetField, value: DatasetCell | undefined): string {
  if (value === null || value === undefined) return '—'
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
  update(id: string, text: string, token?: string, idempotencyKey?: string): Promise<CustomResult<CustomSourceSummary>>
  remove(id: string, idempotencyKey?: string): Promise<CustomResult<null>>
  /** 试取一次：没存的配置也行；token 不给就用服务里存着的。 */
  preview(input: {
    text: string
    dataset: string
    params: Record<string, unknown>
    token?: string
  }): Promise<CustomResult<CustomPreview>>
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
    idempotencyKey?: string,
  ): Promise<CustomResult<T>> {
    let reply: Response
    try {
      reply = await fetchImpl(`${endpoint.url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${endpoint.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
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
    update: (id, text, token, idempotencyKey) =>
      call(
        'PUT',
        `${DATA_SOURCES_PATH}/${encode(id)}`,
        { text, ...(token ? { token } : {}) },
        summary,
        idempotencyKey,
      ),
    remove: (id, idempotencyKey) =>
      call('DELETE', `${DATA_SOURCES_PATH}/${encode(id)}`, undefined, done, idempotencyKey),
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
