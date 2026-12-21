// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALERT_CONDITIONS,
  ALERT_REPEATS,
  ALERT_STATUSES,
  ALERT_WINDOWS,
  MAX_ACTIVE_ALERTS,
  MAX_ALERT_LOG,
  MAX_ALERT_NOTE,
  MAX_ALERTS,
  MAX_REF,
  MIN_CHANGE,
  conditionKind,
  isPercent,
  isPrice,
  isText,
  isTime,
  oneOf,
  ruleOf,
} from './rules.ts'
import type {
  AlertAction,
  AlertBook,
  AlertDraft,
  AlertHit,
  AlertOutcome,
  AlertResult,
  AlertRule,
  AlertTrigger,
  Message,
  PriceAlert,
} from './types.ts'

// 价格告警（#40）：照 OpenMarket（图上右键任意价位：高于 / 低于、一次或每次、可设到期，2026-10-08 读自其图表指南），
// 告警面板的状态与操作照 TradingView（生效、已触发停止、手动停止、已过期；停止、恢复、编辑、删除，有触发记录）。
// 跟账户走、所有工作区共用一份（#40 决定 3），后端没有之前存在个人偏好里。判定现在仍在前端、页面开着时做；
// 决策记录 0041 把它搬进本机服务（修订 #40 决定 1），这个包就是两边共用的那一份。
// 用户与 Agent 的修改是 AlertAction，走控制器的 alertAction；判定的结果（触发、过期）由判定那一侧经 recordAlerts 记进来。

/** 条件这几样配不配得上；配得上返回 null。通道要上沿高过下沿，移动类要窗口，百分比不超过 100。 */
function checkRule(rule: Partial<AlertRule>): Message | null {
  if (!oneOf(ALERT_CONDITIONS, rule.condition))
    return /*i18n*/ { id: 'alerts.rule.unknownCondition', message: '条件不认识' }
  const kind = conditionKind(rule.condition)
  if (kind === 'average') return null
  if (kind === 'change')
    return typeof rule.price === 'number' && Number.isFinite(rule.price) && rule.price > MIN_CHANGE
      ? null
      : /*i18n*/ { id: 'alerts.rule.badChange', message: '涨跌幅要大于 -100%' }
  if (!isPrice(rule.price))
    return kind === 'move'
      ? /*i18n*/ { id: 'alerts.rule.moveBelowZero', message: '幅度要大于 0' }
      : /*i18n*/ { id: 'alerts.rule.priceBelowZero', message: '价格要大于 0' }
  switch (kind) {
    case 'channel':
      return isPrice(rule.upper) && rule.upper > rule.price
        ? null
        : /*i18n*/ { id: 'alerts.rule.upperBelowLower', message: '通道的上沿要高过下沿' }
    case 'move':
      if (!oneOf(ALERT_WINDOWS, rule.window))
        return /*i18n*/ {
          id: 'alerts.rule.badWindow',
          message: '窗口只能是 1 分钟、5 分钟、15 分钟、1 小时、4 小时或 1 天',
        }
      return isPercent(rule.condition) && rule.price >= 100
        ? /*i18n*/ { id: 'alerts.rule.percentTooBig', message: '百分比要小于 100' }
        : null
    case 'level':
      return null
  }
}

const readRule = (entry: Partial<AlertRule>): AlertRule | null => {
  const rule = {
    ...entry,
    price: entry.price ?? 0,
    upper: entry.upper ?? null,
    window: entry.window ?? null,
  } as AlertRule
  return checkRule(rule) === null ? ruleOf(rule) : null
}

/** 读存档：不认识的、字段不对的丢掉。 */
export function decodeAlerts(value: unknown): AlertBook {
  if (!value || typeof value !== 'object') return { alerts: [], log: [] }
  const raw = value as Partial<Record<keyof AlertBook, unknown>>
  const alerts: PriceAlert[] = []
  for (const entry of Array.isArray(raw.alerts) ? (raw.alerts as Partial<PriceAlert>[]) : []) {
    if (alerts.length >= MAX_ALERTS || !entry || !isText(entry.id, 64) || alerts.some((alert) => alert.id === entry.id))
      continue
    const rule = readRule(entry)
    if (
      !rule ||
      !isText(entry.symbol, MAX_REF) ||
      !oneOf(ALERT_REPEATS, entry.repeat) ||
      !oneOf(ALERT_STATUSES, entry.status) ||
      !isTime(entry.createdAt)
    )
      continue
    alerts.push({
      id: entry.id,
      symbol: entry.symbol,
      ...rule,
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
    const rule = readRule(entry)
    if (!rule || !isTime(entry.at) || !isPrice(entry.last)) continue
    log.push({
      id: entry.id,
      alert: entry.alert,
      symbol: entry.symbol,
      ...rule,
      at: entry.at,
      last: entry.last,
      ...(typeof entry.reading === 'number' && Number.isFinite(entry.reading) ? { reading: entry.reading } : {}),
    })
  }
  return { alerts, log }
}

const ok = (message?: Message, id?: string): AlertResult => ({
  ok: true,
  ...(message ? { message } : {}),
  ...(id ? { id } : {}),
})
const fail = (message: Message): AlertResult => ({ ok: false, message })

/** 草稿里条件以外的几样的校验；通过返回 null。 */
function checkDraft(draft: Partial<AlertDraft>, now: number): Message | null {
  if (draft.symbol !== undefined && !isText(draft.symbol, MAX_REF))
    return /*i18n*/ { id: 'alerts.draft.symbolLength', message: '品种代码长度 1–32' }
  if (draft.repeat !== undefined && !oneOf(ALERT_REPEATS, draft.repeat))
    return /*i18n*/ { id: 'alerts.draft.badRepeat', message: '触发只能是一次、每次或每分钟' }
  if (draft.expiresAt !== undefined && draft.expiresAt !== null && (!isTime(draft.expiresAt) || draft.expiresAt <= now))
    return /*i18n*/ { id: 'alerts.draft.expiryPast', message: '到期时间要在现在之后' }
  if (draft.note !== undefined && (typeof draft.note !== 'string' || draft.note.length > MAX_ALERT_NOTE))
    return /*i18n*/ {
      id: 'alerts.draft.noteTooLong',
      message: '备注最多 {max} 字',
      values: { max: MAX_ALERT_NOTE },
    }
  return null
}

const activeCount = (alerts: readonly PriceAlert[]) => alerts.filter((alert) => alert.status === 'active').length
const tooMany = () =>
  fail(
    /*i18n*/ {
      id: 'alerts.action.tooManyActive',
      message: '最多同时 {max} 条生效的提醒，先停掉或删掉几条',
      values: { max: MAX_ACTIVE_ALERTS },
    },
  )

/** 用户与 Agent 的一次修改。book 不变时原样返回（调用方据此判断要不要存）。 */
export function applyAlertAction(book: AlertBook, action: AlertAction, now: number, newId: () => string): AlertOutcome {
  const same = (result: AlertResult): AlertOutcome => ({ book, result })
  const replace = (next: PriceAlert, result: AlertResult = ok()): AlertOutcome => ({
    book: { ...book, alerts: book.alerts.map((alert) => (alert.id === next.id ? next : alert)) },
    result,
  })
  const find = (id: string) => book.alerts.find((alert) => alert.id === id)

  switch (action.type) {
    case 'create': {
      // 新建时品种、条件都要有（Agent 传进来的可能缺）：缺了的告警永远不触发、白占一个名额。
      if (typeof action.symbol !== 'string')
        return same(fail(/*i18n*/ { id: 'alerts.action.symbolRequired', message: '要有品种' }))
      const rule = {
        condition: action.condition,
        price: action.price ?? 0,
        upper: action.upper ?? null,
        window: action.window ?? null,
      }
      const problem = checkRule(rule) ?? checkDraft(action, now)
      if (problem) return same(fail(problem))
      if (book.alerts.length >= MAX_ALERTS)
        return same(
          fail(
            /*i18n*/ {
              id: 'alerts.action.tooMany',
              message: '最多 {max} 条提醒，先删掉几条',
              values: { max: MAX_ALERTS },
            },
          ),
        )
      if (activeCount(book.alerts) >= MAX_ACTIVE_ALERTS) return same(tooMany())
      const alert: PriceAlert = {
        id: newId(),
        symbol: action.symbol.trim(),
        ...ruleOf(rule),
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
      if (!alert) return same(fail(/*i18n*/ { id: 'alerts.action.notFound', message: '提醒不存在' }))
      const { symbol, condition, price, upper, window, repeat, expiresAt, note } = action.patch
      const rule = {
        condition: condition ?? alert.condition,
        price: price ?? alert.price,
        upper: upper !== undefined ? upper : alert.upper,
        window: window !== undefined ? window : alert.window,
      }
      const problem = checkRule(rule) ?? checkDraft(action.patch, now)
      if (problem) return same(fail(problem))
      if (alert.status !== 'active' && activeCount(book.alerts) >= MAX_ACTIVE_ALERTS) return same(tooMany())
      if (expiresAt === undefined && alert.expiresAt !== null && alert.expiresAt <= now)
        return same(
          fail(/*i18n*/ { id: 'alerts.action.expiredEdit', message: '已经过了到期时间，改一个新的到期时间或者不设' }),
        )
      return replace({
        ...alert,
        ...(symbol !== undefined ? { symbol: symbol.trim() } : {}),
        ...ruleOf(rule),
        ...(repeat !== undefined ? { repeat } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
        ...(note !== undefined ? { note: note.trim() } : {}),
        status: 'active',
        armedAt: now,
      })
    }
    case 'stop': {
      const alert = find(action.id)
      if (!alert) return same(fail(/*i18n*/ { id: 'alerts.action.notFound', message: '提醒不存在' }))
      return alert.status === 'active' ? replace({ ...alert, status: 'stopped' }) : same(ok())
    }
    case 'resume': {
      const alert = find(action.id)
      if (!alert) return same(fail(/*i18n*/ { id: 'alerts.action.notFound', message: '提醒不存在' }))
      if (alert.status === 'active') return same(ok())
      if (alert.expiresAt !== null && alert.expiresAt <= now)
        return same(
          fail(/*i18n*/ { id: 'alerts.action.expiredResume', message: '已经过了到期时间，先改一个新的到期时间' }),
        )
      if (activeCount(book.alerts) >= MAX_ACTIVE_ALERTS) return same(tooMany())
      return replace({ ...alert, status: 'active', armedAt: now })
    }
    case 'delete': {
      if (!find(action.id)) return same(fail(/*i18n*/ { id: 'alerts.action.notFound', message: '提醒不存在' }))
      return { book: { ...book, alerts: book.alerts.filter((alert) => alert.id !== action.id) }, result: ok() }
    }
    case 'clearLog':
      return book.log.length ? { book: { ...book, log: [] }, result: ok() } : same(ok())
  }
}

/** 判定那一侧记进来的结果：触发了的（once 的变成已触发）与到期了的（变成已过期），触发的进记录。同一条告警有几次命中就记几条（按时间先后给），once 只认第一次。 */
export function recordAlerts(
  book: AlertBook,
  fired: readonly AlertHit[],
  expired: readonly string[],
  newId: () => string,
): AlertBook {
  if (fired.length === 0 && expired.length === 0) return book
  const hits: AlertTrigger[] = []
  const alerts = book.alerts.map((alert) => {
    if (alert.status !== 'active') return alert
    const all = fired.filter((item) => item.id === alert.id)
    const mine = alert.repeat === 'once' ? all.slice(0, 1) : all
    const latest = mine.at(-1)
    if (latest) {
      for (const hit of mine)
        hits.push({ ...ruleOf(alert), ...hit, id: newId(), alert: alert.id, symbol: alert.symbol })
      return {
        ...alert,
        triggeredAt: latest.at,
        status: alert.repeat === 'once' ? ('triggered' as const) : alert.status,
      }
    }
    return expired.includes(alert.id) ? { ...alert, status: 'expired' as const } : alert
  })
  // 新的在前；几条告警一起命中的按时刻排，不按告警的先后。
  const log = [...hits.reverse().sort((a, b) => b.at - a.at), ...book.log]
  return { alerts, log: log.slice(0, MAX_ALERT_LOG) }
}

/** 到期了还生效的告警。 */
export const dueAlerts = (alerts: readonly PriceAlert[], now: number): string[] =>
  alerts
    .filter((alert) => alert.status === 'active' && alert.expiresAt !== null && alert.expiresAt <= now)
    .map((alert) => alert.id)
