// SPDX-License-Identifier: AGPL-3.0-only
import {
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
 * price 是价位或通道下沿；upper 是通道上沿，amount 是上涨下跌的幅度，没换到那一类之前是 null。
 */
export type AlertDraft = {
  condition: AlertCondition
  conditionSet: boolean
  price: number
  priceSet: boolean
  upper: number | null
  amount: number | null
  window: number
  repeat: AlertRepeat
  expiryOpen: boolean
  expiryDate: string
  expiryTime: string
  expiryTouched: boolean
  note: string
  /** 提示音：'follow' 跟随设置。 */
  sound: string
}

/** 价格在现价下面是下穿，其余（上面、等于、不知道现价）是上穿。 */
export const autoCondition = (price: number, last: number | null): AlertCondition =>
  last !== null && price < last ? 'below' : 'above'

export function initialDraft(target: AlertTarget, editing: PriceAlert | null, zone: DisplayZone): AlertDraft {
  if (editing) {
    const expiry = editing.expiresAt === null ? null : toInputs(editing.expiresAt, zone)
    const move = conditionKind(editing.condition) === 'move'
    return {
      condition: editing.condition,
      conditionSet: true,
      price: target.price ?? (move ? 0 : editing.price),
      priceSet: !move || target.price !== undefined,
      upper: editing.upper,
      amount: move ? editing.price : null,
      window: editing.window ?? DEFAULT_WINDOW,
      repeat: editing.repeat,
      expiryOpen: expiry === null,
      expiryDate: expiry?.date ?? '',
      expiryTime: expiry?.time ?? '',
      expiryTouched: false,
      note: editing.note,
      sound: editing.sound ?? 'follow',
    }
  }
  return {
    condition: target.condition ?? 'above',
    conditionSet: target.condition !== undefined,
    price: target.price ?? 0,
    priceSet: target.price !== undefined,
    upper: null,
    amount: null,
    window: DEFAULT_WINDOW,
    repeat: 'once',
    expiryOpen: true,
    expiryDate: '',
    expiryTime: '',
    expiryTouched: false,
    note: '',
    sound: 'follow',
  }
}

/** 按品种的价格精度取整（不知道精度时不动）。 */
export const roundPrice = (value: number, precision: number | null) =>
  precision === null ? value : Number(value.toFixed(precision))

/** 没填价格时离现价多远：0.5%。 */
export const DEFAULT_GAP = 0.005

/**
 * 没填价格时的默认价：离开现价 0.5%（下穿、低于放在下面，其余在上面），落在最小跳动 tick 的整数倍上，至少隔一档。
 * 等于现价的话，建好后价格在它附近一跳就响；不在档位上的价交易所不收。tick 没给就按精度的最后一位算；
 * 精度也不知道时只按比例。放不下（往下会到 0 或更小）返回 0，界面上留空让人自己填。
 */
export function defaultPrice(
  now: number,
  condition: AlertCondition,
  precision: number | null,
  tick: number | null = null,
): number {
  const down = condition === 'below' || condition === 'less'
  const step = tick !== null && tick > 0 ? tick : precision === null ? null : 10 ** -precision
  if (step === null) return now * (down ? 1 - DEFAULT_GAP : 1 + DEFAULT_GAP)
  const gap = Math.max(1, Math.ceil((now * DEFAULT_GAP) / step - 1e-9))
  const at = now / step
  const index = down ? Math.ceil(at - 1e-9) - gap : Math.floor(at + 1e-9) + gap
  if (index <= 0) return 0
  const digits = Math.max(precision ?? 0, Math.ceil(-Math.log10(step) - 1e-9), 0)
  return Number((index * step).toFixed(digits))
}

/** 现在显示、要存的价格与条件：没给定、没改过的跟着现价（价格离现价一点，见 defaultPrice）。tick 是品种的最小跳动。 */
export function effectiveDraft(
  draft: AlertDraft,
  last: number | null,
  precision: number | null,
  tick: number | null = null,
): { price: number; condition: AlertCondition } {
  const now = last === null ? null : roundPrice(last, precision)
  const price =
    draft.priceSet || now === null
      ? draft.price
      : defaultPrice(now, draft.conditionSet ? draft.condition : 'above', precision, tick)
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
 */
export function chooseCondition(
  draft: AlertDraft,
  condition: AlertCondition,
  price: number,
  precision: number | null,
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
  if (
    kind === 'move' &&
    (draft.amount === null ||
      (conditionKind(draft.condition) === 'move' && isPercent(draft.condition) !== isPercent(condition)))
  )
    return { ...next, amount: isPercent(condition) ? 1 : price > 0 ? roundPrice(price * 0.01, precision) || 1 : 1 }
  return next
}

/** 要存的条件：价位类用跟着现价的那个价与条件，通道类用下沿上沿，移动类用幅度与窗口。 */
export function draftRule(
  draft: AlertDraft,
  last: number | null,
  precision: number | null,
  tick: number | null = null,
): AlertRule {
  const { price, condition } = effectiveDraft(draft, last, precision, tick)
  switch (conditionKind(condition)) {
    case 'channel':
      return { condition, price: draft.price, upper: draft.upper, window: null }
    case 'move':
      return { condition, price: draft.amount ?? 0, upper: null, window: draft.window }
    case 'level':
    case 'signal':
      return { condition, price, upper: null, window: null }
    case 'date':
      return { condition, price: draft.price, upper: null, window: null }
  }
}
