// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450）的两头：标准参数 → 上游请求，上游响应 → 标准行。都是纯函数，配置先经 config.ts 校验过。
// - 请求：GET 把参数放在查询串，POST 放进 JSON 正文（照 TSP 的请求约定）；固定参数（query）总在查询串里；鉴权的 token 按配置放请求头或查询串。
// - 响应：沿 response_path 找到行数组，每行按 field_map 取上游字段（可以是点分路径），按 formats 换成标准单位：
//   百分比一律成「3.66 表示 3.66%」，金额成元，量成股，时间成毫秒 epoch，代码成 ref（600519.XSHG）。没映射的标准字段是 null。
//   空值（null、''、'-'）是 null；认不出的值不猜，整张表报 format_changed（照 A 股连接器的做法，不悄悄丢行或填 0）。

import { boardOf } from '@katanaview/market/rules'
import type { DatasetDefinition, DatasetField, DatasetCell, DatasetRow } from '@katanaview/market/wire/dataset'
import { UpstreamError } from '../http.ts'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { TEMPLATE_PREFIX, type CustomAuth, type CustomDatasetConfig } from './config.ts'
import { pick } from './records.ts'
import { timeToNs, writeTime } from './values.ts'

const BEIJING = 8 * 3_600_000

export type UpstreamRequest = { url: string; method: 'GET' | 'POST'; headers: Record<string, string>; body?: string }

const VENUE_SUFFIX: Readonly<Record<string, string>> = { XSHG: 'SH', XSHE: 'SZ', BJSE: 'BJ' }
const SUFFIX_VENUE: Readonly<Record<string, string>> = { SH: 'XSHG', SZ: 'XSHE', BJ: 'BJSE' }

/** 代码对应的 {base}、{quote}（配置的 instruments）；没有这个品种是 undefined。 */
export type SymbolCatalog = (code: string) => { base: string; quote: string } | undefined

/** ref（600519.XSHG）→ 上游的写法。as_is 与 code 都是只取代码；模板里 {base}、{quote} 要品种在 catalog 里，不在就抛 Error（调用方当 unknown_instrument）。 */
export function writeSymbol(ref: string, format: string, catalog?: SymbolCatalog): string {
  const dot = ref.lastIndexOf('.')
  const code = ref.slice(0, dot)
  const venue = ref.slice(dot + 1)
  if (format === 'code' || format === 'as_is') return code
  if (format === 'suffix') return `${code}.${VENUE_SUFFIX[venue] ?? venue.toUpperCase()}`
  if (format === 'prefix') return `${(VENUE_SUFFIX[venue] ?? venue).toLowerCase()}${code}`
  if (format.startsWith(TEMPLATE_PREFIX)) {
    const entry = catalog?.(code)
    return format.slice(TEMPLATE_PREFIX.length).replace(/\{(\w+)\}/g, (_, name: string) => {
      if (name === 'code') return code
      if (name === 'venue') return venue
      if (name === 'ref') return ref
      const value = entry?.[name as 'base' | 'quote']
      if (value === undefined) throw new Error(`no ${name} for ${code}`)
      return value
    })
  }
  return ref
}

/**
 * 上游的写法 → ref；认不出是 null。6 位代码只认股票（按板块规则找交易所），指数的代码沪深重号，要用带交易所的写法。
 * as_is 是上游的值原样当代码，场所用 venue（配置给的）；没有 venue 认不出。
 */
export function readSymbol(text: string, format: string, venue?: string): string | null {
  const value = text.trim()
  if (format === 'as_is') return value !== '' && venue ? `${value}.${venue}` : null
  if (format === 'ref') return /^\S+\.[A-Z][A-Z0-9]{2,15}$/.test(value) ? value : null
  if (format === 'code') {
    if (!/^\d{6}$/.test(value)) return null
    const found = ['XSHG', 'XSHE', 'BJSE'].find((candidate) => boardOf(candidate, value))
    return found ? `${value}.${found}` : null
  }
  if (format === 'suffix') {
    const match = /^(\d{6})\.(SH|SZ|BJ)$/i.exec(value)
    return match ? `${match[1]}.${SUFFIX_VENUE[match[2].toUpperCase()]}` : null
  }
  if (format === 'prefix') {
    const match = /^(sh|sz|bj)(\d{6})$/i.exec(value)
    return match ? `${match[2]}.${SUFFIX_VENUE[match[1].toUpperCase()]}` : null
  }
  return null
}

/** 模板写法读上游的一行：{名字} 取这一行的字段，拼成代码，场所用 venue；有字段缺了是 null。 */
export function readTemplateSymbol(row: unknown, format: string, venue: string | undefined): string | null {
  if (!venue) return null
  let missing = false
  const code = format.slice(TEMPLATE_PREFIX.length).replace(/\{([^{}]+)\}/g, (_, path: string) => {
    const value = pick(row, path)
    if (typeof value === 'string' || typeof value === 'number') return String(value)
    missing = true
    return ''
  })
  return missing || code === '' ? null : `${code}.${venue}`
}

const TIME_PARAMS = new Set(['from', 'to', 'start', 'end'])

/**
 * 一个标准参数的值 → 上游的写法。时间窗参数（from、to 是毫秒数，start、end 是纳秒 bigint）按 format 写，没写 format 的毫秒数原样传；
 * values 把标准值换成上游的值。
 */
export function writeParam(
  name: string,
  value: unknown,
  format: string | undefined,
  values?: Readonly<Record<string, string>>,
  catalog?: SymbolCatalog,
): string {
  if (TIME_PARAMS.has(name) && format && (typeof value === 'bigint' || typeof value === 'number')) {
    const ns = typeof value === 'bigint' ? value : msToNs(Math.round(value))
    return writeTime(ns, format, name === 'to' || name === 'end' ? 'up' : 'down')
  }
  const text =
    typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint'
      ? String(value)
      : JSON.stringify(value)
  if (values && text in values) return values[text]
  if ((name === 'date' || name === 'startDate' || name === 'endDate') && format === 'compact_date')
    return text.replaceAll('-', '')
  if (name === 'symbol' && format) return writeSymbol(text, format, catalog)
  return text
}

/** 鉴权的 token 放进请求头或查询串。 */
export function applyAuth(auth: CustomAuth, headers: Record<string, string>, url: URL, token?: string): void {
  if (auth.type === 'none') return
  if (!token) throw new Error('missing token')
  if (auth.type === 'bearer') headers.Authorization = `Bearer ${token}`
  if (auth.type === 'header') headers[auth.header] = token
  if (auth.type === 'query') url.searchParams.set(auth.param, token)
}

/** 标准参数（已按标准定义校验过）→ 上游请求。auth 不是 none 时必须给 token。 */
export function buildRequest(
  dataset: Pick<CustomDatasetConfig, 'url' | 'method' | 'params' | 'query'>,
  auth: CustomAuth,
  params: Record<string, unknown>,
  token?: string,
  catalog?: SymbolCatalog,
  /** 不属于标准参数、直接按上游名字加上的参数（分页的游标、品种分片）。 */
  extra: Readonly<Record<string, string>> = {},
): UpstreamRequest {
  const url = new URL(dataset.url)
  for (const [key, value] of Object.entries(dataset.query)) url.searchParams.set(key, String(value))
  const upstream: Record<string, string> = { ...extra }
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined) continue
    const mapping = dataset.params[name]
    const target = typeof mapping === 'string' ? mapping : (mapping?.name ?? name)
    const object = typeof mapping === 'string' ? undefined : mapping
    upstream[target] = writeParam(name, value, object?.format, object?.values, catalog)
  }
  const headers: Record<string, string> = { Accept: 'application/json' }
  applyAuth(auth, headers, url, token)
  if (dataset.method === 'GET') {
    for (const [key, value] of Object.entries(upstream)) url.searchParams.set(key, value)
    return { url: url.toString(), method: 'GET', headers }
  }
  headers['Content-Type'] = 'application/json'
  return { url: url.toString(), method: 'POST', headers, body: JSON.stringify(upstream) }
}

// 下面抛的原因都直接写在 new UpstreamError(…) 里（决策记录 0034 只放行这里的中文）。
export const isEmpty = (value: unknown) => value === null || value === undefined || value === '' || value === '-'

export const NUMBER_SCALE: Readonly<Record<string, number>> = {
  percent: 1,
  fraction: 100,
  CNY: 1,
  '10kCNY': 10_000,
  '100mCNY': 100_000_000,
  shares: 1,
  lots: 100,
}

export function readTime(value: unknown, format: string): number | null {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  switch (format) {
    case 'epoch_us':
    case 'epoch_ns': {
      const ns = timeToNs(text, format)
      return ns === null ? null : Number(ns) / 1_000_000
    }
    case 'epoch_ms':
    case 'epoch_s': {
      const parsed = Number(text)
      if (text === '' || !Number.isFinite(parsed)) return null
      return format === 'epoch_s' ? parsed * 1000 : parsed
    }
    case 'iso':
      // 要带时区（Z 或 ±hh:mm），不然 Date.parse 按本机时区算，换台机器就差几个小时。
      return /(Z|[+-]\d{2}:?\d{2})$/.test(text) ? Date.parse(text) || null : null
    case 'beijing_datetime': {
      const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?$/.exec(text)
      return match ? Date.parse(`${match[1]}T${match[2]}${match[3] ?? ':00'}Z`) - BEIJING : null
    }
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : null
    case 'compact_date':
      return /^\d{8}$/.test(text)
        ? Date.parse(`${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}T00:00:00Z`)
        : null
    default:
      return null
  }
}

/** 一格上游的值 → 标准的值；认不出抛 format_changed。 */
function readCell(
  field: DatasetField,
  value: unknown,
  format: string | undefined,
  context: { venue?: string; row: unknown },
): DatasetCell {
  const templated = field.name === 'symbol' && format?.startsWith(TEMPLATE_PREFIX)
  if (isEmpty(value) && !templated) return null
  const fail = () =>
    new UpstreamError(
      `自定义数据源的响应对不上配置：${field.name} 的值 ${JSON.stringify(value)} 认不出`,
      'format_changed',
    )
  if (field.type === 'time') {
    const time = readTime(value, format ?? '')
    if (time === null || !Number.isFinite(time)) throw fail()
    return time
  }
  if (field.name === 'symbol') {
    const ref = templated
      ? readTemplateSymbol(context.row, format!, context.venue)
      : typeof value === 'string' || typeof value === 'number'
        ? readSymbol(String(value), format ?? '', context.venue)
        : null
    if (!ref) throw fail()
    return ref
  }
  if (field.type === 'number') {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN
    if (!Number.isFinite(parsed)) throw fail()
    return format ? parsed * (NUMBER_SCALE[format] ?? 1) : parsed
  }
  if (field.type === 'boolean') {
    if (value === true || value === 1 || value === '1' || value === 'true') return true
    if (value === false || value === 0 || value === '0' || value === 'false') return false
    throw fail()
  }
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  throw fail()
}

/** 上游响应（已解出的 JSON）→ 标准行，列的顺序照标准定义。 */
export function mapRows(
  definition: DatasetDefinition,
  dataset: CustomDatasetConfig,
  payload: unknown,
  venue?: string,
): DatasetRow[] {
  const list = pick(payload, dataset.response_path)
  if (!Array.isArray(list))
    throw new UpstreamError(
      `自定义数据源的响应对不上配置：response_path「${dataset.response_path}」那里不是数组`,
      'format_changed',
    )
  const sources = new Map(Object.entries(dataset.field_map).map(([upstream, target]) => [target, upstream]))
  return list.map((item) => {
    if (!item || typeof item !== 'object')
      throw new UpstreamError(`自定义数据源的响应对不上配置：行不是对象`, 'format_changed')
    const row: DatasetRow = {}
    for (const field of definition.fields) {
      const upstream = sources.get(field.name)
      row[field.name] =
        upstream === undefined
          ? null
          : readCell(field, pick(item, upstream), dataset.formats[field.name], { venue, row: item })
    }
    return row
  })
}
