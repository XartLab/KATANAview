// SPDX-License-Identifier: AGPL-3.0-only
import type { TriggerWatch } from './watch.ts'

// 告警消息占位符渲染（CAP-05）：纯函数、无 DOM / Node 依赖，浏览器端弹窗与本机服务 Webhook 共用。
// 对齐 TradingView 告警消息占位符语法（{{ticker}}、{{exchange}}、{{interval}}、{{close}}、{{time}}、{{plot_0}} 等），
// 使用 Object.hasOwn 严格查表防原型链污染；未知占位符原样保留；支持可选 JSON 字符串转义模式。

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
  /** 为 true 时对替换出的文本值做 JSON 字符串内容转义（不含外层引号），防止双引号或换行破坏 JSON 载荷。 */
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
const PLOT_KEY_RE = /^plot_(\d+)$/
const MAX_PLOT_INDEX = 15

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const formatNumber = (value: number | null | undefined): string =>
  finite(value) ? String(Number(value.toPrecision(12))) : ''

const formatIso = (ms: number | undefined): string => (finite(ms) ? new Date(ms).toISOString() : '')

const splitSymbol = (symbol: string): { ticker: string; exchange: string } => {
  const dot = symbol.lastIndexOf('.')
  if (dot <= 0) return { ticker: symbol, exchange: '' }
  return { ticker: symbol.slice(0, dot), exchange: symbol.slice(dot + 1) }
}

const escapeJsonValue = (value: string): string => JSON.stringify(value).slice(1, -1)

/** 模板里是否至少包含一个 `{{key}}` 占位符。 */
export function hasAlertPlaceholders(template: string): boolean {
  PLACEHOLDER_RE.lastIndex = 0
  return PLACEHOLDER_RE.test(template)
}

/** 提取模板里出现过的占位符键名（按首次出现顺序去重）。 */
export function extractAlertPlaceholders(template: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  PLACEHOLDER_RE.lastIndex = 0
  for (let match = PLACEHOLDER_RE.exec(template); match !== null; match = PLACEHOLDER_RE.exec(template)) {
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

/** 将模板中的 `{{placeholder}}` 替换为上下文里的实测值；未知键原样保留，不查原型链。 */
export function renderAlertMessage(
  template: string,
  context: AlertTemplateContext,
  options: AlertTemplateOptions = {},
): string {
  if (!template) return ''
  const { ticker, exchange } = splitSymbol(context.symbol)
  const ohlcv = context.ohlcv
  const plot0 = context.plots && context.plots.length > 0 ? context.plots[0] : context.value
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

  const encode = (raw: string) => (options.json ? escapeJsonValue(raw) : raw)

  return template.replace(PLACEHOLDER_RE, (match, key: string) => {
    if (Object.hasOwn(values, key)) return encode(values[key]!)
    const plotMatch = PLOT_KEY_RE.exec(key)
    if (plotMatch) {
      const idx = Number(plotMatch[1])
      if (Number.isInteger(idx) && idx >= 0 && idx <= MAX_PLOT_INDEX) {
        return encode(formatNumber(context.plots?.[idx]))
      }
    }
    return match
  })
}
