// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { parseSymbolRef } from '@katanaview/market/catalog'
import {
  beijingDay,
  dec,
  formatMoneyAmount,
  formatPrice,
  formatQty,
  type Cashflow,
  type CorpAction,
  type Trade,
} from '@katanaview/ledger'

// 公司行为行（#2984，TSP P11）：台账里挂在成交（送转）与资金流水（红利应收、到账、红利税、没核对上）上的 corp，按一次方案（品种@除权日）合成一行，
// 仓位表、交易日志的成交页、净值页共用这一份。只读台账，不改；文字随界面语言（lingui），方案原文、来源、原因是存档原文，不翻。
//
// 「不享有」的批次：记录里写的（管道跑的时候除权日之后已经买了的）加上现在看得到的除权日到到账日之间买的，按成交号去重。

/** 没有的数写「—」（同 ledger-view 的 DASH；这里不引它，ledger-view 引这个文件）。 */
const DASH = '—'

/** 一次方案（plan）、一次红利税补扣（tax）、一次没核对上（unchecked）。 */
export type CorpEntry = {
  id: string
  kind: 'plan' | 'tax' | 'unchecked'
  accountId: string
  instrument: string
  /** 排序与「什么时候」：方案是除权日零点，红利税、没核对上是记的时刻。 */
  time: number
  /** 方案的应收记录（plan）、红利税（tax）、没核对上（unchecked）那一条的 corp。 */
  corp: CorpAction
  /** 送转成交：方向与股数（份额变少的 ETF 折算是 sell）；只派现没有。 */
  split: { side: 'buy' | 'sell'; qty: string } | null
  /** 红利到账：到账的时刻与金额；还没到账（应收）是 null。 */
  paid: { time: number; amount: string } | null
  excluded: { id: string; qty: string; time: number }[]
}

const isPlan = (corp: CorpAction) => corp.kind === 'dividendAccrual'

/** 一个账户（或几个）的公司行为行，新的在前。instrument 给了只要这个品种的。 */
export function corpEntries(
  trades: readonly Trade[],
  cashflows: readonly Cashflow[],
  filter: { accountId?: string; instruments?: ReadonlySet<string> } = {},
): CorpEntry[] {
  const keep = (item: { accountId: string; instrument: string | null }) =>
    (filter.accountId === undefined || item.accountId === filter.accountId) &&
    (filter.instruments === undefined || (item.instrument !== null && filter.instruments.has(item.instrument)))
  const splits = new Map<string, Trade>()
  for (const trade of trades)
    if (trade.corp?.kind === 'split' && keep(trade)) splits.set(`${trade.accountId}|${trade.corp.key}`, trade)
  const paid = new Map<string, Cashflow>()
  for (const flow of cashflows)
    if (flow.corp?.kind === 'dividendPayment' && keep(flow)) paid.set(`${flow.accountId}|${flow.corp.key}`, flow)
  const out: CorpEntry[] = []
  for (const flow of cashflows) {
    const corp = flow.corp
    if (!corp || !keep(flow) || corp.kind === 'dividendPayment') continue
    if (!isPlan(corp)) {
      out.push({
        id: flow.id,
        kind: corp.kind === 'dividendTax' ? 'tax' : 'unchecked',
        accountId: flow.accountId,
        instrument: corp.instrument,
        time: flow.time,
        corp,
        split: null,
        paid: null,
        excluded: [],
      })
      continue
    }
    const key = `${flow.accountId}|${corp.key}`
    const split = splits.get(key)
    const payment = paid.get(key)
    // 除权日到到账日之间买的（含除权日）：现在看得到的不享有的批次
    const until = corp.payDate ?? corp.exDate
    const later = trades.filter(
      (trade) =>
        !trade.corp &&
        trade.side === 'buy' &&
        trade.accountId === flow.accountId &&
        trade.instrument === corp.instrument &&
        corp.exDate !== null &&
        until !== null &&
        beijingDay(trade.time) >= corp.exDate &&
        beijingDay(trade.time) <= until,
    )
    const excluded = [...corp.excluded]
    for (const trade of later)
      if (!excluded.some((item) => item.id === trade.id))
        excluded.push({ id: trade.id, qty: trade.qty, time: trade.time })
    out.push({
      id: flow.id,
      kind: 'plan',
      accountId: flow.accountId,
      instrument: corp.instrument,
      time: flow.time,
      corp,
      split: split ? { side: split.side, qty: split.qty } : null,
      paid: payment ? { time: payment.time, amount: payment.amount } : null,
      excluded: excluded.sort((a, b) => a.time - b.time),
    })
  }
  return out.sort((a, b) => b.time - a.time || (a.id < b.id ? 1 : -1))
}

/**
 * 公司行为的时刻按交易所的时区写（A 股是 Asia/Shanghai，交易规则表 rules.timeZone，同每日净值的 15:05 定版、交易日历）：除权日零点、
 * 15:05 的红利税补扣、登记日都是交易所的日子，按显示时区（比如 UTC）写会落到前一天。交易所没有规则的品种（加密）退到显示时区。
 */
export const exchangeZoneOf = (instrument: string): string | null =>
  parseSymbolRef(instrument).venue?.rules?.timeZone ?? null

/** 数字写法：去掉多余的零（「2.50」写「2.5」）。 */
const plain = (value: string) => dec(value).toFixed()

/** 方案的写法：「10 送 3 派 2.5 元（税前）」「10 派 3.2 元（税前）」「10 送 4」；ETF 按复权因子折算写「按复权因子折算 1 : 2.0333」。 */
export function planTitle(corp: CorpAction): string {
  if (corp.ratio !== null) return t`按复权因子折算 1 : ${plain(corp.ratio)}`
  const bonus = dec(corp.bonusPer10)
  const cash = dec(corp.cashPer10)
  if (bonus.gt(0) && cash.gt(0)) return t`10 送 ${plain(corp.bonusPer10)} 派 ${plain(corp.cashPer10)} 元（税前）`
  if (bonus.gt(0)) return t`10 送 ${plain(corp.bonusPer10)}`
  if (cash.gt(0)) return t`10 派 ${plain(corp.cashPer10)} 元（税前）`
  return t`无送转无派现`
}

/** 一行的标题：方案、红利税补扣、没核对上。 */
export function entryTitle(entry: CorpEntry, currency: string): string {
  if (entry.kind === 'tax') return t`红利税补扣 ${formatMoneyAmount(entry.corp.cash, currency)} 元`
  if (entry.kind === 'unchecked') return t`除权除息没核对上`
  return planTitle(entry.corp)
}

/** 状态：已到账 / 应收（到账日）/ 只送转 / 这次不享有（登记日没有持仓）。 */
export function entryStatus(entry: CorpEntry): { text: string; tone: 'neutral' | 'warn' | 'muted' } {
  if (entry.kind === 'tax') return { text: t`卖出时按持有期补扣`, tone: 'muted' }
  if (entry.kind === 'unchecked') return { text: t`方案没取到`, tone: 'warn' }
  if (entry.corp.qtyBefore !== null && dec(entry.corp.qtyBefore).isZero()) return { text: t`不享有`, tone: 'warn' }
  if (!dec(entry.corp.cash).gt(0)) return { text: t`送转已到账`, tone: 'neutral' }
  if (entry.paid) return { text: t`红利已到账`, tone: 'neutral' }
  return { text: t`红利应收 · ${entry.corp.payDate ?? DASH} 到账`, tone: 'muted' }
}

/** 单位成本：享有的那几批的总成本 ÷ 股数；股数是 0 写「—」。成本价写 3 位小数（券商对账单的成本价写法）。 */
export function unitCost(cost: string | null, qty: string | null): string {
  if (cost === null || qty === null || dec(qty).isZero()) return DASH
  return formatPrice(dec(cost).div(qty).toFixed(), 3)
}

/** 一行的事实：三个日子、前后股数、前后成本价、红利、参考价。只给方案行（plan）。 */
export function planFacts(entry: CorpEntry, currency: string, qtyPlaces: number | null, pricePlaces: number | null) {
  const corp = entry.corp
  return {
    recordDate: corp.recordDate ?? DASH,
    exDate: corp.exDate ?? DASH,
    payDate: dec(corp.cash).gt(0) ? (corp.payDate ?? DASH) : DASH,
    qty:
      corp.qtyBefore === null || corp.qtyAfter === null
        ? DASH
        : `${formatQty(corp.qtyBefore, qtyPlaces)} → ${formatQty(corp.qtyAfter, qtyPlaces)}`,
    cost: `${unitCost(corp.cost, corp.qtyBefore)} → ${unitCost(corp.cost, corp.qtyAfter)}`,
    cash: dec(corp.cash).gt(0) ? formatMoneyAmount(corp.cash, currency) : DASH,
    ref:
      corp.prevClose !== null && corp.refPrice !== null
        ? `${formatPrice(corp.prevClose, pricePlaces)} → ${formatPrice(corp.refPrice, pricePlaces)}`
        : DASH,
  }
}

/** 来源一行：数据源 · 数据集 · 上游报表。 */
export function sourceText(corp: CorpAction): string {
  const source = corp.source
  if (!source) return DASH
  return [source.provider, source.dataset, source.report].filter((part) => part !== null && part !== '').join(' · ')
}

/** 红利税那一段的税率写法：持有 ≤ 1 个月 20% / 1 个月至 1 年 10% / 超过 1 年 0。 */
export function taxRateText(rate: string): string {
  const value = dec(rate)
  if (value.eq('0.2')) return t`持有不超过 1 个月 · 20%`
  if (value.eq('0.1')) return t`持有 1 个月至 1 年 · 10%`
  return t`持有超过 1 年 · 免`
}

/** 成交表里送转那一笔的写法（方向列、备注列）：「送转 300 股 · 10 送 3 派 5 元（税前）」。 */
export function splitTradeNote(corp: CorpAction, qty: string, side: 'buy' | 'sell'): string {
  return side === 'buy'
    ? t`送转到账 ${plain(qty)} 股 · ${planTitle(corp)}`
    : t`份额折算减少 ${plain(qty)} 份 · ${planTitle(corp)}`
}
