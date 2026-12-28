// SPDX-License-Identifier: AGPL-3.0-only
import { urlCarriesSecret } from '../connections/url-keys'
import { msg } from '@lingui/core/macro'
import type { DatasetField } from '@katanaview/market/wire/dataset'
import type { Problem } from '../i18n/problem'
import {
  COUNT_KEY,
  FILTER_OPS,
  metricKey,
  PAGE_AGGREGATES,
  PAGE_TEMPLATES,
  type FilterOp,
  type PageDefinition,
  type PageFilter,
  type PageMetric,
  type PageTemplate,
} from './user-page-rows'
import { checkTemplate, DEFAULT_ZOOM } from './web-page'

// 自建分析页（#2783，TSP U03/U02）：把一个数据集的字段拼成一张页，不写代码。定义是纯数据（user-page-rows.ts 的 PageDefinition），
// 这里管：形状与字段的校验（错误逐项指到字段）、按字段的类型与单位给候选、存在个人偏好里的那一份清单（启停与停用原因）、导出与导入。
// 存法照「我的工具」（tools.ts 的 MyTool 一族）：个人偏好里一份清单，唯一修改入口是 applyUserPageAction，吃旧清单吐新清单。
// 面板设置里存的工具值是 `page:<页 id>`，不跟内置工具、我的工具（my-…）、扩展工具（ext:…）撞。

/** 最多几张：同「我的工具」的上限（tools.ts 的 MAX_MY_TOOLS）。 */
export const MAX_USER_PAGES = 50
/** 名字最长几个字：同 TSP 分析菜单的 label 上限（backend/app/api/analysis.py，max_length=64）与我的工具的名字上限。 */
export const MAX_PAGE_NAME = 64
/**
 * 列、指标、筛选各最多几项：数据集最多 64 个字段（market wire/dataset.ts 的 fields.max(64)），
 * 列与指标每个字段至多一项，筛选一个字段写个区间是两条，再多就是重复的条件，所以取字段上限。
 */
export const MAX_PAGE_ITEMS = 64
/** 导入的文件最多多大：一张页的定义按上面的上限写满约 20 KB，留一倍余量（推导）。 */
export const MAX_IMPORT_CHARS = 40_000
/** 只看前几行的上限：同分析组件取数的根数上限 MAX_COUNT（tools.ts，2000）；再多就是全部，不用截。 */
export const MAX_PAGE_LIMIT = 2000

const PAGE_ID = /^pg-[a-z0-9]{4,24}$/
const DATASET_ID = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/
const FIELD_NAME = /^[^\s$][^\s]{0,63}$/

export const pageKey = (id: string): string => `page:${id}`
export const isPageKey = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith('page:') && PAGE_ID.test(value.slice(5))
export const pageIdOf = (value: unknown): string | null => (isPageKey(value) ? value.slice(5) : null)

/** 停用原因：人在列表里关掉的（带时刻），或装载失败自动停用的（数据集的字段对不上这张页了，带原因）。 */
export type PageOff = { by: 'user'; at: number } | { by: 'load'; at: number; reason: string }

export type UserPage = { id: string; enabled: boolean; off?: PageOff; definition: PageDefinition }

/** 校验出的一处问题：path 指到出错的那一项（name、dataset、dimension、rankBy、columns.2、metrics.0.field、filters.1.value、sort.field、limit）。 */
export type PageIssue = { path: string; problem: Problem }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isFieldName = (value: unknown): value is string => typeof value === 'string' && FIELD_NAME.test(value)

// ---- 按字段的类型与单位给候选 ----

/** 能当维度（分组）的：文字的类别与名称字段；代码这类键每行一个值，分组没有意义。 */
export const dimensionFields = (fields: readonly DatasetField[]): DatasetField[] =>
  fields.filter((field) => field.type === 'text' && (field.role === 'category' || field.role === 'label'))
/** 能当指标（排名、聚合）的：数值字段。 */
export const metricFields = (fields: readonly DatasetField[]): DatasetField[] =>
  fields.filter((field) => field.type === 'number')
/** 这种字段能用哪些筛选：数值比大小，文字等于与包含，布尔等于，时间只筛有没有值；都能筛「有值 / 缺值」。 */
export function filterOpsFor(field: DatasetField): readonly FilterOp[] {
  if (field.type === 'number') return ['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'present', 'missing']
  if (field.type === 'text') return ['eq', 'ne', 'contains', 'present', 'missing']
  if (field.type === 'boolean') return ['eq', 'present', 'missing']
  return ['present', 'missing']
}
export const opNeedsValue = (op: FilterOp): boolean => op !== 'present' && op !== 'missing'
/** 品种代码字段：标准数据集里是 symbol（角色 key）；点它那一行联动品种。 */
export const symbolField = (fields: readonly DatasetField[]): DatasetField | undefined =>
  fields.find((field) => field.name === 'symbol' && field.role === 'key' && field.type === 'text')

/** 新建时的起点：照 TSP 的做法挑字段（ExtPages.tsx 的 resetForm：维度取类别字段，列取代码以外的前几个），我们按字段角色挑，不按名字猜。 */
export function startingPage(template: PageTemplate, dataset: string, fields: readonly DatasetField[]): PageDefinition {
  const dimension = dimensionFields(fields).find((field) => field.role === 'category') ?? dimensionFields(fields)[0]
  const metric = metricFields(fields).find((field) => field.role === 'percent') ?? metricFields(fields)[0]
  const label = fields.find((field) => field.role === 'label')
  const symbol = symbolField(fields)
  const lead = [symbol?.name, label?.name].filter((name): name is string => name !== undefined)
  const base = { name: '', dataset, filters: [] as PageFilter[] }
  if (template === 'embed') return { ...base, template, dataset: '', url: '', columns: [] }
  if (template === 'dimension')
    return {
      ...base,
      template,
      ...(dimension ? { dimension: dimension.name } : {}),
      metrics: metric ? [{ field: metric.name, op: 'avg' }] : [],
      columns: [],
    }
  if (template === 'ranking')
    return { ...base, template, ...(metric ? { rankBy: metric.name } : {}), columns: [...lead] }
  // 明细表：前六列，同 TSP 新建页面时默认勾的列数（ExtPages.tsx 的 slice(0, 6)）。
  return { ...base, template, columns: fields.slice(0, 6).map((field) => field.name) }
}

// ---- 校验 ----

/**
 * URL 嵌入页只有名字和网址。网址照看板「网页」格查（analysis/web-page.ts 的 checkTemplate）；这里不知道应用自己的来源，
 * 也不分开发与正式构建，那两条在编辑器保存和面板打开时按实际环境再查。
 */
/**
 * 页面定义里带没带密钥。定义会离开本机的每一处（导出、备份）都问它；新建、保存、导入时不收。
 * 读偏好不问：旧页要留在清单里给人改。
 */
export function pageHasSecret(definition: unknown): boolean {
  const url = (definition as { url?: unknown } | null)?.url
  return typeof url === 'string' && urlCarriesSecret(url)
}

export const SECRET_PAGE_PROBLEM = msg`网址里有密钥，改掉才能用和分享`

/** 要存下来的定义（新建、保存、导入、编辑器里）：形状对，还不能带密钥。 */
export function checkNewPage(value: unknown): ReturnType<typeof checkPageShape> {
  const check = checkPageShape(value)
  if (!pageHasSecret(value)) return check
  const secret = { path: 'url', problem: SECRET_PAGE_PROBLEM }
  return { ok: false, issues: check.ok ? [secret] : [...check.issues, secret] }
}

function checkEmbed(
  name: string,
  value: unknown,
  issues: PageIssue[],
): { ok: true; definition: PageDefinition } | { ok: false; issues: PageIssue[] } {
  const url = typeof value === 'string' ? value.trim() : ''
  const checked = checkTemplate({ preset: null, url, zoom: DEFAULT_ZOOM }, { appOrigin: '', loopbackHttp: true })
  if (!checked.ok) issues.push({ path: 'url', problem: checked.reason })
  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, definition: { name, template: 'embed', dataset: '', url, columns: [], filters: [] } }
}

/**
 * 只看形状（不知道数据集的字段时也能查）：名字、模板、数据集编号、各项的写法与上限。
 * 导入与解码存档时用它；字段对不对得上由 checkPageFields 在拿到数据集说明后再查。
 */
export function checkPageShape(
  value: unknown,
): { ok: true; definition: PageDefinition } | { ok: false; issues: PageIssue[] } {
  const issues: PageIssue[] = []
  const add = (path: string, problem: Problem) => issues.push({ path, problem })
  if (!isRecord(value)) return { ok: false, issues: [{ path: '', problem: msg`页面定义要是一个对象` }] }
  const name = typeof value.name === 'string' ? value.name.trim() : ''
  if (name.length === 0 || name.length > MAX_PAGE_NAME) add('name', msg`名字要 1 到 ${MAX_PAGE_NAME} 个字`)
  const template = value.template
  if (!PAGE_TEMPLATES.includes(template as PageTemplate))
    add('template', msg`模板要是维度热度榜、指标排名榜、明细表或 URL 嵌入页`)
  if (template === 'embed') return checkEmbed(name, value.url, issues)
  if (typeof value.dataset !== 'string' || !DATASET_ID.test(value.dataset)) add('dataset', msg`要选一个数据集`)
  const columns = Array.isArray(value.columns) ? value.columns : []
  if (value.columns !== undefined && !Array.isArray(value.columns)) add('columns', msg`列要是一串字段名`)
  if (columns.length > MAX_PAGE_ITEMS) add('columns', msg`列最多 ${MAX_PAGE_ITEMS} 个`)
  columns.forEach((column, index) => {
    if (!isFieldName(column)) add(`columns.${index}`, msg`列要写字段名`)
    else if (columns.indexOf(column) !== index) add(`columns.${index}`, msg`这一列重复了`)
  })
  if (value.dimension !== undefined && !isFieldName(value.dimension)) add('dimension', msg`分组要写字段名`)
  if (value.rankBy !== undefined && !isFieldName(value.rankBy)) add('rankBy', msg`排名要写字段名`)
  const metrics = Array.isArray(value.metrics) ? value.metrics : []
  if (value.metrics !== undefined && !Array.isArray(value.metrics)) add('metrics', msg`指标要是一串「字段 + 算法」`)
  if (metrics.length > MAX_PAGE_ITEMS) add('metrics', msg`指标最多 ${MAX_PAGE_ITEMS} 个`)
  const metricKeys: string[] = []
  metrics.forEach((metric, index) => {
    if (!isRecord(metric) || !isFieldName(metric.field)) return add(`metrics.${index}.field`, msg`指标要写字段名`)
    if (!PAGE_AGGREGATES.includes(metric.op as PageMetric['op']))
      return add(`metrics.${index}.op`, msg`算法要是平均、最大或最小`)
    const key = metricKey(metric as PageMetric)
    if (metricKeys.includes(key)) add(`metrics.${index}.field`, msg`这一项指标重复了`)
    metricKeys.push(key)
  })
  const filters = Array.isArray(value.filters) ? value.filters : []
  if (value.filters !== undefined && !Array.isArray(value.filters)) add('filters', msg`筛选要是一串条件`)
  if (filters.length > MAX_PAGE_ITEMS) add('filters', msg`筛选最多 ${MAX_PAGE_ITEMS} 条`)
  filters.forEach((filter, index) => {
    if (!isRecord(filter) || !isFieldName(filter.field)) return add(`filters.${index}.field`, msg`筛选要写字段名`)
    if (!FILTER_OPS.includes(filter.op as FilterOp)) return add(`filters.${index}.op`, msg`比较方式不认得`)
    const given = filter.value
    if (opNeedsValue(filter.op as FilterOp)) {
      const okValue =
        (typeof given === 'number' && Number.isFinite(given)) ||
        typeof given === 'boolean' ||
        (typeof given === 'string' && given.trim().length > 0 && given.length <= MAX_PAGE_NAME)
      if (!okValue) add(`filters.${index}.value`, msg`要填比较的值`)
    }
  })
  if (value.sort !== undefined) {
    const sort = value.sort
    if (!isRecord(sort) || typeof sort.field !== 'string' || typeof sort.descending !== 'boolean')
      add('sort.field', msg`排序要写字段与方向`)
  }
  if (value.limit !== undefined) {
    const limit = value.limit
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT)
      add('limit', msg`只看前几行要是 1 到 ${MAX_PAGE_LIMIT} 的整数`)
  }
  if (issues.length > 0) return { ok: false, issues }
  const sort = value.sort as PageDefinition['sort']
  return {
    ok: true,
    definition: {
      name,
      template: template as PageTemplate,
      dataset: value.dataset as string,
      ...(value.dimension !== undefined ? { dimension: value.dimension as string } : {}),
      ...(value.metrics !== undefined
        ? { metrics: (metrics as PageMetric[]).map((metric) => ({ field: metric.field, op: metric.op })) }
        : {}),
      ...(value.rankBy !== undefined ? { rankBy: value.rankBy as string } : {}),
      columns: columns as string[],
      filters: (filters as PageFilter[]).map((filter) => ({
        field: filter.field,
        op: filter.op,
        ...(opNeedsValue(filter.op)
          ? { value: typeof filter.value === 'string' ? filter.value.trim() : filter.value }
          : {}),
      })),
      ...(sort ? { sort: { field: sort.field, descending: sort.descending } } : {}),
      ...(value.limit !== undefined ? { limit: value.limit as number } : {}),
    },
  }
}

/**
 * 对着数据集声明的字段查：每个用到的字段在不在、类型对不对（分组要文字的类别或名称、排名与指标要数值、筛选的值跟字段类型一致）、
 * 模板要的项有没有给。错误逐项指到那一项（path）。
 */
export function checkPageFields(definition: PageDefinition, fields: readonly DatasetField[]): PageIssue[] {
  if (definition.template === 'embed') return []
  const issues: PageIssue[] = []
  const add = (path: string, problem: Problem) => issues.push({ path, problem })
  const byName = new Map(fields.map((field) => [field.name, field]))
  const known = (path: string, name: string): DatasetField | undefined => {
    const field = byName.get(name)
    if (!field) add(path, msg`数据集里没有字段 ${name}`)
    return field
  }
  definition.columns.forEach((name, index) => known(`columns.${index}`, name))
  if (definition.template === 'dimension') {
    if (!definition.dimension) add('dimension', msg`维度热度榜要选一个分组字段`)
    else {
      const field = known('dimension', definition.dimension)
      if (field && !dimensionFields(fields).includes(field))
        add('dimension', msg`分组要选文字的类别或名称字段（${field.name} 不是）`)
    }
    ;(definition.metrics ?? []).forEach((metric, index) => {
      const field = known(`metrics.${index}.field`, metric.field)
      if (field && field.type !== 'number') add(`metrics.${index}.field`, msg`指标要选数值字段（${field.name} 不是）`)
    })
  } else if (definition.metrics?.length) add('metrics', msg`只有维度热度榜有指标`)
  if (definition.template === 'ranking') {
    if (!definition.rankBy) add('rankBy', msg`指标排名榜要选一个排名字段`)
    else {
      const field = known('rankBy', definition.rankBy)
      if (field && field.type !== 'number') add('rankBy', msg`排名要选数值字段（${field.name} 不是）`)
    }
  }
  if (definition.template !== 'dimension' && definition.columns.length === 0) add('columns', msg`至少选一列`)
  definition.filters.forEach((filter, index) => {
    const field = known(`filters.${index}.field`, filter.field)
    if (!field) return
    if (!filterOpsFor(field).includes(filter.op)) return add(`filters.${index}.op`, msg`${field.name} 不能这样比较`)
    if (!opNeedsValue(filter.op)) return
    const given = filter.value
    if (field.type === 'number' && typeof given !== 'number') add(`filters.${index}.value`, msg`要填一个数`)
    if (field.type === 'text' && typeof given !== 'string') add(`filters.${index}.value`, msg`要填文字`)
    if (field.type === 'boolean' && typeof given !== 'boolean') add(`filters.${index}.value`, msg`要选是或否`)
  })
  if (definition.sort) {
    const sortable =
      definition.template === 'dimension'
        ? [COUNT_KEY, ...(definition.metrics ?? []).map(metricKey)]
        : fields.map((field) => field.name)
    if (!sortable.includes(definition.sort.field)) add('sort.field', msg`排序的列不在这张页里`)
  }
  return issues
}

// ---- 存在偏好里的清单 ----

function decodeOff(value: unknown): PageOff | undefined {
  if (!isRecord(value) || typeof value.at !== 'number' || !Number.isFinite(value.at)) return undefined
  if (value.by === 'user') return { by: 'user', at: value.at }
  if (value.by === 'load' && typeof value.reason === 'string') return { by: 'load', at: value.at, reason: value.reason }
  return undefined
}

/** 偏好里存的清单：形状不对的整项丢掉（不迁移，同 decodeMyTools）。 */
export function decodeUserPages(value: unknown): UserPage[] {
  if (!Array.isArray(value)) return []
  const out: UserPage[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== 'string' || !PAGE_ID.test(item.id)) continue
    if (out.some((page) => page.id === item.id)) continue
    // 启停是必填布尔：缺了或写错就当坏项，不猜成启用（猜错会把停掉的页面放回目录）。
    if (typeof item.enabled !== 'boolean') continue
    const check = checkPageShape(item.definition)
    if (!check.ok) continue
    const off = decodeOff(item.off)
    const { enabled } = item
    out.push({ id: item.id, enabled, ...(!enabled && off ? { off } : {}), definition: check.definition })
    if (out.length >= MAX_USER_PAGES) break
  }
  return out
}

export type UserPageAction =
  | { type: 'create'; definition: unknown }
  | { type: 'update'; id: string; definition: unknown }
  | { type: 'delete'; id: string }
  /** 启停：停用的不进目录、不取数，停用原因写「你在 at 停用」。 */
  | { type: 'enable'; id: string; enabled: boolean }
  /** 装载失败自动停用：页面打开时发现数据集的字段对不上了，带原因。 */
  | { type: 'fail'; id: string; reason: string }
  /** 导入一份导出的文件（JSON 文字），成功的结果 id 是新页。 */
  | { type: 'import'; text: string }

export type UserPageResult = { ok: true; id?: string } | { ok: false; issues: PageIssue[] }

const fail = (list: readonly UserPage[], issues: PageIssue[]) => ({
  list: list as UserPage[],
  result: { ok: false, issues } as UserPageResult,
})
const nameTaken = (list: readonly UserPage[], name: string, except?: string) =>
  list.some((page) => page.id !== except && page.definition.name.toLowerCase() === name.toLowerCase())

/** 唯一修改入口：吃当前清单和动作，吐新清单（失败时原样返回同一个数组）和结果。now 是停用时记的时刻（由调用方给，这里不取时间）。 */
export function applyUserPageAction(
  list: readonly UserPage[],
  action: UserPageAction,
  newId: () => string,
  now = 0,
): { list: UserPage[]; result: UserPageResult } {
  if (!isRecord(action)) return fail(list, [{ path: '', problem: msg`动作不合法` }])
  if (action.type === 'import') {
    const parsed = parsePageFile(action.text)
    if (!parsed.ok) return fail(list, parsed.issues)
    return applyUserPageAction(list, { type: 'create', definition: parsed.definition }, newId, now)
  }
  if (action.type === 'create') {
    const check = checkNewPage(action.definition)
    if (!check.ok) return fail(list, check.issues)
    if (list.length >= MAX_USER_PAGES)
      return fail(list, [{ path: '', problem: msg`自建页面满了（最多 ${MAX_USER_PAGES} 张），先删几张` }])
    const name = check.definition.name
    if (nameTaken(list, name)) return fail(list, [{ path: 'name', problem: msg`已经有叫「${name}」的页面` }])
    const id = `pg-${newId()}`
    if (!PAGE_ID.test(id)) return fail(list, [{ path: '', problem: msg`新页面的编号不合法` }])
    return { list: [...list, { id, enabled: true, definition: check.definition }], result: { ok: true, id } }
  }
  const found = list.find((page) => page.id === action.id)
  if (!found) return fail(list, [{ path: '', problem: msg`没有这张页面` }])
  const replace = (next: UserPage) => list.map((page) => (page === found ? next : page))
  if (action.type === 'delete') return { list: list.filter((page) => page !== found), result: { ok: true } }
  if (action.type === 'update') {
    const check = checkNewPage(action.definition)
    if (!check.ok) return fail(list, check.issues)
    const name = check.definition.name
    if (nameTaken(list, name, found.id)) return fail(list, [{ path: 'name', problem: msg`已经有叫「${name}」的页面` }])
    // 改过定义的页面重新启用：装载失败多半是字段对不上，改好了就该再试一次；人手动停的保持停着。
    const next: UserPage =
      found.off?.by === 'load'
        ? { id: found.id, enabled: true, definition: check.definition }
        : { ...found, definition: check.definition }
    return { list: replace(next), result: { ok: true, id: found.id } }
  }
  if (action.type === 'enable') {
    if (found.enabled === action.enabled) return { list: list as UserPage[], result: { ok: true, id: found.id } }
    const next: UserPage = action.enabled
      ? { id: found.id, enabled: true, definition: found.definition }
      : { ...found, enabled: false, off: { by: 'user', at: now } }
    return { list: replace(next), result: { ok: true, id: found.id } }
  }
  if (action.type === 'fail') {
    if (!found.enabled) return { list: list as UserPage[], result: { ok: true, id: found.id } }
    return {
      list: replace({ ...found, enabled: false, off: { by: 'load', at: now, reason: action.reason } }),
      result: { ok: true, id: found.id },
    }
  }
  return fail(list, [{ path: '', problem: msg`动作不合法` }])
}

// ---- 导出与导入 ----

/** 导出文件的格式标记：认它才收，别的 JSON（工作区、工具定义）导进来会说清不是页面文件。 */
export const PAGE_FILE_FORMAT = 'katana.page'
export const PAGE_FILE_VERSION = 1

/**
 * 导出成一份文件（JSON 文字）：只有定义，不带启停状态、编号，也没有任何密钥（定义里只有数据集编号与字段名，取数走导入那边自己的连接）。
 */
export function exportPage(page: Pick<UserPage, 'definition'>): string {
  if (pageHasSecret(page.definition)) throw new Error('网址里有密钥，不导出')
  return `${JSON.stringify({ format: PAGE_FILE_FORMAT, version: PAGE_FILE_VERSION, page: page.definition }, null, 2)}\n`
}

/** 读一份导出的文件：格式、版本、定义的形状都对才收；字段对不对得上，导入后按当时的数据集再查。 */
export function parsePageFile(
  text: string,
): { ok: true; definition: PageDefinition } | { ok: false; issues: PageIssue[] } {
  if (text.length > MAX_IMPORT_CHARS)
    return {
      ok: false,
      issues: [{ path: '', problem: msg`文件太大了，不像一张页面的导出（最多 ${MAX_IMPORT_CHARS} 个字符）` }],
    }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, issues: [{ path: '', problem: msg`不是 JSON 文件` }] }
  }
  if (!isRecord(value) || value.format !== PAGE_FILE_FORMAT)
    return { ok: false, issues: [{ path: '', problem: msg`不是自建页面的导出文件` }] }
  if (value.version !== PAGE_FILE_VERSION)
    return { ok: false, issues: [{ path: '', problem: msg`导出文件的版本不认得（${String(value.version)}）` }] }
  return checkNewPage(value.page)
}
