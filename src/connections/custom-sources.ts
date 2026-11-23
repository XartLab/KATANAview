// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { CN_DATASETS } from '@katanaview/market/wire/cn/datasets'
import { type DatasetCell, type DatasetDefinition, type DatasetField } from '@katanaview/market/wire/dataset'
import type { ServiceEndpoint } from './local-service'

// 按配置接的数据源（#450）在界面一侧：本机服务管理接口（/data-sources、/credentials/<id>，服务的 custom/admin.ts）的 HTTP 调用和回答的校验，
// 以及把配置的问题（服务给的代码 + 路径）翻成一句话。不碰 React 与 DOM。token 只经 saveToken 的一次 PUT 交给服务，不存、不回显。
// 服务的包不进前端的依赖图，回答的形状在这里自己校验（同 okx-account.ts）。

const DATA_SOURCES_PATH = '/data-sources'

export type CustomSourceSummary = {
  id: string
  name: string
  /** 存着的配置原文。 */
  text: string
  datasets: string[]
  auth: 'none' | 'bearer' | 'header' | 'query'
  tokenStored: boolean
}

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
  return { id, name, text, datasets: datasets as string[], auth: auth as CustomSourceSummary['auth'], tokenStored }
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
      return t`id ${detail} 是内置数据源的，换一个`
    default:
      return where ? `${where}: ${problem.code} ${detail}`.trim() : `${problem.code} ${detail}`.trim()
  }
}

/**
 * 配置原文里写了哪些标准数据集（datasets 下的键），给「试取的数据集」做选项；一个都认不出（还没写完）就全部列出。
 * 只是给选项用的粗看，不解析 YAML：配置对不对由本机服务校验。
 */
export function configuredDatasets(text: string): readonly DatasetDefinition[] {
  const found = CN_DATASETS.filter((item) =>
    new RegExp(`^\\s+['"]?${item.id.replace('.', '\\.')}['"]?\\s*:`, 'm').test(text),
  )
  return found.length > 0 ? found : CN_DATASETS
}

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
  create(text: string): Promise<CustomResult<CustomSourceSummary>>
  update(id: string, text: string): Promise<CustomResult<CustomSourceSummary>>
  remove(id: string): Promise<CustomResult<null>>
  /** 试取一次：没存的配置也行；token 不给就用服务里存着的。 */
  preview(input: {
    text: string
    dataset: string
    params: Record<string, unknown>
    token?: string
  }): Promise<CustomResult<CustomPreview>>
  saveToken(id: string, token: string): Promise<CustomResult<null>>
  clearToken(id: string): Promise<CustomResult<null>>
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
    const message = isRecord(json) && typeof json.message === 'string' ? json.message : t`本机服务回了 ${reply.status}`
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
    create: (text) => call('POST', DATA_SOURCES_PATH, { text }, summary),
    update: (id, text) => call('PUT', `${DATA_SOURCES_PATH}/${encode(id)}`, { text }, summary),
    remove: (id) => call('DELETE', `${DATA_SOURCES_PATH}/${encode(id)}`, undefined, done),
    preview: (input) => call('POST', `${DATA_SOURCES_PATH}/preview`, input, (json) => or(parsePreview(json))),
    saveToken: (id, token) => call('PUT', `/credentials/${encode(id)}`, { token }, done),
    clearToken: (id) => call('DELETE', `/credentials/${encode(id)}`, undefined, done),
  }
}
