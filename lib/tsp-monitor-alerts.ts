// TSP 监控告警推送的数据契约：上游 SSE 事件、告警记录解析、四类监控归类与重连去重。
// 本模块是纯的：没有网络层、没有缓存、没有上游地址解析。网络归 lib/data-management-service.ts，
// 浏览器只订阅 app/api/data-management/alert-stream 代理。
//
// 上游对活跃 TSP 实例（Tick Stock Panel 0.2.1，/openapi.json 与其前端 bundle）核实：
//   · `GET /api/intraday/stream` 是 sse-starlette 的 SSE 端点，同时承载行情更新与告警推送，
//     告警事件名 `strategy_alert`，data 形如 `{"alerts": [...]}`；`: ping - <时间>` 注释帧是心跳。
//   · 告警记录的 `source` 与 `/api/monitor-rules/options` 的 `types` 同一取值域，共六个：
//     signal / price / market / strategy / abnormal / sector。
//   · 触发记录以毫秒 `ts` 为上游主键（`DELETE /api/alerts/{ts}`），去重键在其上再叠加规则与交易品种。
// 规则的定义与求值归属 TSP：本模块只解析与归类，不实现任何规则引擎。

import { isTspResult, type TspParseResult, type TspResult } from './tsp-envelope'
import { fromTspSymbol, isRecord } from './tsp-market-flow'

export const TSP_ALERT_SOURCE = 'TSP 监控告警 · A 股研究数据推送'
export const TSP_ALERT_RECORD_LABEL = '监控告警'
/** 上游 SSE 端点与告警事件名。 */
export const TSP_ALERT_STREAM_PATH = '/api/intraday/stream'
export const TSP_ALERT_UPSTREAM_EVENT = 'strategy_alert'
/** 代理向浏览器重新广播的事件名：上游其余事件（行情、五档、复盘）不属于告警面板。 */
export const TSP_ALERT_PROXY_EVENTS = {
  alerts: 'alerts',
  heartbeat: 'heartbeat',
  streamError: 'stream_error',
} as const

/** 单批推送与面板累积的记录上限：一个异常上游不能把内存撑爆。 */
export const MAX_ALERTS_PER_PUSH = 200
export const MAX_RETAINED_ALERTS = 400
const MAX_ALERT_SIGNALS = 8

/** 四类监控：策略、个股信号、价格波动、市场异动。上游六个规则类型全部落在这四类里。 */
export const TSP_ALERT_CATEGORIES = ['strategy', 'signal', 'price', 'market'] as const
export type TspAlertCategory = (typeof TSP_ALERT_CATEGORIES)[number] | 'other'

export const TSP_ALERT_CATEGORY_LABELS: Record<TspAlertCategory, string> = {
  strategy: '策略',
  signal: '个股信号',
  price: '价格波动',
  market: '市场异动',
  other: '未归类',
}

/**
 * 上游规则类型 → 四类监控。板块监控与异动监控都是市场层面的异动，归入「市场异动」；
 * 上游若新增类型，落到显式的「未归类」而不是被塞进某一类冒充已归类。
 */
const CATEGORY_BY_SOURCE: Record<string, TspAlertCategory> = {
  strategy: 'strategy',
  signal: 'signal',
  price: 'price',
  market: 'market',
  abnormal: 'market',
  sector: 'market',
}

export function classifyTspAlert(source: unknown): TspAlertCategory {
  if (typeof source !== 'string') return 'other'
  return CATEGORY_BY_SOURCE[source.trim().toLowerCase()] ?? 'other'
}

export type TspMonitorAlert = {
  /** 重连去重键：上游主键 ts 叠加规则与交易品种，同一条告警重复推送只保留一条。 */
  key: string
  ts: number
  category: TspAlertCategory
  /** 上游规则类型原值，展示时保留，便于「未归类」时看清上游说了什么。 */
  source: string
  rule: string
  message?: string
  severity?: string
  /** 项目内交易品种代码（沪市 .SS）；市场级告警没有交易品种。 */
  symbol?: string
  name?: string
  price?: number
  changePct?: number
  signals?: string[]
}

function boundedString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length === 0 || trimmed.length > maxLength ? null : trimmed
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * 一条推送告警的解析。缺少上游主键 ts 或规则类型的记录无法去重也无法归类，直接丢弃；
 * 带非 A 股交易品种的记录不属于本面板的适用范围，同样丢弃而不是把交易品种悄悄抹掉。
 */
export function parseTspAlert(value: unknown): TspMonitorAlert | null {
  if (!isRecord(value)) return null
  const ts = finiteNumber(value.ts)
  const source = boundedString(value.source, 40)
  if (ts === null || !Number.isInteger(ts) || ts <= 0 || source === null) return null

  const rawSymbol = boundedString(value.symbol, 40)
  const symbol = rawSymbol === null ? null : fromTspSymbol(rawSymbol)
  if (rawSymbol !== null && symbol === null) return null

  const category = classifyTspAlert(source)
  const ruleName = boundedString(value.rule_name, 120)
  const message = boundedString(value.message, 240)
  const severity = boundedString(value.severity, 40)
  const name = boundedString(value.name, 80)
  const price = finiteNumber(value.price)
  const changePct = finiteNumber(value.change_pct)
  const signals = Array.isArray(value.signals)
    ? value.signals.slice(0, MAX_ALERT_SIGNALS).flatMap((candidate) => {
        const signal = boundedString(candidate, 80)
        return signal === null ? [] : [signal]
      })
    : []
  const rule = ruleName ?? TSP_ALERT_CATEGORY_LABELS[category]

  return {
    key: `${ts}|${source}|${symbol ?? ''}|${rule}`,
    ts,
    category,
    source,
    rule,
    ...(message === null ? {} : { message }),
    ...(severity === null ? {} : { severity }),
    ...(symbol === null ? {} : { symbol }),
    ...(name === null ? {} : { name }),
    ...(price === null ? {} : { price }),
    ...(changePct === null ? {} : { changePct }),
    ...(signals.length === 0 ? {} : { signals }),
  }
}

/**
 * 一帧推送的记录集合。上游把批次包在 `alerts` 键下，裸数组也接受；
 * 两种形状都不是则返回 null（→ 错误态），空批次是有效的空结果（→ empty）。
 */
export function parseTspAlertBatch(payload: unknown): TspParseResult<TspMonitorAlert> | null {
  const items = Array.isArray(payload) ? payload : isRecord(payload) && Array.isArray(payload.alerts) ? payload.alerts : null
  if (items === null) return null
  const records: TspMonitorAlert[] = []
  let dropped = 0
  for (const item of items.slice(0, MAX_ALERTS_PER_PUSH)) {
    const record = parseTspAlert(item)
    if (record === null) dropped += 1
    else records.push(record)
  }
  dropped += Math.max(0, items.length - MAX_ALERTS_PER_PUSH)
  return { records, dropped }
}

/**
 * 供面板校验代理帧：只接受已规范化的告警记录（去重键、上游主键、四类归类、规则名），
 * 上游原始行与本地 fixture 都不算合法信封记录。
 */
export function isTspAlertResult(value: unknown): value is TspResult<TspMonitorAlert> {
  return isTspResult(value, (record) => {
    if (!isRecord(record)) return null
    const { key, ts, category, source, rule } = record
    if (typeof key !== 'string' || typeof source !== 'string' || typeof rule !== 'string') return null
    if (typeof ts !== 'number' || !Number.isInteger(ts)) return null
    if (category !== 'other' && !(TSP_ALERT_CATEGORIES as readonly unknown[]).includes(category)) return null
    return record as TspMonitorAlert
  })
}

/**
 * 累积推送：按去重键合并，时间倒序，有界。重连后上游重播的历史告警命中已有键，
 * 不会在面板上出现第二条。
 */
export function mergeTspAlerts(
  existing: readonly TspMonitorAlert[],
  incoming: readonly TspMonitorAlert[],
  max = MAX_RETAINED_ALERTS,
): TspMonitorAlert[] {
  const seen = new Set(existing.map((alert) => alert.key))
  const added = incoming.filter((alert) => {
    if (seen.has(alert.key)) return false
    seen.add(alert.key)
    return true
  })
  if (added.length === 0) return existing as TspMonitorAlert[]
  return [...added, ...existing].sort((a, b) => b.ts - a.ts).slice(0, max)
}

export type TspAlertGroup = {
  category: TspAlertCategory
  label: string
  alerts: TspMonitorAlert[]
}

/** 按四类监控归类，固定顺序（策略、个股信号、价格波动、市场异动，未归类兜底），空类不返回。 */
export function groupTspAlerts(alerts: readonly TspMonitorAlert[]): TspAlertGroup[] {
  const order: TspAlertCategory[] = [...TSP_ALERT_CATEGORIES, 'other']
  return order.flatMap((category) => {
    const members = alerts.filter((alert) => alert.category === category)
    return members.length === 0 ? [] : [{ category, label: TSP_ALERT_CATEGORY_LABELS[category], alerts: members }]
  })
}

export type TspSseFrame = {
  event: string | null
  data: string
  /** 注释帧（上游心跳 `: ping - ...`）没有事件名，只有注释内容。 */
  comment: string | null
}

/**
 * SSE 帧解码：调用方持续把「上一次剩余 + 新到字节」交进来，拿回完整帧与新的剩余。
 * 只认 SSE 的四个字段前缀，其余行忽略；注释帧被保留，代理据此把上游心跳转成显式事件。
 */
export function decodeSseFrames(buffer: string): { frames: TspSseFrame[]; rest: string } {
  const parts = buffer.replace(/\r\n/g, '\n').split('\n\n')
  const rest = parts.pop() ?? ''
  const frames: TspSseFrame[] = []
  for (const part of parts) {
    if (part.trim().length === 0) continue
    let event: string | null = null
    let comment: string | null = null
    const data: string[] = []
    for (const line of part.split('\n')) {
      if (line.length === 0) continue
      if (line.startsWith(':')) {
        comment = line.slice(1).trim()
        continue
      }
      const separator = line.indexOf(':')
      const field = separator === -1 ? line : line.slice(0, separator)
      const value = separator === -1 ? '' : line.slice(separator + 1).replace(/^ /, '')
      if (field === 'event') event = value
      else if (field === 'data') data.push(value)
    }
    frames.push({ event, data: data.join('\n'), comment })
  }
  return { frames, rest }
}

/** 序列化一帧给浏览器：事件名 + 一行 JSON data。 */
export function encodeSseFrame(event: string, payload: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
}
