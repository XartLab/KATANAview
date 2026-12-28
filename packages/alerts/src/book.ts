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
  conditionKind,
  isPercent,
  isPrice,
  isText,
  isTime,
  oneOf,
  ruleOf,
} from './rules.ts'
import { applyLotAction, decodeLotTag } from './lots.ts'
import type {
  AlertAction,
  AlertBook,
  AlertDraft,
  AlertHit,
  AlertOutcome,
  AlertResult,
  AlertRule,
  AlertTrigger,
  LotNotice,
  Message,
  PriceAlert,
} from './types.ts'
import { armWatch, checkWatch, decodeTriggerWatch, decodeWatch, watchDraftOf, type Hole } from './watch.ts'

// 价格告警（#40）：照 OpenMarket（图上右键任意价位：高于 / 低于、一次或每次、可设到期，2026-10-08 读自其图表指南），
// 告警面板的状态与操作照 TradingView（生效、已触发停止、手动停止、已过期；停止、恢复、编辑、删除，有触发记录）。
// 跟账户走、所有工作区共用一份（#40 决定 3），后端没有之前存在个人偏好里。判定现在仍在前端、页面开着时做；
// 决策记录 0041 把它搬进本机服务（修订 #40 决定 1），这个包就是两边共用的那一份。
// 用户与 Agent 的修改是 AlertAction，走控制器的 alertAction；判定的结果（触发、过期）由判定那一侧经 recordAlerts 记进来。

/** 条件这几样配不配得上；配得上返回 null。通道要上沿高过下沿，移动类要窗口，百分比不超过 100。 */
function checkRule(rule: Partial<AlertRule>, watch?: unknown): Message | null {
  if (watch !== undefined) return checkWatch(rule, watch)
  if (!oneOf(ALERT_CONDITIONS, rule.condition) || rule.condition === 'signal')
    return /*i18n*/ { id: 'alerts.rule.unknownCondition', message: '条件不认识' }
  if (!isPrice(rule.price))
    return conditionKind(rule.condition) === 'move'
      ? /*i18n*/ { id: 'alerts.rule.moveBelowZero', message: '幅度要大于 0' }
      : /*i18n*/ { id: 'alerts.rule.priceBelowZero', message: '价格要大于 0' }
  switch (conditionKind(rule.condition)) {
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
    case 'signal':
    case 'date':
      return null
  }
}

/** 跟另一条线、画线比的，price 用不上；存 0。 */
const readRule = (entry: Partial<AlertRule>, watch?: unknown): AlertRule | null => {
  const rule = { ...entry, upper: entry.upper ?? null, window: entry.window ?? null } as AlertRule
  return checkRule(rule, watch) === null ? ruleOf(rule) : null
}

/** 持仓提醒的批次标识（#3067）：认得的才带上，别的提醒没有这个字段。 */
const lotOf = (value: unknown) => {
  const lot = decodeLotTag(value)
  return lot ? { lot } : {}
}

/** 单条提醒选的提示音：值由应用认，这里只管是不是一小段字。 */
const soundOf = (value: unknown): { sound?: string } => (isText(value, 20) ? { sound: value } : {})

/** 读存档：不认识的、字段不对的丢掉。 */
export function decodeAlerts(value: unknown): AlertBook {
  if (!value || typeof value !== 'object') return { alerts: [], log: [] }
  const raw = value as Partial<Record<keyof AlertBook, unknown>>
  const alerts: PriceAlert[] = []
  for (const entry of Array.isArray(raw.alerts) ? (raw.alerts as Partial<PriceAlert>[]) : []) {
    if (alerts.length >= MAX_ALERTS || !entry || !isText(entry.id, 64) || alerts.some((alert) => alert.id === entry.id))
      continue
    const rule = readRule(entry, entry.watch)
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
      ...(entry.watch ? { watch: decodeWatch(entry.watch) } : {}),
      ...soundOf(entry.sound),
      ...lotOf(entry.lot),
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
    const watch = entry.watch === undefined ? null : decodeTriggerWatch(entry.watch)
    if (entry.watch !== undefined && !watch) continue
    // 按 K 线判定的，条件里的数可以是 0 或负的（MACD 过零轴），数本身建的时候查过。
    const rule = watch
      ? oneOf(ALERT_CONDITIONS, entry.condition) && Number.isFinite(entry.price)
        ? ruleOf({ condition: entry.condition, price: entry.price!, upper: entry.upper ?? null, window: null })
        : null
      : readRule(entry)
    if (!rule || !isTime(entry.at) || !isPrice(entry.last)) continue
    log.push({
      id: entry.id,
      alert: entry.alert,
      symbol: entry.symbol,
      ...rule,
      at: entry.at,
      last: entry.last,
      ...(watch ? { watch } : {}),
      ...soundOf(entry.sound),
      ...(entry.notice === 'exRight' || entry.notice === 'stalled' ? { notice: entry.notice } : {}),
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

/** 重新生效的时刻总比上一次晚：判定拿它认是不是同一次，同一毫秒里改两次也分得开。 */
const rearm = (alert: PriceAlert, at: number) => Math.max(at, alert.armedAt + 1)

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
        price: action.price,
        upper: action.upper ?? null,
        window: action.window ?? null,
      }
      const problem = checkRule(rule, action.watch) ?? checkDraft(action, now)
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
        ...(action.watch ? { watch: armWatch(action.watch) } : {}),
        ...soundOf(action.sound),
        ...lotOf(action.lot),
      }
      return { book: { ...book, alerts: [...book.alerts, alert] }, result: ok(undefined, alert.id) }
    }
    case 'edit': {
      const alert = find(action.id)
      if (!alert) return same(fail(/*i18n*/ { id: 'alerts.action.notFound', message: '提醒不存在' }))
      // 持仓提醒（#3067）的价与到期由批次的参数（lot.setting）算出来，单条改了参数就对不上：在批次里整组改（setLot）。
      if (alert.lot)
        return same(
          fail(/*i18n*/ { id: 'alerts.lot.editInLot', message: '持仓提醒在仓位的「设持仓提醒…」里按批次一起改' }),
        )
      const { symbol, condition, price, upper, window, repeat, expiresAt, note, watch, sound } = action.patch
      const rule = {
        condition: condition ?? alert.condition,
        price: price ?? alert.price,
        upper: upper !== undefined ? upper : alert.upper,
        window: window !== undefined ? window : alert.window,
      }
      const next = watch ?? alert.watch
      const problem = checkRule(rule, next) ?? checkDraft(action.patch, now)
      if (problem) return same(fail(problem))
      if (alert.status !== 'active' && activeCount(book.alerts) >= MAX_ACTIVE_ALERTS) return same(tooMany())
      if (expiresAt === undefined && alert.expiresAt !== null && alert.expiresAt <= now)
        return same(
          fail(/*i18n*/ { id: 'alerts.action.expiredEdit', message: '已经过了到期时间，改一个新的到期时间或者不设' }),
        )
      // 改了提示音（空串是跟随设置）：旧的那个先去掉。
      const { sound: chosen, ...rest } = alert
      return replace({
        ...rest,
        ...soundOf(sound ?? chosen),
        ...(symbol !== undefined ? { symbol: symbol.trim() } : {}),
        ...ruleOf(rule),
        ...(repeat !== undefined ? { repeat } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
        ...(note !== undefined ? { note: note.trim() } : {}),
        status: 'active',
        armedAt: rearm(alert, now),
        ...(next ? { watch: armWatch(next) } : {}),
      })
    }
    case 'changing': {
      const alert = find(action.id)
      if (!alert?.watch) return same(fail(/*i18n*/ { id: 'alerts.action.notFound', message: '提醒不存在' }))
      return alert.watch.changing === null
        ? replace({ ...alert, watch: { ...alert.watch, changing: now } })
        : same(ok())
    }
    case 'follow': {
      const alert = find(action.id)
      if (!alert?.watch) return same(fail(/*i18n*/ { id: 'alerts.action.notFound', message: '提醒不存在' }))
      if (!action.watch) return replace({ ...alert, watch: { ...alert.watch, orphan: action.orphan, changing: null } })
      const problem = checkWatch(alert, action.watch)
      if (problem) return same(fail(problem))
      const { label, against } = alert.watch
      return replace({
        ...alert,
        // 从松手那一刻起按新的看：之前的 K 线不拿新参数回头算，正在换的那一小会儿里收盘的也按新的判。
        armedAt: rearm(alert, alert.watch.changing ?? now),
        watch: {
          ...armWatch(watchDraftOf(action.watch)),
          followed: { at: now, from: against ? `${label} / ${against}` : label },
          orphan: action.orphan,
        },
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
      // 批次已经没了（或对不上了）的持仓提醒不能恢复：跟台账停只看没标过的，恢复了就会一直对着卖掉的批次响。
      if (alert.lot?.ended)
        return same(fail(/*i18n*/ { id: 'alerts.lot.ended', message: '这个批次的提醒已经停了，在仓位里重新设' }))
      if (alert.expiresAt !== null && alert.expiresAt <= now)
        return same(
          fail(/*i18n*/ { id: 'alerts.action.expiredResume', message: '已经过了到期时间，先改一个新的到期时间' }),
        )
      if (activeCount(book.alerts) >= MAX_ACTIVE_ALERTS) return same(tooMany())
      return replace({
        ...alert,
        status: 'active',
        armedAt: rearm(alert, now),
        ...(alert.watch ? { watch: { ...alert.watch, seen: null, skipped: [] } } : {}),
      })
    }
    case 'delete': {
      if (!find(action.id)) return same(fail(/*i18n*/ { id: 'alerts.action.notFound', message: '提醒不存在' }))
      return { book: { ...book, alerts: book.alerts.filter((alert) => alert.id !== action.id) }, result: ok() }
    }
    case 'clearLog':
      return book.log.length ? { book: { ...book, log: [] }, result: ok() } : same(ok())
    case 'setLot':
    case 'endLots':
      return applyLotAction(book, action, now, newId, applyAlertAction)
  }
}

/** 判定那一侧记进来的结果：触发了的（once 的变成已触发）与到期了的（变成已过期），触发的进记录。 */
export function recordAlerts(
  book: AlertBook,
  fired: readonly AlertHit[],
  expired: readonly string[],
  newId: () => string,
): AlertBook {
  if (fired.length === 0 && expired.length === 0) return book
  const log = [...book.log]
  // 同一条提醒一次可能报两条（错过的合成一条，再加刚收盘的一条）：按给的先后记，「仅一次」只记第一条。
  const alerts = book.alerts.map((alert) => {
    if (alert.status !== 'active') return alert
    const mine = fired.filter((item) => item.id === alert.id)
    // 补上了的缺口（late）只记一笔，不算触发。
    const fires = mine.filter((hit) => !hit.watch?.late)
    const last = alert.repeat === 'once' ? fires[0] : fires.at(-1)
    for (const hit of mine) {
      const { at, last: price, watch } = hit
      if (alert.repeat === 'once' && !watch?.late && hit !== last) continue
      log.unshift({
        id: newId(),
        alert: alert.id,
        symbol: alert.symbol,
        ...ruleOf(alert),
        at,
        last: price,
        ...(watch ? { watch } : {}),
        ...soundOf(alert.sound),
      })
    }
    if (last) {
      const bar = last.watch ? (last.watch.missed?.to ?? last.watch.bar) : null
      return {
        ...alert,
        triggeredAt: last.at,
        status: alert.repeat === 'once' ? ('triggered' as const) : alert.status,
        ...(alert.watch ? { watch: { ...alert.watch, firedBar: bar ?? alert.watch.firedBar } } : {}),
      }
    }
    return expired.includes(alert.id) ? { ...alert, status: 'expired' as const } : alert
  })
  return { alerts, log: log.slice(0, MAX_ALERT_LOG) }
}

/** 给一条提醒在触发记录里记一件事（不改它的状态）：跟触发走同一条路通知到人。 */
export function recordNotice(
  book: AlertBook,
  alert: PriceAlert,
  notice: LotNotice,
  at: number,
  last: number,
  newId: () => string,
): AlertBook {
  const entry = { id: newId(), alert: alert.id, symbol: alert.symbol, ...ruleOf(alert), at, last, notice }
  return { ...book, log: [entry, ...book.log].slice(0, MAX_ALERT_LOG) }
}

/** 判断到哪一根了：把 seen 往前推（只进不退）；skipped 是跳过去、还没补上的缺口，给了就整份换掉；改过的提醒（armedAt 换了）不动。 */
export function markSeen(
  book: AlertBook,
  seen: readonly { id: string; armedAt: number; bar: number | null; skipped?: readonly Hole[] }[],
): AlertBook {
  let changed = false
  const alerts = book.alerts.map((alert) => {
    const mark = seen.find((item) => item.id === alert.id && item.armedAt === alert.armedAt)
    if (!mark || !alert.watch) return alert
    const { watch } = alert
    const further = mark.bar !== null && (watch.seen === null || watch.seen < mark.bar) ? mark.bar : watch.seen
    const skipped = mark.skipped ?? watch.skipped
    if (further === watch.seen && skipped === watch.skipped) return alert
    changed = true
    return { ...alert, watch: { ...watch, seen: further, skipped } }
  })
  return changed ? { ...book, alerts } : book
}

/** 到期了还生效的告警。 */
export const dueAlerts = (alerts: readonly PriceAlert[], now: number): string[] =>
  alerts
    .filter((alert) => alert.status === 'active' && alert.expiresAt !== null && alert.expiresAt <= now)
    .map((alert) => alert.id)
