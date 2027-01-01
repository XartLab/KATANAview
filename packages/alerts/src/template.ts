// SPDX-License-Identifier: AGPL-3.0-only
import type { TriggerWatch } from './watch.ts'

// 告警消息占位符渲染（CAP-05）：纯函数、无 DOM / Node 依赖，浏览器端弹窗与本机服务 Webhook 共用。
// 对齐 TradingView 告警消息占位符语法（{{ticker}}、{{exchange}}、{{interval}}、{{close}}、{{time}}、{{plot_0}} 等），
// 使用 Object.hasOwn 严格查表防原型链污染；未知占位符原样保留；JSON 模式下按是否在引号内自动做字符串转义或 null 回落。

/** 触发时 K 线快照（按 K 线判定的提醒带入，供 {{open}}/{{high}}/{{low}}/{{close}}/{{volume}} 渲染）。 */
export type AlertBarSnapshot = {
  open: number
  high: number
  low: number
  close: number
  volume?: number
}

/** 占位符渲染上下文。 */
export type AlertTemplateContext = {
  symbol: string
  condition: string
  last: number
  price?: number
  upper?: number | null
  at: number
  now?: number
  alertId?: string
  alertName?: string
  interval?: string
  value?: number | null
  bound?: number | null
  ohlcv?: AlertBarSnapshot
  plots?: readonly (number | null | undefined)[]
}

export type AlertTemplateOptions = {
  /** 为 true 时按 JSON 上下文安全转义：引号内转义字符串内容，引号外缺省数值输出 null、文本输出带引号的 JSON 字符串。 */
  json?: boolean
}

/** 支持的所有标准占位符名（另支持动态 {{plot_0}}..{{plot_15}}）。 */
export const ALERT_PLACEHOLDERS = [
  'symbol',
  'ticker',
  'exchange',
  'interval',
  'price',
  'last',
  'open',
  'high',
  'low',
  'close',
  'volume',
  'value',
  'bound',
  'time',
  'timenow',
  'condition',
  'alert.id',
  'alert.name',
  'plot_0',
] as const

export type AlertPlaceholder = (typeof ALERT_PLACEHOLDERS)[number]

/** Trigger / AlertNotice 的公共最小结构，便于前端与服务端共用上下文构造。 */
export type AlertTriggerLike = {
  alert?: string
  symbol: string
  condition: string
  price: number
  upper?: number | null
  last: number
  at: number
  watch?: Pick<TriggerWatch, 'label' | 'interval' | 'bar' | 'value' | 'bound' | 'ohlcv'>
}

const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g
const PLOT_KEY_RE = /^plot_(0|[1-9]\d*)$/
const MAX_PLOT_INDEX = 15
const MAX_DATE_MS = 8.64e15

const KNOWN_PLACEHOLDERS: ReadonlySet<string> = new Set<string>(ALERT_PLACEHOLDERS)
const NUMERIC_PLACEHOLDERS: ReadonlySet<string> = new Set<string>([
  'price',
  'last',
  'open',
  'high',
  'low',
  'close',
  'volume',
  'value',
  'bound',
  'plot_0',
])

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const formatNumber = (value: number | null | undefined): string => {
  if (!finite(value)) return ''
  const normalized = Number(value.toPrecision(12))
  return Object.is(normalized, -0) ? '0' : String(normalized)
}

const formatIso = (ms: number | undefined): string =>
  finite(ms) && Math.abs(ms) <= MAX_DATE_MS ? new Date(ms).toISOString() : ''

const splitSymbol = (symbol: string): { ticker: string; exchange: string } => {
  const dot = symbol.lastIndexOf('.')
  if (dot <= 0 || dot === symbol.length - 1) return { ticker: symbol, exchange: '' }
  return { ticker: symbol.slice(0, dot), exchange: symbol.slice(dot + 1) }
}

const escapeJsonStringContent = (value: string): string => JSON.stringify(value).slice(1, -1)

const parsePlotIndex = (key: string): number | null => {
  const match = PLOT_KEY_RE.exec(key)
  if (!match) return null
  const idx = Number(match[1])
  return Number.isInteger(idx) && idx >= 0 && idx <= MAX_PLOT_INDEX ? idx : null
}

/** 某个占位符键名是否属于已定义的标准占位符或合法的 plot_0..plot_15。 */
export const isKnownAlertPlaceholder = (key: string): boolean =>
  KNOWN_PLACEHOLDERS.has(key) || parsePlotIndex(key) !== null

/** 模板里是否包含至少一个已识别的 `{{key}}` 占位符（未知 `{{TODO}}` 不触发覆盖）。 */
export function hasAlertPlaceholders(template: string): boolean {
  const re = new RegExp(PLACEHOLDER_RE.source, 'g')
  for (let match = re.exec(template); match !== null; match = re.exec(template)) {
    if (isKnownAlertPlaceholder(match[1]!)) return true
  }
  return false
}

/** 判断文本是否为 JSON 对象/数组结构的 Webhook 模板（首尾分别为 `{...}` 或 `[...]`）。 */
export function isJsonAlertTemplate(template: string): boolean {
  const trimmed = template.trim()
  if (trimmed.startsWith('{{')) return false
  if (!((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))))
    return false
  const probe = trimmed.replace(new RegExp(PLACEHOLDER_RE.source, 'g'), '0')
  try {
    const parsed: unknown = JSON.parse(probe)
    return typeof parsed === 'object' && parsed !== null
  } catch {
    return false
  }
}

/** 提取模板里出现过的占位符键名（按首次出现顺序去重）。 */
export function extractAlertPlaceholders(template: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const re = new RegExp(PLACEHOLDER_RE.source, 'g')
  for (let match = re.exec(template); match !== null; match = re.exec(template)) {
    const key = match[1]!
    if (!seen.has(key)) {
      seen.add(key)
      out.push(key)
    }
  }
  return out
}

/** 从触发记录（AlertTrigger 或服务端的 AlertNotice）构造标准占位符上下文。 */
export function alertContextFromTrigger(
  trigger: AlertTriggerLike,
  extra?: { now?: number; alertName?: string; plots?: readonly (number | null | undefined)[] },
): AlertTemplateContext {
  return {
    symbol: trigger.symbol,
    condition: trigger.condition,
    last: trigger.last,
    price: trigger.price,
    upper: trigger.upper ?? null,
    at: trigger.at,
    now: extra?.now ?? trigger.at,
    ...(trigger.alert !== undefined ? { alertId: trigger.alert } : {}),
    ...(extra?.alertName !== undefined
      ? { alertName: extra.alertName }
      : trigger.watch?.label !== undefined
        ? { alertName: trigger.watch.label }
        : {}),
    ...(trigger.watch?.interval !== undefined ? { interval: trigger.watch.interval } : {}),
    value: trigger.watch?.value ?? null,
    bound: trigger.watch?.bound ?? (finite(trigger.price) ? trigger.price : null),
    ...(trigger.watch?.ohlcv ? { ohlcv: trigger.watch.ohlcv } : {}),
    ...(extra?.plots ? { plots: extra.plots } : {}),
  }
}

/** 判断 offset 位置是否位于 JSON 双引号字符串内部（按转义字符扫描前文）。 */
function insideJsonQuotes(template: string, offset: number): boolean {
  let inQuotes = false
  let escaped = false
  for (let i = 0; i < offset; i++) {
    const ch = template[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (inQuotes && ch === '\\') {
      escaped = true
      continue
    }
    if (ch === '"') inQuotes = !inQuotes
  }
  return inQuotes
}

/** 将模板中的 `{{placeholder}}` 替换为上下文里的实测值；未知键原样保留，不查原型链。 */
export function renderAlertMessage(
  template: string,
  context: AlertTemplateContext,
  options: AlertTemplateOptions = {},
): string {
  if (!template) return ''
  const { ticker, exchange } = splitSymbol(context.symbol)
  const ohlcv = context.ohlcv
  const plot0 = context.plots?.[0] ?? context.value
  const values: Record<string, string> = Object.assign(Object.create(null) as Record<string, string>, {
    symbol: context.symbol,
    ticker,
    exchange,
    interval: context.interval ?? '',
    price: formatNumber(finite(context.price) ? context.price : context.last),
    last: formatNumber(context.last),
    open: formatNumber(ohlcv?.open),
    high: formatNumber(ohlcv?.high),
    low: formatNumber(ohlcv?.low),
    close: formatNumber(ohlcv ? ohlcv.close : context.last),
    volume: formatNumber(ohlcv?.volume),
    value: formatNumber(context.value),
    bound: formatNumber(context.bound ?? (finite(context.price) ? context.price : null)),
    time: formatIso(context.at),
    timenow: formatIso(context.now ?? context.at),
    condition: context.condition,
    'alert.id': context.alertId ?? '',
    'alert.name': context.alertName ?? '',
    plot_0: formatNumber(plot0),
  })

  const encode = (raw: string, isNumeric: boolean, offset: number): string => {
    if (!options.json) return raw
    if (insideJsonQuotes(template, offset)) return escapeJsonStringContent(raw)
    if (isNumeric) return raw === '' ? 'null' : raw
    return JSON.stringify(raw)
  }

  const re = new RegExp(PLACEHOLDER_RE.source, 'g')
  return template.replace(re, (match, key: string, offset: number) => {
    if (Object.hasOwn(values, key)) return encode(values[key]!, NUMERIC_PLACEHOLDERS.has(key), offset)
    const idx = parsePlotIndex(key)
    if (idx !== null) return encode(formatNumber(context.plots?.[idx]), true, offset)
    return match
  })
}
