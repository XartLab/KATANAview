// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450）的两头：标准参数 → 上游请求，上游响应 → 标准行。都是纯函数，配置先经 config.ts 校验过。
// - 请求：GET 把参数放在查询串，POST 放进 JSON 正文（照 TSP 的请求约定）；固定参数（query）总在查询串里；鉴权的 token 按配置放请求头或查询串。
// - 响应：沿 response_path 找到行数组，每行按 field_map 取上游字段（可以是点分路径），按 formats 换成标准单位：
//   百分比一律成「3.66 表示 3.66%」，金额成元，量成股，时间成毫秒 epoch，代码成 ref（600519.XSHG）。没映射的标准字段是 null。
//   空值（null、''、'-'）是 null；认不出的值不猜，整张表报 format_changed（照 A 股连接器的做法，不悄悄丢行或填 0）。

import { boardOf } from '@katanaview/market/rules'
import type { DatasetDefinition, DatasetField, DatasetCell, DatasetRow } from '@katanaview/market/wire/dataset'
import { UpstreamError } from '../http.ts'
import type { CustomAuth, CustomDatasetConfig } from './config.ts'

const BEIJING = 8 * 3_600_000

export type UpstreamRequest = { url: string; method: 'GET' | 'POST'; headers: Record<string, string>; body?: string }

const VENUE_SUFFIX: Readonly<Record<string, string>> = { XSHG: 'SH', XSHE: 'SZ', BJSE: 'BJ' }
const SUFFIX_VENUE: Readonly<Record<string, string>> = { SH: 'XSHG', SZ: 'XSHE', BJ: 'BJSE' }

/** ref（600519.XSHG）→ 上游的写法。 */
export function writeSymbol(ref: string, format: string): string {
  const dot = ref.lastIndexOf('.')
  const code = ref.slice(0, dot)
  const venue = ref.slice(dot + 1)
  if (format === 'code') return code
  if (format === 'suffix') return `${code}.${VENUE_SUFFIX[venue] ?? venue.toUpperCase()}`
  if (format === 'prefix') return `${(VENUE_SUFFIX[venue] ?? venue).toLowerCase()}${code}`
  return ref
}

/** 上游的写法 → ref；认不出是 null。6 位代码只认股票（按板块规则找交易所），指数的代码沪深重号，要用带交易所的写法。 */
export function readSymbol(text: string, format: string): string | null {
  const value = text.trim()
  if (format === 'ref') return /^\S+\.[A-Z][A-Z0-9]{2,15}$/.test(value) ? value : null
  if (format === 'code') {
    if (!/^\d{6}$/.test(value)) return null
    const venue = ['XSHG', 'XSHE', 'BJSE'].find((candidate) => boardOf(candidate, value))
    return venue ? `${value}.${venue}` : null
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

/** 一个标准参数的值 → 上游的写法。 */
function writeParam(name: string, value: unknown, format: string | undefined): string {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : JSON.stringify(value)
  if (name === 'date' && format === 'compact_date') return text.replaceAll('-', '')
  if (name === 'symbol' && format) return writeSymbol(text, format)
  return text
}

/** 标准参数（已按标准定义校验过）→ 上游请求。auth 不是 none 时必须给 token。 */
export function buildRequest(
  dataset: CustomDatasetConfig,
  auth: CustomAuth,
  params: Record<string, unknown>,
  token?: string,
): UpstreamRequest {
  const url = new URL(dataset.url)
  for (const [key, value] of Object.entries(dataset.query)) url.searchParams.set(key, String(value))
  const upstream: Record<string, string> = {}
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined) continue
    const mapping = dataset.params[name]
    const target = typeof mapping === 'string' ? mapping : (mapping?.name ?? name)
    upstream[target] = writeParam(name, value, typeof mapping === 'string' ? undefined : mapping?.format)
  }
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (auth.type !== 'none') {
    if (!token) throw new Error('missing token')
    if (auth.type === 'bearer') headers.Authorization = `Bearer ${token}`
    if (auth.type === 'header') headers[auth.header] = token
    if (auth.type === 'query') url.searchParams.set(auth.param, token)
  }
  if (dataset.method === 'GET') {
    for (const [key, value] of Object.entries(upstream)) url.searchParams.set(key, value)
    return { url: url.toString(), method: 'GET', headers }
  }
  headers['Content-Type'] = 'application/json'
  return { url: url.toString(), method: 'POST', headers, body: JSON.stringify(upstream) }
}

// 下面抛的原因都直接写在 new UpstreamError(…) 里（决策记录 0034 只放行这里的中文）。
const isEmpty = (value: unknown) => value === null || value === undefined || value === '' || value === '-'

/** 点分路径取值；路径上不是对象就是 undefined。 */
function pick(source: unknown, path: string): unknown {
  let at = source
  for (const key of path === '' ? [] : path.split('.')) {
    if (!at || typeof at !== 'object') return undefined
    at = (at as Record<string, unknown>)[key]
  }
  return at
}

const NUMBER_SCALE: Readonly<Record<string, number>> = {
  percent: 1,
  fraction: 100,
  CNY: 1,
  '10kCNY': 10_000,
  '100mCNY': 100_000_000,
  shares: 1,
  lots: 100,
}

function readTime(value: unknown, format: string): number | null {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  switch (format) {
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
function readCell(field: DatasetField, value: unknown, format: string | undefined): DatasetCell {
  if (isEmpty(value)) return null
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
    const ref = typeof value === 'string' || typeof value === 'number' ? readSymbol(String(value), format ?? '') : null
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
export function mapRows(definition: DatasetDefinition, dataset: CustomDatasetConfig, payload: unknown): DatasetRow[] {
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
        upstream === undefined ? null : readCell(field, pick(item, upstream), dataset.formats[field.name])
    }
    return row
  })
}
