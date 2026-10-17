// SPDX-License-Identifier: AGPL-3.0-only
import type { ActionResult } from './types'

// 价格告警（#40）：照 OpenMarket（图上右键任意价位：高于 / 低于、一次或每次、可设到期，2026-10-08 读自其图表指南），
// 告警面板的状态与操作照 TradingView（生效、已触发停止、手动停止、已过期；停止、恢复、编辑、删除，有触发记录）。
// 跟账户走、所有工作区共用一份（#40 决定 3），后端没有之前存在个人偏好里；这一轮只在前端、页面开着时判断（#40 决定 1）。
// 用户与 Agent 的修改是 AlertAction，走控制器的 alertAction；判定的结果（触发、过期）由判定那一侧经 recordAlerts 记进来。

/** 同时生效的上限照 OpenMarket Plus 的 50 个；记录留最近 200 条。 */
export const MAX_ACTIVE_ALERTS = 50
export const MAX_ALERTS = 200
export const MAX_ALERT_LOG = 200
export const MAX_ALERT_NOTE = 200
const MAX_REF = 32

/** above：价格从下往上碰到或越过这个价（上穿）；below：从上往下（下穿）。 */
export type AlertCondition = 'above' | 'below'
/** once：触发一次就停（已触发）；every：每穿过一次触发一次，一直生效。 */
export type AlertRepeat = 'once' | 'every'
/** 照 TradingView：生效、已触发停止、手动停止、已过期。 */
export type AlertStatus = 'active' | 'triggered' | 'stopped' | 'expired'

export type PriceAlert = {
  id: string
  symbol: string
  condition: AlertCondition
  price: number
  repeat: AlertRepeat
  /** 到这一刻还没触发（或 every 一直到这一刻）就过期；null 不过期。 */
  expiresAt: number | null
  note: string
  status: AlertStatus
  createdAt: number
  /** 从这一刻起看穿没穿过（新建、编辑、恢复的那一刻）：之前的成交只当起点，不触发。 */
  armedAt: number
  /** 最近一次触发的时刻。 */
  triggeredAt: number | null
}

/** 触发记录的一条：哪条告警、什么时候、当时的价格。告警删了记录还留着，所以带上品种与条件。 */
export type AlertTrigger = {
  id: string
  alert: string
  symbol: string
  condition: AlertCondition
  price: number
  at: number
  last: number
}

export type AlertBook = { alerts: PriceAlert[]; log: AlertTrigger[] }
export const EMPTY_ALERTS: AlertBook = { alerts: [], log: [] }

export type AlertDraft = {
  symbol: string
  condition: AlertCondition
  price: number
  repeat?: AlertRepeat
  expiresAt?: number | null
  note?: string
}

export type AlertAction =
  | ({ type: 'create' } & AlertDraft)
  /** 编辑（照 TradingView：改过的告警重新生效）。 */
  | { type: 'edit'; id: string; patch: Partial<AlertDraft> }
  | { type: 'stop'; id: string }
  | { type: 'resume'; id: string }
  | { type: 'delete'; id: string }
  | { type: 'clearLog' }

export const CONDITIONS: readonly (readonly [AlertCondition, string])[] = [
  ['above', '上穿'],
  ['below', '下穿'],
]
export const REPEATS: readonly (readonly [AlertRepeat, string])[] = [
  ['once', '一次'],
  ['every', '每次'],
]
export const STATUSES: readonly (readonly [AlertStatus, string])[] = [
  ['active', '生效'],
  ['triggered', '已触发'],
  ['stopped', '已停止'],
  ['expired', '已过期'],
]

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const isPrice = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
const oneOf = <T extends string>(options: readonly (readonly [T, string])[], value: unknown): value is T =>
  options.some(([id]) => id === value)

/** 读存档：不认识的、字段不对的丢掉。 */
export function decodeAlerts(value: unknown): AlertBook {
  if (!value || typeof value !== 'object') return { alerts: [], log: [] }
  const raw = value as Partial<Record<keyof AlertBook, unknown>>
  const alerts: PriceAlert[] = []
  for (const entry of Array.isArray(raw.alerts) ? (raw.alerts as Partial<PriceAlert>[]) : []) {
    if (alerts.length >= MAX_ALERTS || !entry || !isText(entry.id, 64) || alerts.some((alert) => alert.id === entry.id))
      continue
    if (
      !isText(entry.symbol, MAX_REF) ||
      !oneOf(CONDITIONS, entry.condition) ||
      !isPrice(entry.price) ||
      !oneOf(REPEATS, entry.repeat) ||
      !oneOf(STATUSES, entry.status) ||
      !isTime(entry.createdAt)
    )
      continue
    alerts.push({
      id: entry.id,
      symbol: entry.symbol,
      condition: entry.condition,
      price: entry.price,
      repeat: entry.repeat,
      status: entry.status,
      createdAt: entry.createdAt,
      armedAt: isTime(entry.armedAt) ? entry.armedAt : entry.createdAt,
      expiresAt: isTime(entry.expiresAt) ? entry.expiresAt : null,
      note: typeof entry.note === 'string' ? entry.note.slice(0, MAX_ALERT_NOTE) : '',
      triggeredAt: isTime(entry.triggeredAt) ? entry.triggeredAt : null,
    })
  }
  const log: AlertTrigger[] = []
  for (const entry of Array.isArray(raw.log) ? (raw.log as Partial<AlertTrigger>[]) : []) {
    if (
      log.length >= MAX_ALERT_LOG ||
      !entry ||
      !isText(entry.id, 64) ||
      !isText(entry.alert, 64) ||
      !isText(entry.symbol, MAX_REF)
    )
      continue
    if (!oneOf(CONDITIONS, entry.condition) || !isPrice(entry.price) || !isTime(entry.at) || !isPrice(entry.last))
      continue
    log.push({
      id: entry.id,
      alert: entry.alert,
      symbol: entry.symbol,
      condition: entry.condition,
      price: entry.price,
      at: entry.at,
      last: entry.last,
    })
  }
  return { alerts, log }
}

const ok = (message?: string, id?: string): ActionResult => ({
  ok: true,
  ...(message ? { message } : {}),
  ...(id ? { id } : {}),
})
const fail = (message: string): ActionResult => ({ ok: false, message })

/** 草稿的校验；通过返回 null。 */
function checkDraft(draft: Partial<AlertDraft>, now: number): string | null {
  if (draft.symbol !== undefined && !isText(draft.symbol, MAX_REF)) return '品种代码长度 1–32'
  if (draft.condition !== undefined && !oneOf(CONDITIONS, draft.condition)) return '条件只能是上穿或下穿'
  if (draft.price !== undefined && !isPrice(draft.price)) return '价格要大于 0'
  if (draft.repeat !== undefined && !oneOf(REPEATS, draft.repeat)) return '触发只能是一次或每次'
  if (draft.expiresAt !== undefined && draft.expiresAt !== null && (!isTime(draft.expiresAt) || draft.expiresAt <= now))
    return '到期时间要在现在之后'
  if (draft.note !== undefined && (typeof draft.note !== 'string' || draft.note.length > MAX_ALERT_NOTE))
    return `备注最多 ${MAX_ALERT_NOTE} 字`
  return null
}

const activeCount = (alerts: readonly PriceAlert[]) => alerts.filter((alert) => alert.status === 'active').length
const tooMany = () => fail(`最多同时 ${MAX_ACTIVE_ALERTS} 条生效的告警，先停掉或删掉几条`)

export type AlertOutcome = { book: AlertBook; result: ActionResult }

/** 用户与 Agent 的一次修改。book 不变时原样返回（调用方据此判断要不要存）。 */
export function applyAlertAction(book: AlertBook, action: AlertAction, now: number, newId: () => string): AlertOutcome {
  const same = (result: ActionResult): AlertOutcome => ({ book, result })
  const replace = (next: PriceAlert, result: ActionResult = ok()): AlertOutcome => ({
    book: { ...book, alerts: book.alerts.map((alert) => (alert.id === next.id ? next : alert)) },
    result,
  })
  const find = (id: string) => book.alerts.find((alert) => alert.id === id)

  switch (action.type) {
    case 'create': {
      // 新建时这三样都要有（Agent 传进来的可能缺）：缺了的告警永远不触发、白占一个名额。
      if (typeof action.symbol !== 'string' || !oneOf(CONDITIONS, action.condition) || !isPrice(action.price))
        return same(fail('要有品种、条件（上穿或下穿）和大于 0 的价格'))
      const problem = checkDraft(action, now)
      if (problem) return same(fail(problem))
      if (book.alerts.length >= MAX_ALERTS) return same(fail(`最多 ${MAX_ALERTS} 条告警，先删掉几条`))
      if (activeCount(book.alerts) >= MAX_ACTIVE_ALERTS) return same(tooMany())
      const alert: PriceAlert = {
        id: newId(),
        symbol: action.symbol.trim(),
        condition: action.condition,
        price: action.price,
        repeat: action.repeat ?? 'once',
        expiresAt: action.expiresAt ?? null,
        note: action.note?.trim() ?? '',
        status: 'active',
        createdAt: now,
        armedAt: now,
        triggeredAt: null,
      }
      return { book: { ...book, alerts: [...book.alerts, alert] }, result: ok(undefined, alert.id) }
    }
    case 'edit': {
      const alert = find(action.id)
      if (!alert) return same(fail('告警不存在'))
      const problem = checkDraft(action.patch, now)
      if (problem) return same(fail(problem))
      if (alert.status !== 'active' && activeCount(book.alerts) >= MAX_ACTIVE_ALERTS) return same(tooMany())
      const { symbol, condition, price, repeat, expiresAt, note } = action.patch
      if (expiresAt === undefined && alert.expiresAt !== null && alert.expiresAt <= now)
        return same(fail('已经过了到期时间，改一个新的到期时间或者不设'))
      return replace({
        ...alert,
        ...(symbol !== undefined ? { symbol: symbol.trim() } : {}),
        ...(condition !== undefined ? { condition } : {}),
        ...(price !== undefined ? { price } : {}),
        ...(repeat !== undefined ? { repeat } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
        ...(note !== undefined ? { note: note.trim() } : {}),
        status: 'active',
        armedAt: now,
      })
    }
    case 'stop': {
      const alert = find(action.id)
      if (!alert) return same(fail('告警不存在'))
      return alert.status === 'active' ? replace({ ...alert, status: 'stopped' }) : same(ok())
    }
    case 'resume': {
      const alert = find(action.id)
      if (!alert) return same(fail('告警不存在'))
      if (alert.status === 'active') return same(ok())
      if (alert.expiresAt !== null && alert.expiresAt <= now)
        return same(fail('已经过了到期时间，先改一个新的到期时间'))
      if (activeCount(book.alerts) >= MAX_ACTIVE_ALERTS) return same(tooMany())
      return replace({ ...alert, status: 'active', armedAt: now })
    }
    case 'delete': {
      if (!find(action.id)) return same(fail('告警不存在'))
      return { book: { ...book, alerts: book.alerts.filter((alert) => alert.id !== action.id) }, result: ok() }
    }
    case 'clearLog':
      return book.log.length ? { book: { ...book, log: [] }, result: ok() } : same(ok())
  }
}

/** 价格从 before 走到 after，有没有穿过这条告警（碰到也算）。跳空直接越过的也算：只看前后两个价在线的哪一边。 */
export function crossed(condition: AlertCondition, level: number, before: number, after: number): boolean {
  return condition === 'above' ? before < level && after >= level : before > level && after <= level
}

/** 一个价：成交（逐笔）或行情推送的那一刻。 */
export type Tick = { time: number; price: number }

/**
 * 一个品种的一串新价格（按时间先后，例如一批逐笔）：哪些生效的告警被穿过了，各记一次（同一批里来回穿几次也只记第一次），
 * 带穿过的那一笔的价与时刻。before 是这一串之前的最后一个价；没有（刚开始看）就从第一个价起算，第一个价本身不算穿过。
 * 一批里可能有告警生效之前的成交（页面在后台时定时器被放慢，一批能攒一分钟）：那些只当起点，不触发；到期以后的不看。
 */
export function findTriggers(
  alerts: readonly PriceAlert[],
  symbol: string,
  before: number | null,
  ticks: readonly Tick[],
): { id: string; at: number; last: number }[] {
  const out: { id: string; at: number; last: number }[] = []
  for (const alert of alerts) {
    if (alert.status !== 'active' || alert.symbol !== symbol) continue
    let previous = before
    for (const tick of ticks) {
      if (alert.expiresAt !== null && tick.time >= alert.expiresAt) break
      if (
        tick.time >= alert.armedAt &&
        previous !== null &&
        crossed(alert.condition, alert.price, previous, tick.price)
      ) {
        out.push({ id: alert.id, at: tick.time, last: tick.price })
        break
      }
      previous = tick.price
    }
  }
  return out
}

/** 判定那一侧记进来的结果：触发了的（once 的变成已触发）与到期了的（变成已过期），触发的进记录。 */
export function recordAlerts(
  book: AlertBook,
  fired: readonly { id: string; at: number; last: number }[],
  expired: readonly string[],
  newId: () => string,
): AlertBook {
  if (fired.length === 0 && expired.length === 0) return book
  const log = [...book.log]
  const alerts = book.alerts.map((alert) => {
    if (alert.status !== 'active') return alert
    const hit = fired.find((item) => item.id === alert.id)
    if (hit) {
      log.unshift({
        id: newId(),
        alert: alert.id,
        symbol: alert.symbol,
        condition: alert.condition,
        price: alert.price,
        at: hit.at,
        last: hit.last,
      })
      return { ...alert, triggeredAt: hit.at, status: alert.repeat === 'once' ? ('triggered' as const) : alert.status }
    }
    return expired.includes(alert.id) ? { ...alert, status: 'expired' as const } : alert
  })
  return { alerts, log: log.slice(0, MAX_ALERT_LOG) }
}

/** 到期了还生效的告警。 */
export const dueAlerts = (alerts: readonly PriceAlert[], now: number): string[] =>
  alerts
    .filter((alert) => alert.status === 'active' && alert.expiresAt !== null && alert.expiresAt <= now)
    .map((alert) => alert.id)

export const conditionName = (condition: AlertCondition) => CONDITIONS.find(([id]) => id === condition)![1]
export const statusName = (status: AlertStatus) => STATUSES.find(([id]) => id === status)![1]
