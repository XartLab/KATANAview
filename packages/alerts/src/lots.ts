// SPDX-License-Identifier: AGPL-3.0-only
import { isText, MAX_REF, oneOf } from './rules.ts'
import type {
  AlertAction,
  AlertBook,
  AlertDraft,
  AlertOutcome,
  LotAction,
  LotEnd,
  LotRole,
  LotSetting,
  LotTag,
  Message,
  PriceAlert,
} from './types.ts'

// 持仓提醒（#3067，对齐 TSP G06）：交易台账里一个买入批次 → 止盈、止损、到期三条提醒，进服务端的告警簿（页面关着也判）。
// 口径照 tick-stock-panel（MIT，提交 e86be45，2026-12-24 读）backend/app/strategy/lots.py 的 lot_to_rules：
// 止盈 close >= 成本 ×（1 + 止盈%），止损 close <= 成本 ×（1 − 止损%），任一触发；到期按到期日提前 lead_days 天提醒；
// 止盈、止损、到期至少设一项（validate_lot）。批次与派生规则同锁写入、删批次级联删规则照 backend/app/api/lots.py。
// 我们有意不同的几处（金样例 lots.golden.json 的 differences 逐条列了原因）：
// - 价格按最小变动价位四舍五入（股票 0.01、ETF 0.001），TSP 四舍五入到 4 位小数：挂不出 4 位小数的价，提醒价要是能成交的价。
// - 到期按 A 股交易日数：可以写「持有 N 个交易日」（买入日之后第 N 个交易日），也可以写到期日（落在休市日取它之前最后一个交易日）；
//   提前几天也按交易日数。TSP 按自然日，自己在注释里写了「到期落在休市日不会顺延，交易日历口径待定」。
// - 止盈、止损拆成两条（TSP 是一条 OR 规则）：告警簿一条只有一个条件；拆开以后哪一边触发的、图上的两条线各自看得清。
// - 只提醒一次（TSP 冷却一天、条件成立期间每天再报）：触发后变「已触发」，要再盯就在告警面板里恢复。
// - 批次不另存：批次来自台账，卖完（FIFO 扣光）由页面发 endLots 把提醒停下、写明原因；TSP 的批次与持仓是两份，卖了还在提醒。
// 输入输出都是普通 JSON（以后换 Rust 实现，调用方不动）。

/** 到期提醒在提醒那天的几点触发：北京时间 9:15，集合竞价开始（TSP 在交易日的第一轮行情轮询时报，这里取同一个「开盘前」的时点）。 */
const REMIND_CLOCK_UTC = 'T01:15:00Z'
/** 百分比最多几位小数（输入框的步长是 0.1，留到 4 位足够）。 */
const PCT_SCALE = 10_000n

export type LotPlanInput = {
  lot: { account: string; trade: string; symbol: string; cost: string; buyDay: string; sameDay?: boolean }
  /** 最小变动价位（股票 0.01、ETF 0.001），由调用方按品种规则给。 */
  tick: number
  /** 止盈 %、止损 %：0 是不设。 */
  targetPct: number
  stopPct: number
  /** 到期：持有几个交易日，或到期日（'YYYY-MM-DD'）；null 不设。 */
  due: { holdDays: number } | { date: string } | null
  /** 提前几个交易日提醒。 */
  leadDays: number
  /** A 股交易日（升序），至少从买入日覆盖到到期日；由调用方按交易日历给。 */
  tradingDays: readonly string[]
}

/** raw 是 TSP 口径的价（round(成本 ×（1 ± %），4)），price 是按最小变动价位取整后真正用的价。 */
export type LotLevel = { raw: number; price: number }
/** day 到期的交易日；remindOn 提醒的交易日（到期日前 lead 个交易日）；at 提醒的时刻（UTC 毫秒）。 */
export type LotDue = { day: string; remindOn: string; at: number; lead: number }

export type LotPlan =
  | { ok: true; target: LotLevel | null; stop: LotLevel | null; due: LotDue | null; drafts: AlertDraft[] }
  | { ok: false; message: Message }

/** 十进制字符串 → 整数与小数位数（'10.37' → 1037n, 2）。 */
function scaled(text: string): { units: bigint; places: number } | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim())
  if (!match) return null
  const fraction = match[2] ?? ''
  return { units: BigInt(match[1] + fraction), places: fraction.length }
}

const decimalText = (value: number) => {
  const text = String(value)
  return /e/i.test(text) ? value.toFixed(12).replace(/0+$/, '') : text
}

/** 成本 ×（1 + sign × pct%）四舍五入到 tick：整数上算，.5 处不受浮点影响。 */
export function roundToTick(cost: string, pct: number, sign: 1 | -1, tick: number): number | null {
  const base = scaled(cost)
  const step = scaled(decimalText(tick))
  if (!base || !step || step.units <= 0n) return null
  const factor = PCT_SCALE * 100n + BigInt(sign) * BigInt(Math.round(pct * Number(PCT_SCALE)))
  if (factor <= 0n) return null
  // 价 = base.units × factor / (10^base.places × 10^6)；按 tick 算几格 = 价 / (step.units / 10^step.places)
  const numerator = base.units * factor * 10n ** BigInt(step.places)
  const denominator = 10n ** BigInt(base.places) * PCT_SCALE * 100n * step.units
  const ticks = (2n * numerator + denominator) / (2n * denominator)
  const units = ticks * step.units
  const digits = units.toString().padStart(step.places + 1, '0')
  const text = step.places > 0 ? `${digits.slice(0, -step.places)}.${digits.slice(-step.places)}` : digits
  return Number(text)
}

/** TSP 的价：round(cost * (1 ± pct / 100), 4)，同 Python 对二进制浮点的 round。 */
const tspLevel = (cost: string, pct: number, sign: 1 | -1) =>
  Number((Number(cost) * (1 + (sign * pct) / 100)).toFixed(4))

const fail = (message: Message): LotPlan => ({ ok: false, message })
const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
const nonNegative = (value: number) => Number.isFinite(value) && value >= 0

/** 一个批次的提醒怎么设：止盈、止损价，到期与提醒的交易日，以及要交给告警簿的草稿（setLot 的 drafts）。 */
export function lotReminderPlan(input: LotPlanInput): LotPlan {
  const { lot, tick, targetPct, stopPct, due, leadDays, tradingDays } = input
  if (!nonNegative(targetPct) || !nonNegative(stopPct))
    return fail(/*i18n*/ { id: 'alerts.lot.negativePct', message: '止盈 %、止损 % 不能是负数' })
  if (stopPct >= 100) return fail(/*i18n*/ { id: 'alerts.lot.stopTooBig', message: '止损 % 要小于 100' })
  if (!Number.isInteger(leadDays) || leadDays < 0)
    return fail(/*i18n*/ { id: 'alerts.lot.badLead', message: '提前天数要是不小于 0 的整数' })
  if (targetPct === 0 && stopPct === 0 && due === null)
    return fail(/*i18n*/ { id: 'alerts.lot.nothing', message: '止盈、止损、到期至少设一项' })
  const cost = scaled(lot.cost)
  if (!cost || cost.units <= 0n) return fail(/*i18n*/ { id: 'alerts.lot.badCost', message: '批次的成本要大于 0' })

  const level = (pct: number, sign: 1 | -1): LotLevel | null => {
    if (pct === 0) return null
    const price = roundToTick(lot.cost, pct, sign, tick)
    return price === null || price <= 0 ? null : { raw: tspLevel(lot.cost, pct, sign), price }
  }
  const target = level(targetPct, 1)
  const stop = level(stopPct, -1)
  if (stopPct > 0 && stop === null)
    return fail(/*i18n*/ { id: 'alerts.lot.stopZero', message: '止损价取整后是 0，止损 % 设小一点' })

  let plannedDue: LotDue | null = null
  if (due !== null) {
    const days = tradingDays
    const short = fail(/*i18n*/ { id: 'alerts.lot.noCalendar', message: '交易日历不够长，算不出到期日' })
    const from = days.findIndex((day) => day >= lot.buyDay)
    if (from < 0) return short
    // 买入日在日历里的位置；买入日不是交易日（手工补录写了周末）时是它之前的那一格，下一个交易日算「之后第 1 个」。
    const bought = days[from] === lot.buyDay ? from : from - 1
    let at: number
    if ('holdDays' in due) {
      if (!Number.isInteger(due.holdDays) || due.holdDays < 1)
        return fail(/*i18n*/ { id: 'alerts.lot.badHold', message: '持有天数要是不小于 1 的整数' })
      at = bought + due.holdDays
      if (at >= days.length) return short
    } else {
      if (!isDay(due.date)) return fail(/*i18n*/ { id: 'alerts.lot.badDate', message: '到期日要写成 年-月-日' })
      if (days.at(-1)! < due.date) return short
      // 到期日落在休市日：取它之前的最后一个交易日（到期那天要能操作）。
      at = days.length - 1
      while (at >= 0 && days[at]! > due.date) at -= 1
      if (due.date <= lot.buyDay || at <= bought)
        return fail(/*i18n*/ { id: 'alerts.lot.dateBeforeBuy', message: '到期日要在买入日之后的交易日' })
    }
    const remind = Math.max(bought, 0, at - leadDays)
    plannedDue = {
      day: days[at]!,
      remindOn: days[remind]!,
      at: Date.parse(`${days[remind]!}${REMIND_CLOCK_UTC}`),
      lead: at - remind,
    }
  }

  const setting: LotSetting = { targetPct, stopPct, due, leadDays }
  const tag = (role: LotRole): LotTag => ({
    account: lot.account,
    trade: lot.trade,
    role,
    cost: Number(lot.cost),
    day: lot.buyDay,
    setting,
    ...(lot.sameDay ? { sameDay: true as const } : {}),
  })
  const drafts: AlertDraft[] = []
  if (target)
    drafts.push({ symbol: lot.symbol, condition: 'atLeast', price: target.price, repeat: 'once', lot: tag('target') })
  if (stop)
    drafts.push({ symbol: lot.symbol, condition: 'atMost', price: stop.price, repeat: 'once', lot: tag('stop') })
  if (plannedDue)
    drafts.push({ symbol: lot.symbol, condition: 'date', price: plannedDue.at, repeat: 'once', lot: tag('due') })
  return { ok: true, target, stop, due: plannedDue, drafts }
}

// ---- 告警簿里的批次标识与修改 ----

const ROLES: readonly LotRole[] = ['target', 'stop', 'due']
const ENDS: readonly LotEnd[] = ['soldOut', 'changed', 'exRight']

const isCount = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min

function decodeSetting(value: unknown): LotSetting | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<Record<keyof LotSetting, unknown>>
  const pct = (item: unknown) => typeof item === 'number' && Number.isFinite(item) && item >= 0 && item < 1000
  if (!pct(raw.targetPct) || !pct(raw.stopPct) || !isCount(raw.leadDays, 0)) return null
  const due = raw.due as { holdDays?: unknown; date?: unknown } | null | undefined
  const decoded =
    due === null || due === undefined
      ? null
      : isCount(due.holdDays, 1)
        ? { holdDays: due.holdDays }
        : isDay(due.date)
          ? { date: due.date }
          : undefined
  if (decoded === undefined) return null
  return { targetPct: raw.targetPct as number, stopPct: raw.stopPct as number, due: decoded, leadDays: raw.leadDays }
}

/** 读存档里的批次标识；不认识的是 null。 */
export function decodeLotTag(value: unknown): LotTag | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<LotTag>
  if (!isText(raw.account, 64) || !isText(raw.trade, 64) || !oneOf(ROLES, raw.role)) return null
  if (typeof raw.cost !== 'number' || !Number.isFinite(raw.cost) || raw.cost <= 0 || !isDay(raw.day)) return null
  const setting = decodeSetting(raw.setting)
  if (!setting) return null
  return {
    account: raw.account,
    trade: raw.trade,
    role: raw.role,
    cost: raw.cost,
    day: raw.day,
    setting,
    ...(oneOf(ENDS, raw.ended) ? { ended: raw.ended } : {}),
    ...(raw.sameDay === true ? { sameDay: true as const } : {}),
    ...(isDay(raw.retry) ? { retry: raw.retry } : {}),
  }
}

const sameLot = (alert: PriceAlert, account: string, trade: string) =>
  alert.lot?.account === account && alert.lot.trade === trade

type Apply = (book: AlertBook, action: AlertAction, now: number, newId: () => string) => AlertOutcome

/** 持仓提醒的修改。建提醒借用告警簿的 create（同一套校验与上限），由 book.ts 传进来，免得两个文件互相引用。 */
export function applyLotAction(
  book: AlertBook,
  action: LotAction,
  now: number,
  newId: () => string,
  apply: Apply,
): AlertOutcome {
  if (action.type === 'endLots') {
    let changed = false
    const alerts = book.alerts.map((alert) => {
      const end = alert.lot && !alert.lot.ended && action.lots.find((item) => sameLot(alert, item.account, item.trade))
      if (!end || !alert.lot) return alert
      changed = true
      return {
        ...alert,
        status: alert.status === 'active' ? ('stopped' as const) : alert.status,
        lot: { ...alert.lot, ended: end.reason },
      }
    })
    return { book: changed ? { ...book, alerts } : book, result: { ok: true } }
  }
  if (!isText(action.account, 64) || !isText(action.trade, 64) || !isText(action.symbol, MAX_REF))
    return { book, result: { ok: false, message: /*i18n*/ { id: 'alerts.lot.badLot', message: '批次不认识' } } }
  const mismatch = action.drafts.some(
    (draft) =>
      draft.symbol !== action.symbol || draft.lot?.account !== action.account || draft.lot.trade !== action.trade,
  )
  if (mismatch)
    return {
      book,
      result: { ok: false, message: /*i18n*/ { id: 'alerts.lot.mismatch', message: '提醒跟批次对不上' } },
    }
  let next: AlertBook = {
    ...book,
    alerts: book.alerts.filter((alert) => !sameLot(alert, action.account, action.trade)),
  }
  const ids: string[] = []
  for (const draft of action.drafts) {
    const outcome = apply(next, { type: 'create', ...draft }, now, newId)
    if (!outcome.result.ok) return { book, result: outcome.result }
    next = outcome.book
    if (outcome.result.id) ids.push(outcome.result.id)
  }
  const removed = book.alerts.length !== next.alerts.length - ids.length
  return { book: ids.length > 0 || removed ? next : book, result: { ok: true } }
}

// ---- 判定 ----

/** 日期类提醒里到了时刻、还没报过的（生效以后没触发过）。由本机服务每秒调一次。 */
export const dueReminders = (alerts: readonly PriceAlert[], now: number): PriceAlert[] =>
  alerts.filter(
    (alert) =>
      alert.status === 'active' &&
      alert.condition === 'date' &&
      now >= alert.price &&
      (alert.triggeredAt === null || alert.triggeredAt < alert.armedAt),
  )

/**
 * 跟台账对不上的持仓提醒（还没标过的）。只认台账里确实有的那笔买入：批次没了是卖完了；批次还在但成本或买入日改过（提醒价、到期日
 * 是按旧的算的），或账户改成均价记账、品种还持有（认不出是哪个批次）是 changed。台账里没有这笔买入的一概不停：告警簿是本机服务
 * 里几个浏览器共用的，台账每个浏览器一份，这里缺不代表卖了。
 * held：buys 是台账里有的成交，lots 是还持有的批次（买入成交的 id、成本、买入交易日），averaged 是均价记账账户还持有的品种。
 */
export function lotsToEnd(
  alerts: readonly PriceAlert[],
  held: {
    buys: readonly { account: string; trade: string }[]
    lots: readonly { account: string; trade: string; cost?: number; day?: string }[]
    averaged?: readonly { account: string; symbol: string }[]
  },
): { account: string; trade: string; reason: LotEnd }[] {
  const out: { account: string; trade: string; reason: LotEnd }[] = []
  const known = new Set(held.buys.map((buy) => `${buy.account}\n${buy.trade}`))
  for (const alert of alerts) {
    const lot = alert.lot
    if (!lot || lot.ended || out.some((item) => item.account === lot.account && item.trade === lot.trade)) continue
    const end = (reason: LotEnd) => out.push({ account: lot.account, trade: lot.trade, reason })
    const found = held.lots.find((item) => item.account === lot.account && item.trade === lot.trade)
    if (found) {
      if ((found.cost !== undefined && found.cost !== lot.cost) || (found.day !== undefined && found.day !== lot.day))
        end('changed')
    } else if (!known.has(`${lot.account}\n${lot.trade}`)) continue
    else if (held.averaged?.some((item) => item.account === lot.account && item.symbol === alert.symbol)) end('changed')
    else end('soldOut')
  }
  return out
}

/** 在卖不出的时候触发的止损记下那个交易日，之后 rearmStops 重新盯。 */
export function blockStops(alerts: readonly PriceAlert[], ids: ReadonlySet<string>, day: string): PriceAlert[] {
  return alerts.map((alert) =>
    ids.has(alert.id) && alert.lot ? { ...alert, lot: { ...alert.lot, retry: day } } : alert,
  )
}

/** ready 说可以了的（到了下一个交易日、开市了）重新生效，从 now 起看。 */
export function rearmStops(book: AlertBook, now: number, ready: (alert: PriceAlert) => boolean): AlertBook {
  let changed = false
  const alerts = book.alerts.map((alert) => {
    if (alert.status !== 'triggered' || !alert.lot?.retry || alert.lot.ended || !ready(alert)) return alert
    changed = true
    const { retry: _, ...lot } = alert.lot
    return { ...alert, status: 'active' as const, armedAt: Math.max(now, alert.armedAt + 1), lot }
  })
  return changed ? { ...book, alerts } : book
}

/** 除权除息：这几条停下、写明原因（到期提醒不受影响，不在 ids 里）。 */
export function endExRight(book: AlertBook, ids: ReadonlySet<string>): AlertBook {
  const alerts = book.alerts.map((alert) =>
    ids.has(alert.id) && alert.lot
      ? { ...alert, status: 'stopped' as const, lot: { ...alert.lot, ended: 'exRight' as const } }
      : alert,
  )
  return { ...book, alerts }
}
