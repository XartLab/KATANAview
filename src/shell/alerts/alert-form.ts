// SPDX-License-Identifier: AGPL-3.0-only
import {
  changePercent,
  conditionKind,
  isPercent,
  type AlertCondition,
  type AlertRepeat,
  type AlertRule,
  type PriceAlert,
} from '@katanaview/alerts'
import { WINDOWS } from '../../panels/kit/alerts/alerts'
import { parseDateTime, toInputs } from '../../panels/chart/timeframe/go-to-date'
import type { ShellDialog } from '../../panels/kit/types'
import type { DisplayZone } from '../../time/zone'

// 建 / 改告警窗（AlertDialog）的表单逻辑：草稿怎么填、条件怎么自动选、到期怎么换成时刻、价格的步进。
// 字段与顺序照 TradingView 的创建提醒窗：品种、条件、触发（仅一次 / 每次）、到期（一个日期，或不过期）、消息。
// 价格、条件用户没动过时跟着现价走：打开窗口时现价可能还没到、或者是目录里拉来的旧价，实时价到了要跟上。
// 通道类、移动类（#535）：换过去的那一刻按当时的现价填好上下沿或幅度，之后不再跟。

export type AlertTarget = Extract<ShellDialog, { type: 'alert' }>

const DEFAULT_WINDOW = WINDOWS[3][0]
/** 把「不过期」关掉时先填的到期：从现在起 30 天。起步值（待定）：沿用原来到期选项里最长的一档，TradingView 的帮助页没写默认到期。 */
export const DEFAULT_EXPIRY_MS = 30 * 24 * 3_600_000

/**
 * priceSet / conditionSet：是给定的或用户改过的；没有的话跟着现价走。
 * 到期：expiryOpen 是「不过期」；关掉时 expiryDate / expiryTime 是显示时区里的日期与时刻。改的时候没碰到期（expiryTouched 是 false）就不动原来的到期时间。
 * change 是日涨跌幅的阈值（%），changeSet 同 priceSet。price 是价位或通道下沿；upper 是通道上沿，amount 是上涨下跌的幅度，没换到那一类之前是 null。
 */
export type AlertDraft = {
  condition: AlertCondition
  conditionSet: boolean
  price: number
  priceSet: boolean
  upper: number | null
  amount: number | null
  change: number
  changeSet: boolean
  window: number
  repeat: AlertRepeat
  expiryOpen: boolean
  expiryDate: string
  expiryTime: string
  expiryTouched: boolean
  note: string
}

/** 价格在现价下面是下穿，其余（上面、等于、不知道现价）是上穿。 */
export const autoCondition = (price: number, last: number | null): AlertCondition =>
  last !== null && price < last ? 'below' : 'above'

export function initialDraft(target: AlertTarget, editing: PriceAlert | null, zone: DisplayZone): AlertDraft {
  if (editing) {
    const expiry = editing.expiresAt === null ? null : toInputs(editing.expiresAt, zone)
    const kind = conditionKind(editing.condition)
    const move = kind === 'move'
    const priced = kind === 'level' || kind === 'channel'
    return {
      condition: editing.condition,
      conditionSet: true,
      price: target.price ?? (priced ? editing.price : 0),
      priceSet: priced || target.price !== undefined,
      upper: editing.upper,
      amount: move ? editing.price : null,
      change: kind === 'change' ? editing.price : 0,
      changeSet: kind === 'change',
      window: editing.window ?? DEFAULT_WINDOW,
      repeat: editing.repeat,
      expiryOpen: expiry === null,
      expiryDate: expiry?.date ?? '',
      expiryTime: expiry?.time ?? '',
      expiryTouched: false,
      note: editing.note,
    }
  }
  return {
    condition: target.condition ?? 'above',
    conditionSet: target.condition !== undefined,
    price: target.price ?? 0,
    priceSet: target.price !== undefined,
    upper: null,
    amount: null,
    change: 0,
    changeSet: false,
    window: DEFAULT_WINDOW,
    repeat: 'once',
    expiryOpen: true,
    expiryDate: '',
    expiryTime: '',
    expiryTouched: false,
    note: '',
  }
}

/** 按品种的价格精度取整（不知道精度时不动）。 */
export const roundPrice = (value: number, precision: number | null) =>
  precision === null ? value : Number(value.toFixed(precision))

/** 现在显示、要存的价格与条件：没给定、没改过的跟着现价。 */
export function effectiveDraft(
  draft: AlertDraft,
  last: number | null,
  precision: number | null,
): { price: number; condition: AlertCondition } {
  // 现价也按精度取整再比：价格跟着现价时两边相等，是上穿。
  const now = last === null ? null : roundPrice(last, precision)
  const price = draft.priceSet || now === null ? draft.price : now
  return { price, condition: draft.conditionSet ? draft.condition : autoCondition(price, now) }
}

/** 关掉「不过期」：日期与时刻填成 now 往后 DEFAULT_EXPIRY_MS（已经有日期的，例如编辑时原来的到期，不动）。 */
export function setExpiryOpen(draft: AlertDraft, open: boolean, now: number, zone: DisplayZone): AlertDraft {
  if (open || draft.expiryDate !== '') return { ...draft, expiryOpen: open, expiryTouched: true }
  const fill = toInputs(now + DEFAULT_EXPIRY_MS, zone)
  return { ...draft, expiryOpen: false, expiryDate: fill.date, expiryTime: fill.time, expiryTouched: true }
}

/**
 * 草稿的到期 → 要存的到期时刻：null 不过期，undefined 不动（改的时候没碰到期），'invalid' 是日期填得不对。
 * 时刻留空是当天 0 点（日期时间框的规矩）；已经过了的由服务回答（建的时候就不让存）。
 */
export function expiryOf(
  draft: AlertDraft,
  editing: boolean,
  zone: DisplayZone,
): number | null | undefined | 'invalid' {
  if (editing && !draft.expiryTouched) return undefined
  if (draft.expiryOpen) return null
  return parseDateTime(draft.expiryDate, draft.expiryTime, zone) ?? 'invalid'
}

/** 数字框的步进：品种的最小价位（品种目录的 tickSize）；不知道时按价格的量级取五位有效数字那一位。 */
export function priceStep(tick: number | null, price: number): number {
  if (tick !== null) return tick
  if (!(price > 0)) return 1
  return 10 ** (Math.floor(Math.log10(price)) - 4)
}

/**
 * 换条件。换到通道类时（还没有上沿）按现在的价上下各 1% 填好下沿上沿；换到移动类时（还没有幅度、或百分比与否变了）
 * 百分比填 1，价差填现价的 1%（按精度取整，不知道现价时是 1）。price 是现在显示的价（跟着现价走的那个）。
 * 换到日涨跌幅类时阈值由 startChange 填，用户改过就不动。
 */
export function chooseCondition(
  draft: AlertDraft,
  condition: AlertCondition,
  price: number,
  precision: number | null,
  prevClose: number | null = null,
  last: number | null = null,
): AlertDraft {
  const next = { ...draft, condition, conditionSet: true }
  const kind = conditionKind(condition)
  if (kind === 'channel' && draft.upper === null && price > 0)
    return {
      ...next,
      price: roundPrice(price * 0.99, precision),
      priceSet: true,
      upper: roundPrice(price * 1.01, precision),
    }
  if (kind === 'change' && !draft.changeSet)
    return { ...next, change: startChange(condition, draft.priceSet ? draft.price : null, prevClose, last) }
  if (
    kind === 'move' &&
    (draft.amount === null ||
      (conditionKind(draft.condition) === 'move' && isPercent(draft.condition) !== isPercent(condition)))
  )
    return { ...next, amount: isPercent(condition) ? 1 : price > 0 ? roundPrice(price * 0.01, precision) || 1 : 1 }
  return next
}

/** 朝上（上穿、高于）还是朝下的涨跌幅条件。 */
const rising = (condition: AlertCondition) => condition === 'chgAbove' || condition === 'chgGreater'

/**
 * 涨跌幅阈值先填多少：给定了价位的（图上右键某个价），就是那个价的涨跌幅；否则是现在往那个方向的下一个整数百分点，
 * 不知道现在的涨跌幅时是 ±1。
 */
export function startChange(
  condition: AlertCondition,
  price: number | null,
  prevClose: number | null,
  last: number | null,
): number {
  if (price !== null && price > 0 && prevClose !== null) return Number(changePercent(price, prevClose).toFixed(2))
  const now = last !== null && prevClose !== null ? changePercent(last, prevClose) : 0
  return rising(condition) ? Math.floor(now) + 1 : Math.ceil(now) - 1
}

/**
 * 日涨跌幅的阈值离现在多远（百分点，按界面的两位小数）：gap 还差这么多；met 现在就成立，存了马上触发；
 * past 已经过了那条线，要先退回去再穿过来才触发。
 */
export function changeStatus(
  condition: AlertCondition,
  threshold: number,
  now: number,
): { state: 'gap'; gap: number } | { state: 'met' | 'past' } {
  const gap = Number((rising(condition) ? threshold - now : now - threshold).toFixed(2))
  if (gap > 0) return { state: 'gap', gap }
  return { state: condition === 'chgGreater' || condition === 'chgLess' ? 'met' : 'past' }
}

/** 涨跌幅阈值对应的价位；超出今天涨停价或跌停价的，另说是哪一边（涨跌停价按 tick 取整，差半个价位以内算够得着）。 */
export function changeTarget(
  threshold: number,
  prevClose: number,
  limits: { limitUp?: number | null; limitDown?: number | null },
  tick: number,
): { price: number; beyond: 'up' | 'down' | null } {
  const price = prevClose * (1 + threshold / 100)
  const beyond =
    limits.limitUp != null && price > limits.limitUp + tick / 2
      ? 'up'
      : limits.limitDown != null && price < limits.limitDown - tick / 2
        ? 'down'
        : null
  return { price, beyond }
}

/** 要存的条件：价位类用跟着现价的那个价与条件，通道类用下沿上沿，移动类用幅度与窗口，日涨跌幅类用阈值，分时均价类什么都不用。 */
export function draftRule(draft: AlertDraft, last: number | null, precision: number | null): AlertRule {
  const { price, condition } = effectiveDraft(draft, last, precision)
  switch (conditionKind(condition)) {
    case 'channel':
      return { condition, price: draft.price, upper: draft.upper, window: null }
    case 'move':
      return { condition, price: draft.amount ?? 0, upper: null, window: draft.window }
    case 'level':
      return { condition, price, upper: null, window: null }
    case 'change':
      return { condition, price: draft.change, upper: null, window: null }
    case 'average':
      return { condition, price: 0, upper: null, window: null }
  }
}
