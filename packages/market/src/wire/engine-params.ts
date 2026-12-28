// SPDX-License-Identifier: AGPL-3.0-only
// 下单策略的参数 schema（#1475，ADR 0042 第 3 条）：策略库条目带一份 JSON Schema 的子集，界面按它生成表单，
// 本机服务在转发 setParams 之前按它校验。自己校验、不加 ajv：只认下面列的写法，遇到别的就整份拒收，错误里写明是哪个键。
// 纯函数，不碰 Node 与 DOM；界面和服务共用。错误文字是稳定的英文（决策记录 0034）。

export type ParamValue = number | string | boolean
export type ParamType = 'number' | 'integer' | 'string' | 'boolean'

export type ParamProperty = {
  type: ParamType
  title?: string
  /** 单位或取值含义，如 USDT、根 K 线；界面接在标题后面。 */
  unit?: string
  description?: string
  enum?: ParamValue[]
  minimum?: number
  maximum?: number
  default?: ParamValue
}

export type ParamsSchema = {
  type: 'object'
  title?: string
  description?: string
  properties: Record<string, ParamProperty>
}

export type ParamsSchemaCheck = { ok: true; schema: ParamsSchema } | { ok: false; errors: string[] }
export type ParamsCheck = { ok: true; params: Record<string, ParamValue> } | { ok: false; errors: string[] }

const PROPERTY_KEYS = new Set(['type', 'title', 'unit', 'description', 'enum', 'minimum', 'maximum', 'default'])
const TOP_KEYS = new Set(['type', 'title', 'description', 'properties'])
const TYPES: readonly string[] = ['number', 'integer', 'string', 'boolean']
const MAX_PROPERTIES = 100
const MAX_ENUM = 100
const MAX_NAME = 128
const MAX_TEXT = 2000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 值是不是这个属性的类型（不看范围）；number 要有限，integer 要整数。 */
function typeError(type: ParamType, value: unknown): string | null {
  switch (type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'must be a finite number'
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value) ? null : 'must be an integer'
    case 'string':
      return typeof value === 'string' ? null : 'must be a string'
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be a boolean'
  }
}

/** 一个值对着一个属性的全部约束；返回错误（没有就是 null）。 */
function valueError(property: ParamProperty, value: unknown): string | null {
  const wrong = typeError(property.type, value)
  if (wrong) return wrong
  const v = value as ParamValue
  if (typeof v === 'number') {
    if (property.minimum !== undefined && v < property.minimum) return `must be >= ${property.minimum}`
    if (property.maximum !== undefined && v > property.maximum) return `must be <= ${property.maximum}`
  }
  if (property.enum && !property.enum.includes(v)) return `must be one of ${JSON.stringify(property.enum)}`
  return null
}

function parseProperty(name: string, raw: unknown, errors: string[]): ParamProperty | null {
  const at = `properties.${name}`
  if (!isRecord(raw)) {
    errors.push(`${at}: must be an object`)
    return null
  }
  const before = errors.length
  for (const key of Object.keys(raw)) if (!PROPERTY_KEYS.has(key)) errors.push(`${at}: unsupported key "${key}"`)
  const type = raw.type
  if (typeof type !== 'string' || !TYPES.includes(type)) {
    errors.push(`${at}.type: must be one of ${TYPES.join(', ')}`)
    return null
  }
  const property: ParamProperty = { type: type as ParamType }
  for (const key of ['title', 'unit', 'description'] as const) {
    const text = raw[key]
    if (text === undefined) continue
    if (typeof text !== 'string' || text.length > MAX_TEXT)
      errors.push(`${at}.${key}: must be a string of at most ${MAX_TEXT} characters`)
    else property[key] = text
  }
  const numeric = type === 'number' || type === 'integer'
  for (const key of ['minimum', 'maximum'] as const) {
    const bound = raw[key]
    if (bound === undefined) continue
    if (!numeric) errors.push(`${at}.${key}: only allowed on number or integer`)
    else if (typeof bound !== 'number' || !Number.isFinite(bound)) errors.push(`${at}.${key}: must be a finite number`)
    else property[key] = bound
  }
  if (property.minimum !== undefined && property.maximum !== undefined && property.minimum > property.maximum)
    errors.push(`${at}.minimum: must not exceed maximum`)
  if (raw.enum !== undefined) {
    const values = raw.enum
    if (!Array.isArray(values) || values.length === 0 || values.length > MAX_ENUM)
      errors.push(`${at}.enum: must be a non-empty array of at most ${MAX_ENUM} values`)
    else {
      const bad = values.findIndex((value) => typeError(property.type, value) !== null)
      if (bad >= 0) errors.push(`${at}.enum[${bad}]: ${typeError(property.type, values[bad])}`)
      else property.enum = values as ParamValue[]
    }
  }
  if (raw.default !== undefined) {
    const wrong = valueError(property, raw.default)
    if (wrong) errors.push(`${at}.default: ${wrong}`)
    else property.default = raw.default as ParamValue
  }
  return errors.length === before ? property : null
}

/** 校验一份参数 schema 是不是我们认的那个子集；通过时返回整理后的 schema。 */
export function parseParamsSchema(input: unknown): ParamsSchemaCheck {
  if (!isRecord(input)) return { ok: false, errors: ['schema: must be an object'] }
  const errors: string[] = []
  for (const key of Object.keys(input)) if (!TOP_KEYS.has(key)) errors.push(`schema: unsupported key "${key}"`)
  if (input.type !== 'object') errors.push('type: must be "object"')
  const schema: ParamsSchema = { type: 'object', properties: {} }
  for (const key of ['title', 'description'] as const) {
    const text = input[key]
    if (text === undefined) continue
    if (typeof text !== 'string' || text.length > MAX_TEXT)
      errors.push(`${key}: must be a string of at most ${MAX_TEXT} characters`)
    else schema[key] = text
  }
  if (!isRecord(input.properties)) errors.push('properties: must be an object')
  else {
    const names = Object.keys(input.properties)
    if (names.length > MAX_PROPERTIES) errors.push(`properties: at most ${MAX_PROPERTIES} properties`)
    const entries: [string, ParamProperty][] = []
    for (const name of names) {
      if (name.length === 0 || name.length > MAX_NAME) {
        errors.push(`properties: names must be 1 to ${MAX_NAME} characters`)
        continue
      }
      const property = parseProperty(name, input.properties[name], errors)
      if (property) entries.push([name, property])
    }
    schema.properties = Object.fromEntries(entries)
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, schema }
}

/**
 * 按 schema 校验一组参数：不认识的键、错类型、越界、不在 enum 里都拒收，每个问题一条。
 * 属性都可以不写（没写的由引擎保持原值）；这里不填默认值。
 */
export function checkParams(schema: ParamsSchema, params: unknown): ParamsCheck {
  if (!isRecord(params)) return { ok: false, errors: ['params: must be an object'] }
  const errors: string[] = []
  const entries: [string, ParamValue][] = []
  for (const key of Object.keys(params)) {
    const property = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined
    if (!property) {
      errors.push(`${key}: unknown parameter`)
      continue
    }
    const wrong = valueError(property, params[key])
    if (wrong) errors.push(`${key}: ${wrong}`)
    else entries.push([key, params[key] as ParamValue])
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, params: Object.fromEntries(entries) }
}
