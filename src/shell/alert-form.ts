// SPDX-License-Identifier: AGPL-3.0-only
import {
  conditionKind,
  isPercent,
  type AlertCondition,
  type AlertRepeat,
  type AlertRule,
  type PriceAlert,
} from '@katanaview/alerts'
import { msg } from '@lingui/core/macro'
import { WINDOWS } from '../panels/kit/alerts'
import type { ShellDialog } from '../panels/kit/types'

// 建 / 改告警窗（AlertDialog）的表单逻辑：草稿怎么填、条件怎么自动选、到期怎么换成时刻、价格的步进。
// 价格、条件用户没动过时跟着现价走：打开窗口时现价可能还没到、或者是目录里拉来的旧价，实时价到了要跟上。
// 通道类、移动类（#535）：换过去的那一刻按当时的现价填好上下沿或幅度，之后不再跟。
// 日涨跌幅类（#2719）：换过去的那一刻按现在的涨跌幅（相对交易所昨收，取一位小数）填好阈值，不知道昨收时填 0；分时均价类不用填数。

export type AlertTarget = Extract<ShellDialog, { type: 'alert' }>

const HOUR = 3_600_000
const DEFAULT_WINDOW = WINDOWS[3][0]
export const EXPIRIES = [
  ['never', msg`不过期`],
  ['1h', msg`1 小时`],
  ['1d', msg`1 天`],
  ['1w', msg`1 周`],
  ['30d', msg`30 天`],
] as const
const EXPIRY_MS: Record<string, number> = { '1h': HOUR, '1d': 24 * HOUR, '1w': 7 * 24 * HOUR, '30d': 30 * 24 * HOUR }

/**
 * priceSet / conditionSet：是给定的或用户改过的；没有的话跟着现价走。expiry 'keep' 是改的时候不动原来的到期时间。
 * price 是价位或通道下沿；upper 是通道上沿，amount 是上涨下跌的幅度，change 是日涨跌幅的阈值（百分数），没换到那一类之前是 null。
 */
export type AlertDraft = {
  condition: AlertCondition
  conditionSet: boolean
  price: number
  priceSet: boolean
  upper: number | null
  amount: number | null
  change: number | null
  window: number
  repeat: AlertRepeat
  expiry: string
  note: string
}

/** 价格在现价下面是下穿，其余（上面、等于、不知道现价）是上穿。 */
export const autoCondition = (price: number, last: number | null): AlertCondition =>
  last !== null && price < last ? 'below' : 'above'

export function initialDraft(target: AlertTarget, editing: PriceAlert | null): AlertDraft {
  if (editing) {
    const kind = conditionKind(editing.condition)
    const levelLike = kind === 'level' || kind === 'channel'
    return {
      condition: editing.condition,
      conditionSet: true,
      price: target.price ?? (levelLike ? editing.price : 0),
      priceSet: levelLike || target.price !== undefined,
      upper: editing.upper,
      amount: kind === 'move' ? editing.price : null,
      change: kind === 'change' ? editing.price : null,
      window: editing.window ?? DEFAULT_WINDOW,
      repeat: editing.repeat,
      expiry: editing.expiresAt === null ? 'never' : 'keep',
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
    change: null,
    window: DEFAULT_WINDOW,
    repeat: 'once',
    expiry: 'never',
    note: '',
  }
}

/** 相对交易所昨收的涨跌幅（百分数）；不知道现价或昨收是 null。 */
export const changeFrom = (last: number | null, prevClose: number | null | undefined) =>
  last !== null && prevClose != null && prevClose > 0 ? ((last - prevClose) / prevClose) * 100 : null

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

/** 到期选项 → 到期时刻；null 不过期，undefined 不动（改的时候的「不变」）。 */
export function expiryAt(choice: string, now: number): number | null | undefined {
  if (choice === 'keep') return undefined
  return choice in EXPIRY_MS ? now + EXPIRY_MS[choice] : null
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
 * 换到日涨跌幅类时（还没有阈值）填现在的涨跌幅 changeNow（取一位小数），不知道时填 0。
 */
export function chooseCondition(
  draft: AlertDraft,
  condition: AlertCondition,
  price: number,
  precision: number | null,
  changeNow: number | null = null,
): AlertDraft {
  const next = { ...draft, condition, conditionSet: true }
  const kind = conditionKind(condition)
  if (kind === 'change' && draft.change === null)
    return { ...next, change: changeNow === null ? 0 : Math.round(changeNow * 10) / 10 }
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

/** 要存的条件：价位类用跟着现价的那个价与条件，通道类用下沿上沿，移动类用幅度与窗口，日涨跌幅类用阈值，分时均价类不用数（存 0）。 */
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
      return { condition, price: draft.change ?? 0, upper: null, window: null }
    case 'average':
      return { condition, price: 0, upper: null, window: null }
  }
}
