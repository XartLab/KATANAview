// SPDX-License-Identifier: AGPL-3.0-only
import { lotReminderPlan, type LotPlan, type LotSetting, type PriceAlert } from '@katanaview/alerts'
import type { Account, PositionRow } from '@katanaview/ledger'
import { isCnVenue } from '@katanaview/market/catalog'
import { isTradingDay } from '@katanaview/market/rules'
import { t } from '@lingui/core/macro'

// 持仓提醒（#3067）对话框的显示逻辑：仓位里的买入批次（台账 FIFO 批次）一行一个，带上它已有的提醒；交易日历怎么交给
// 纯函数 lotReminderPlan（@katanaview/alerts）；离止盈止损还差多少、到期还剩几个交易日。批次本身只读台账，提醒的增删只经 alertAction。

const DAY = 86_400_000
const shift = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/**
 * 从 from（含）起 span 个自然日里的交易日，交给 lotReminderPlan。到期日最远能写到一年后（对话框的日期框不限，
 * 但持有 250 个交易日约是一年），给 400 个自然日；日历里没有的年份按周一至周五算（isTradingDay 的口径）。
 */
export function tradingDaysFrom(from: string, calendar: string | undefined, span = 400): string[] {
  const out: string[] = []
  for (let offset = 0; offset <= span; offset += 1) {
    const day = shift(from, offset)
    if (isTradingDay(day, calendar)) out.push(day)
  }
  return out
}

const naturalDays = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)

/**
 * 一个批次要的交易日：从它自己的买入日起，覆盖到它要的到期（#3078：原来整条仓位共用一份、从最早的批次起 400 天，新批次被旧批次卡住）。
 * 到期日：到那天再加两周；持有 N 个交易日：一个交易日按 1.6 个自然日折（A 股一年约 242 个交易日 / 365 天，春节、国庆长假在里面）再加一个月；
 * 都不少于 400 天（对话框里改参数时不用每次重算一份更长的）。
 */
export function lotCalendar(buyDay: string, due: LotSetting['due'], calendar: string | undefined): string[] {
  const span =
    due === null ? 0 : 'date' in due ? naturalDays(buyDay, due.date) + 14 : Math.ceil(due.holdDays * 1.6) + 30
  return tradingDaysFrom(buyDay, calendar, Math.max(400, span))
}

/** 一个批次按 setting 算提醒（日历按这个批次自己生成）。 */
export function planLot(input: {
  account: string
  symbol: string
  line: Pick<LotLine, 'trade' | 'cost' | 'buyDay'>
  tick: number
  setting: LotSetting
  calendar: string | undefined
  /** 买入当天就能卖（T+0）。 */
  sameDay?: boolean
}): LotPlan {
  const { account, symbol, line, tick, setting, calendar, sameDay } = input
  return lotReminderPlan({
    lot: { account, trade: line.trade, symbol, cost: line.cost, buyDay: line.buyDay, sameDay },
    tick,
    ...setting,
    tradingDays: lotCalendar(line.buyDay, setting.due, calendar),
  })
}

/** 到期还剩几个交易日：today 之后到 due（含）之间的交易日数；当天是 0，过了是负数（过了几个交易日）。 */
export function tradingDaysLeft(today: string, due: string, calendar: string | undefined): number {
  if (today === due) return 0
  const [from, to, sign] = today < due ? [today, due, 1] : [due, today, -1]
  let count = 0
  for (let day = shift(from, 1); day <= to; day = shift(day, 1)) if (isTradingDay(day, calendar)) count += 1
  return count * sign
}

/** 仓位里的一个买入批次与它的提醒。 */
export type LotLine = {
  /** 买入成交的 id，也是批次的 id。 */
  trade: string
  buyDay: string
  qty: string
  cost: string
  /** 这个批次现在的提醒（批次卖完标过的不算），按止盈、止损、到期排。 */
  reminders: PriceAlert[]
  /** 用户上次设的参数；没设过是 null。 */
  setting: LotSetting | null
}

const ORDER = { target: 0, stop: 1, due: 2 } as const

/** 一条仓位（账户 × 品种，净头寸）里的多头批次，先买的在前；dayOf 把成交时刻换成它所属的交易日。 */
export function lotLines(
  position: Pick<PositionRow, 'accountId' | 'lots'> | undefined,
  alerts: readonly PriceAlert[],
  dayOf: (time: number) => string,
): LotLine[] {
  if (!position) return []
  return position.lots
    .filter((lot) => lot.direction === 'long')
    .map((lot) => {
      const reminders = alerts
        .filter((alert) => alert.lot?.account === position.accountId && alert.lot.trade === lot.id && !alert.lot.ended)
        .sort((a, b) => ORDER[a.lot!.role] - ORDER[b.lot!.role])
      return {
        trade: lot.id,
        buyDay: dayOf(lot.time),
        qty: lot.qty,
        cost: lot.price,
        reminders,
        setting: reminders[0]?.lot?.setting ?? null,
      }
    })
}

/** 对话框的表单：数字框里的值（0 是不设），到期的写法。 */
export type LotForm = {
  targetPct: number
  stopPct: number
  dueMode: 'none' | 'hold' | 'date'
  holdDays: number
  date: string
  leadDays: number
}

/**
 * 表单的起点：批次上次设过就照原样填回去；没设过用 TSP 新建批次的默认值（frontend/src/custom/lots/Page.tsx 的空批次：
 * 止盈 0、止损 0、提前 1 天，e86be45），0 是不设。持有天数没设过时先填 20 个交易日（约一个月，只是框里的起点，选了「持有」才生效）。
 */
export function lotForm(setting: LotSetting | null): LotForm {
  const due = setting?.due ?? null
  return {
    targetPct: setting?.targetPct ?? 0,
    stopPct: setting?.stopPct ?? 0,
    dueMode: due === null ? 'none' : 'holdDays' in due ? 'hold' : 'date',
    holdDays: due && 'holdDays' in due ? due.holdDays : 20,
    date: due && 'date' in due ? due.date : '',
    leadDays: setting?.leadDays ?? 1,
  }
}

export const settingOf = (form: LotForm): LotSetting => ({
  targetPct: form.targetPct,
  stopPct: form.stopPct,
  due: form.dueMode === 'hold' ? { holdDays: form.holdDays } : form.dueMode === 'date' ? { date: form.date } : null,
  leadDays: form.leadDays,
})

/**
 * 「离目标还差多少」的双向刻度：左端止损、右端止盈，成本在中间某处，现价是一个点；都换成 0–1 的位置。
 * 只设了一边时另一边按成本对称补上（刻度不至于退成一个点）；现价跑出两端时钉在端上，over 说是哪一端。
 */
export function rangeOf(
  cost: number,
  last: number | null,
  stop: number | null,
  target: number | null,
): { cost: number; last: number | null; over: 'low' | 'high' | null } | null {
  if (stop === null && target === null) return null
  const low = stop ?? cost - (target! - cost)
  const high = target ?? cost + (cost - stop!)
  if (!(high > low)) return null
  const at = (value: number) => Math.min(1, Math.max(0, (value - low) / (high - low)))
  return {
    cost: at(cost),
    last: last === null ? null : at(last),
    over: last === null ? null : last <= low ? 'low' : last >= high ? 'high' : null,
  }
}

/** 从现价到某个价还差多少（百分比，带方向）；没有现价是 null。 */
export const gapPercent = (last: number | null, level: number) => (last === null ? null : ((level - last) / last) * 100)

/**
 * 仓位簿这一行能不能设持仓提醒：A 股（有交易规则的场所）的多头仓位才有铃，别的行不画（null）；
 * 均价记账的账户没有分批次，铃是灰的并说为什么。count 是这条仓位上生效的批次提醒条数。
 */
export function lotAvailability(
  leg: { accountId: string; instrument: string; qty: string },
  account: Pick<Account, 'costMethod'> | undefined,
  alerts: readonly PriceAlert[],
): { ok: boolean; why?: string; count: number } | null {
  if (!isCnVenue(leg.instrument.slice(leg.instrument.lastIndexOf('.') + 1)) || !(Number(leg.qty) > 0)) return null
  const count = alerts.filter(
    (alert) =>
      alert.status === 'active' &&
      alert.symbol === leg.instrument &&
      alert.lot?.account === leg.accountId &&
      !alert.lot.ended,
  ).length
  if (account?.costMethod === 'average')
    return { ok: false, why: t`这个账户按均价记账，没有分批次；改成先进先出（FIFO）后才能按批次提醒`, count }
  return { ok: true, count }
}
