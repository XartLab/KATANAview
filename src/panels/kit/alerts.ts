// SPDX-License-Identifier: AGPL-3.0-only
import type { ActionResult } from './types'

// 价格告警（#40）：照 OpenMarket（图上右键任意价位：高于 / 低于、一次或每次、可设到期，2026-10-08 读自其图表指南），
// 告警面板的状态与操作照 TradingView（生效、已触发停止、手动停止、已过期；停止、恢复、编辑、删除，有触发记录）。
// 跟账户走、所有工作区共用一份（#40 决定 3），后端没有之前存在个人偏好里；这一轮只在前端、页面开着时判断（#40 决定 1）。
// 用户与 Agent 的修改是 AlertAction，走控制器的 alertAction；判定的结果（触发、过期）由判定那一侧经 recordAlerts 记进来。

// #162 第一批补齐（#535）：条件照 TradingView 的价格告警与技术告警（穿越、上穿、下穿、高于、低于；进入、离开、在通道内、
// 在通道外；上涨、下跌、上涨 %、下跌 %，2026-10-22 读自其帮助中心），频率照 TradingView 补「每分钟最多一次」。
// 上涨下跌的窗口按时间不按根数：告警跟账户走，不挂在某张图的周期上。

/** 同时生效的上限照 OpenMarket Plus 的 50 个；记录留最近 200 条。 */
export const MAX_ACTIVE_ALERTS = 50
export const MAX_ALERTS = 200
export const MAX_ALERT_LOG = 200
export const MAX_ALERT_NOTE = 200
const MAX_REF = 32
const MINUTE = 60_000

/**
 * 价位类：cross 穿越（哪个方向都算）、above 上穿、below 下穿（这三个是一下子的事）；greater 高于、less 低于（是一种状态）。
 * 通道类（price 是下沿、upper 是上沿）：enter 进入、exit 离开（一下子的事）；inside 在通道内、outside 在通道外（状态）。
 * 移动类（price 是幅度、window 是窗口）：up / down 在窗口内从最低涨了 / 从最高跌了这么多，upPct / downPct 按百分比（状态）。
 */
export type AlertCondition =
  | 'cross'
  | 'above'
  | 'below'
  | 'greater'
  | 'less'
  | 'enter'
  | 'exit'
  | 'inside'
  | 'outside'
  | 'up'
  | 'down'
  | 'upPct'
  | 'downPct'
export type ConditionKind = 'level' | 'channel' | 'move'
/**
 * once：触发一次就停（已触发）；every：每次发生（状态类是每次由不成立变成成立）触发一次，一直生效；
 * minute：照 TradingView 的 Once per minute，发生或成立期间最多每分钟一次。
 */
export type AlertRepeat = 'once' | 'every' | 'minute'
/** 照 TradingView：生效、已触发停止、手动停止、已过期。 */
export type AlertStatus = 'active' | 'triggered' | 'stopped' | 'expired'

/** 条件本身：价位（或下沿、或幅度）、上沿（只有通道类有）、窗口（只有移动类有，毫秒）。 */
export type AlertRule = { condition: AlertCondition; price: number; upper: number | null; window: number | null }

export type PriceAlert = AlertRule & {
  id: string
  symbol: string
  repeat: AlertRepeat
  /** 到这一刻还没触发（或 every 一直到这一刻）就过期；null 不过期。 */
  expiresAt: number | null
  note: string
  status: AlertStatus
  createdAt: number
  /** 从这一刻起看（新建、编辑、恢复的那一刻）：之前的成交只当起点，不触发。 */
  armedAt: number
  /** 最近一次触发的时刻。 */
  triggeredAt: number | null
}

/** 触发记录的一条：哪条告警、什么时候、当时的价格。告警删了记录还留着，所以带上品种与条件。 */
export type AlertTrigger = AlertRule & {
  id: string
  alert: string
  symbol: string
  at: number
  last: number
}

export type AlertBook = { alerts: PriceAlert[]; log: AlertTrigger[] }

export type AlertDraft = {
  symbol: string
  condition: AlertCondition
  price: number
  upper?: number | null
  window?: number | null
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
  ['cross', '穿越'],
  ['above', '上穿'],
  ['below', '下穿'],
  ['greater', '高于'],
  ['less', '低于'],
  ['enter', '进入通道'],
  ['exit', '离开通道'],
  ['inside', '在通道内'],
  ['outside', '在通道外'],
  ['up', '上涨'],
  ['down', '下跌'],
  ['upPct', '上涨 %'],
  ['downPct', '下跌 %'],
]
const KIND: Record<AlertCondition, ConditionKind> = {
  cross: 'level',
  above: 'level',
  below: 'level',
  greater: 'level',
  less: 'level',
  enter: 'channel',
  exit: 'channel',
  inside: 'channel',
  outside: 'channel',
  up: 'move',
  down: 'move',
  upPct: 'move',
  downPct: 'move',
}
export const conditionKind = (condition: AlertCondition) => KIND[condition]
/** 一下子的事（穿过、进出通道）；其余是状态，成立期间一直成立。 */
const EVENTS = new Set<AlertCondition>(['cross', 'above', 'below', 'enter', 'exit'])
export const isPercent = (condition: AlertCondition) => condition === 'upPct' || condition === 'downPct'

export const REPEATS: readonly (readonly [AlertRepeat, string])[] = [
  ['once', '一次'],
  ['every', '每次'],
  ['minute', '每分钟'],
]
/** 移动类的窗口：1 分钟到 1 天。 */
export const WINDOWS: readonly (readonly [number, string])[] = [
  [MINUTE, '1 分钟'],
  [5 * MINUTE, '5 分钟'],
  [15 * MINUTE, '15 分钟'],
  [60 * MINUTE, '1 小时'],
  [240 * MINUTE, '4 小时'],
  [1440 * MINUTE, '1 天'],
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
const isWindow = (value: unknown): value is number => WINDOWS.some(([ms]) => ms === value)

/** 条件这几样配不配得上；配得上返回 null。通道要上沿高过下沿，移动类要窗口，百分比不超过 100。 */
function checkRule(rule: Partial<AlertRule>): string | null {
  if (!oneOf(CONDITIONS, rule.condition)) return '条件不认识'
  if (!isPrice(rule.price)) return conditionKind(rule.condition) === 'move' ? '幅度要大于 0' : '价格要大于 0'
  switch (conditionKind(rule.condition)) {
    case 'channel':
      return isPrice(rule.upper) && rule.upper > rule.price ? null : '通道的上沿要高过下沿'
    case 'move':
      if (!isWindow(rule.window)) return '窗口只能是 1 分钟、5 分钟、15 分钟、1 小时、4 小时或 1 天'
      return isPercent(rule.condition) && rule.price >= 100 ? '百分比要小于 100' : null
    case 'level':
      return null
  }
}

/** 只留这种条件用得上的：不是通道的没有上沿，不是移动类的没有窗口。 */
const ruleOf = (rule: AlertRule): AlertRule => ({
  condition: rule.condition,
  price: rule.price,
  upper: conditionKind(rule.condition) === 'channel' ? rule.upper : null,
  window: conditionKind(rule.condition) === 'move' ? rule.window : null,
})
const readRule = (entry: Partial<AlertRule>): AlertRule | null => {
  const rule = { ...entry, upper: entry.upper ?? null, window: entry.window ?? null } as AlertRule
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
      !oneOf(REPEATS, entry.repeat) ||
      !oneOf(STATUSES, entry.status) ||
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
    log.push({ id: entry.id, alert: entry.alert, symbol: entry.symbol, ...rule, at: entry.at, last: entry.last })
  }
  return { alerts, log }
}

const ok = (message?: string, id?: string): ActionResult => ({
  ok: true,
  ...(message ? { message } : {}),
  ...(id ? { id } : {}),
})
const fail = (message: string): ActionResult => ({ ok: false, message })

/** 草稿里条件以外的几样的校验；通过返回 null。 */
function checkDraft(draft: Partial<AlertDraft>, now: number): string | null {
  if (draft.symbol !== undefined && !isText(draft.symbol, MAX_REF)) return '品种代码长度 1–32'
  if (draft.repeat !== undefined && !oneOf(REPEATS, draft.repeat)) return '触发只能是一次、每次或每分钟'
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
      // 新建时品种、条件都要有（Agent 传进来的可能缺）：缺了的告警永远不触发、白占一个名额。
      if (typeof action.symbol !== 'string') return same(fail('要有品种'))
      const rule = {
        condition: action.condition,
        price: action.price,
        upper: action.upper ?? null,
        window: action.window ?? null,
      }
      const problem = checkRule(rule) ?? checkDraft(action, now)
      if (problem) return same(fail(problem))
      if (book.alerts.length >= MAX_ALERTS) return same(fail(`最多 ${MAX_ALERTS} 条告警，先删掉几条`))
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
      if (!alert) return same(fail('告警不存在'))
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
        return same(fail('已经过了到期时间，改一个新的到期时间或者不设'))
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

/** 价格从 before 走到 after，有没有朝这个方向穿过这个价（碰到也算）。跳空直接越过的也算：只看前后两个价在线的哪一边。 */
export function crossed(direction: 'above' | 'below', level: number, before: number, after: number): boolean {
  return direction === 'above' ? before < level && after >= level : before > level && after <= level
}

/** 一个价：成交（逐笔）或行情推送的那一刻。 */
export type Tick = { time: number; price: number }

/**
 * 移动类要的窗口内最高最低：每个窗口一对单调队列（滑动窗口最值的老办法，每笔摊下来是常数），所以一天的窗口也不用存一天的逐笔。
 * 一个品种一份，从开始盯这个品种起算（页面开着才判断，之前的走势不知道）。
 */
export type Trail = Map<number, { lows: Tick[]; highs: Tick[] }>
export const createTrail = (): Trail => new Map(WINDOWS.map(([ms]) => [ms, { lows: [], highs: [] }]))

function pushTrail(trail: Trail, tick: Tick) {
  for (const [ms, { lows, highs }] of trail) {
    while (lows.length && lows[lows.length - 1].price >= tick.price) lows.pop()
    lows.push(tick)
    while (highs.length && highs[highs.length - 1].price <= tick.price) highs.pop()
    highs.push(tick)
    while (lows[0].time < tick.time - ms) lows.shift()
    while (highs[0].time < tick.time - ms) highs.shift()
  }
}

/** 判定一个品种时一路带着的：上一个价、窗口内的最值、各告警上一次看时成立不成立（状态类「每次」要看由不成立变成立）。 */
export type Watch = { last: number | null; trail: Trail; held: Map<string, boolean> }
export const createWatch = (): Watch => ({ last: null, trail: createTrail(), held: new Map() })

const inside = (rule: AlertRule, price: number) => price >= rule.price && price <= rule.upper!

/** 一下子的事：从 before 到 after 有没有发生。 */
function happened(rule: AlertRule, before: number, after: number): boolean {
  switch (rule.condition) {
    case 'cross':
      return crossed('above', rule.price, before, after) || crossed('below', rule.price, before, after)
    case 'above':
    case 'below':
      return crossed(rule.condition, rule.price, before, after)
    case 'enter':
      return !inside(rule, before) && inside(rule, after)
    case 'exit':
      return inside(rule, before) && !inside(rule, after)
    default:
      return false
  }
}

/** 状态：在 price 这一刻成不成立。移动类比的是窗口内的最低（涨）或最高（跌），含这一笔。 */
function holds(rule: AlertRule, price: number, trail: Trail): boolean {
  switch (rule.condition) {
    case 'greater':
      return price > rule.price
    case 'less':
      return price < rule.price
    case 'inside':
      return inside(rule, price)
    case 'outside':
      return !inside(rule, price)
    case 'up':
    case 'upPct': {
      const low = trail.get(rule.window!)!.lows[0].price
      return rule.condition === 'up' ? price - low >= rule.price : ((price - low) / low) * 100 >= rule.price
    }
    case 'down':
    case 'downPct': {
      const high = trail.get(rule.window!)!.highs[0].price
      return rule.condition === 'down' ? high - price >= rule.price : ((high - price) / high) * 100 >= rule.price
    }
    default:
      return false
  }
}

/**
 * 一个品种的一串新价格（按时间先后，例如一批逐笔）：哪些生效的告警触发了，各记一次（同一批里来回几次也只记第一次），
 * 带触发的那一笔的价与时刻。watch.last 是这一串之前的最后一个价；没有（刚开始看）就从第一个价起算，第一个价本身不算穿过。
 * 状态类照 TradingView：生效时已经成立就触发；「每次」是每次由不成立变成成立；「每分钟」是成立期间离上次触发满一分钟。
 * 一批里可能有告警生效之前的成交（页面在后台时定时器被放慢，一批能攒一分钟）：那些只当起点，不触发；到期以后的不看。
 * watch 跟着这一串往前走（上一个价、窗口、成立与否）。
 */
export function findTriggers(
  alerts: readonly PriceAlert[],
  symbol: string,
  watch: Watch,
  ticks: readonly Tick[],
): { id: string; at: number; last: number }[] {
  const out: { id: string; at: number; last: number }[] = []
  const mine = alerts.filter((alert) => alert.status === 'active' && alert.symbol === symbol)
  // 成立与否按「告警 + 生效时刻」记：改过、恢复过的重新算，生效那一刻已经成立的照样触发。
  const key = (alert: PriceAlert) => `${alert.id}@${alert.armedAt}`
  for (const held of watch.held.keys()) if (!mine.some((alert) => key(alert) === held)) watch.held.delete(held)
  for (const tick of ticks) {
    pushTrail(watch.trail, tick)
    for (const alert of mine) {
      if (tick.time < alert.armedAt || out.some((hit) => hit.id === alert.id)) continue
      if (alert.expiresAt !== null && tick.time >= alert.expiresAt) continue
      const cooled =
        alert.triggeredAt === null || alert.triggeredAt < alert.armedAt || tick.time - alert.triggeredAt >= MINUTE
      let fire: boolean
      if (EVENTS.has(alert.condition)) {
        fire = watch.last !== null && happened(alert, watch.last, tick.price) && (alert.repeat !== 'minute' || cooled)
      } else {
        const now = holds(alert, tick.price, watch.trail)
        const before = watch.held.get(key(alert)) ?? false
        watch.held.set(key(alert), now)
        fire = now && (alert.repeat === 'every' ? !before : alert.repeat === 'minute' ? cooled : true)
      }
      if (fire) out.push({ id: alert.id, at: tick.time, last: tick.price })
    }
    watch.last = tick.price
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
      log.unshift({ id: newId(), alert: alert.id, symbol: alert.symbol, ...ruleOf(alert), at: hit.at, last: hit.last })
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
export const repeatName = (repeat: AlertRepeat) => REPEATS.find(([id]) => id === repeat)![1]
export const windowName = (window: number) => WINDOWS.find(([ms]) => ms === window)?.[1] ?? `${window / MINUTE} 分钟`

/** 「上穿 96,500」「进入通道 95,000–96,000」「上涨 2% / 1 小时」：价格怎么写由调用方给（知不知道品种精度）。 */
export function describeRule(rule: AlertRule, format: (value: number) => string): string {
  const name = conditionName(rule.condition)
  switch (conditionKind(rule.condition)) {
    case 'channel':
      return `${name} ${format(rule.price)}–${format(rule.upper!)}`
    case 'move': {
      const amount = isPercent(rule.condition) ? `${rule.price}%` : format(rule.price)
      return `${name.replace(' %', '')} ${amount} / ${windowName(rule.window!)}`
    }
    case 'level':
      return `${name} ${format(rule.price)}`
  }
}
