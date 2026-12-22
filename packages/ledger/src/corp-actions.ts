// SPDX-License-Identifier: AGPL-3.0-only
import { canon, D, dec, ZERO, type Dec } from './num.ts'
import type { Cashflow, CorpAction, CorpSource, CorpTaxLine, Trade } from './types.ts'

// A 股模拟盘的除权与分红（#2984，对齐 TSP P11）。纯函数：给定一个账户一个品种的成交、已记的公司行为与除权除息方案，
// 算出这次要追加的公司行为记录（送转到账、红利应收、红利到账、红利税补扣、没核对上），以及调整后的批次。只追加，不改历史成交。
//
// 口径参照 tick-stock-panel（MIT，shy3130/tick-stock-panel@2fcd39711319c5fe7eeefee65410eebd1597eb37，2026-12-22 读），只参考口径、没有抄代码：
// - backend/app/strategy/paper.py 文件头「修复一律以追加记录表达（除权 corp_action / 冲正），不改历史行」；
//   settle_day（约 1157–1260 行）的盘后管道「ETF 权益登记 → 撮合顺延单 → 股票除权与红利到账 → 定版净值」，幂等：同一 symbol 同日只应用一次；
//   _fifo（1603–1615 行）「盘后才同步到的现金分红也归除息日开盘前的持有人，不分给当日新买的批次；除权改变剩余批次股数，已付总成本不变」；
//   account_closes / nav_histories（1345、1498 行）「已除权的股数不乘除权前原价」。
// - backend/app/strategy/paper_etf.py 的 apportion：按持有人实际到账数分摊批次，累计分配（每批 = 累计股数 × 后 ÷ 前 取整 − 已分），
//   红利按分累计分配，保留总成本与买入日期；opening_actions：红利按账户 = 登记份额 × 每份红利，舍入到分（ROUND_HALF_UP）。
// - packages/tivelo-contracts/src/tivelo_contracts/execution.py（约 530–570 行）的 LedgerEntry：split 只改数量、dividend_accrual 只记应收、
//   dividend_payment 把应收转成现金——这里的 split / dividendAccrual / dividendPayment 三种照它。
// - packages/tivelo-data/src/tivelo_data/adapters/cn_ex_rights.py 的 event_ratios：参考价 =（前收 − 每股派现）÷（1 + 每股送转），
//   按分四舍五入（floor(ref × 100 + 1/2)）。我们按品种的最小价位取整（股票 0.01、ETF 0.001），同一个式子。
//
// 跟 TSP 不同的地方（有意的）：
// - 股票不按复权因子乘（TSP 股票走 factor），按方案的每 10 股送转、每 10 股派现分开记：送转改股数、派现记应收与到账，红利能单独看到、单独扣税。
// - 享有的股数 = 除权日零点（北京时间）之前的批次；除权日（含）之后买的批次不享有，写进 excluded，界面明说。
// - 零碎股：中国结算对送转的零碎股按尾数大小排序、依次送一股（全体股东之间排），单个账户看不到排序结果，这里一律舍去（floor），记录里写着前后股数可核对。
//   TSP 的 ETF 零碎份额缺处置规则时直接报错，股票不取整。
// - 红利税（财税〔2015〕101 号《关于上市公司股息红利差别化个人所得税政策有关问题的通知》，2015-09-08 起：持股 ≤ 1 个月全额计入应纳税所得额、
//   1 个月至 1 年暂减按 50% 计入、超过 1 年暂免，税率 20%，即实际 20% / 10% / 0；持股期限按财税〔2012〕85 号第四条
//   「从公开发行和转让市场取得上市公司股票之日至转让交割该股票之日前一日的持有时间」算）：到账时不扣，卖出时按批次持有期补扣，
//   记一条 dividendTax。「1 个月」「1 年」按自然月对日推算、月末对齐，待核对征管细则。送股按面值计税的部分没算：数据源的「每 10 股送转」
//   把送股与转增合在一起，分不出来（待核对）。TSP 没有红利税。
// - 现金红利发放日：东方财富 RPT_SHAREBONUS_DET 里没有取发放日，按 A 股权益分派实施公告的惯例（无限售流通股的现金红利发放日与除权除息日同日）
//   记成除权日（待核对每只票的公告）；ETF 的发放日不同时由调用方给 payDate。

const BEIJING = 8 * 3_600_000
const DAY = 86_400_000
const CENT = new D('0.01')
const HUNDRED = new D(100)
const TEN = new D(10)

/** 北京时间那天的零点（UTC 毫秒）。 */
export const beijingDayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`) - BEIJING
/** 这一刻在北京时间是哪一天。 */
export const beijingDay = (time: number): string => new Date(time + BEIJING).toISOString().slice(0, 10)

/** 按 step 的整数倍四舍五入（五入，正数）。 */
export const roundHalfUp = (value: Dec, step: Dec): Dec => value.div(step).integerValue(D.ROUND_HALF_UP).times(step)

/**
 * 除权（息）参考价 =（前收 − 每股派现）÷（1 + 每股送转），按最小价位四舍五入。上交所交易规则 3.3.15 条「除权（息）参考价格」的式子
 * （出处与条号见市场包 adjust.ts 的 exRightsRatio，待核对）；TSP cn_ex_rights.py 同一式子。
 */
export function referencePrice(prevClose: string, cashPerShare: Dec, bonusPerShare: Dec, tickSize: string): string {
  const tick = dec(tickSize).gt(0) ? dec(tickSize) : CENT
  return canon(roundHalfUp(dec(prevClose).minus(cashPerShare).div(bonusPerShare.plus(1)), tick))
}

const shiftDay = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** 加 n 个自然月，日子超出那个月的最后一天就取最后一天（1-31 加一个月是 2-28 / 2-29）。 */
export function addMonths(day: string, months: number): string {
  const year = Number(day.slice(0, 4))
  const month = Number(day.slice(5, 7))
  const date = Number(day.slice(8, 10))
  const total = year * 12 + (month - 1) + months
  const y = Math.floor(total / 12)
  const m = total % 12
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-${String(Math.min(date, last)).padStart(2, '0')}`
}

/**
 * 红利税的实际税率（财税〔2015〕101 号，见文件头）：持股期限 = 买入日到卖出日前一日。≤ 1 个月 20%，1 个月至 1 年 10%，超过 1 年 0。
 */
export function dividendTaxRate(buyDay: string, sellDay: string): Dec {
  const last = shiftDay(sellDay, -1)
  if (last <= addMonths(buyDay, 1)) return new D('0.2')
  if (last <= addMonths(buyDay, 12)) return new D('0.1')
  return ZERO
}

/** 一个批次：买入的成交号、时刻、股数、总成本（成交价 × 股数，不含费用，跟仓位表的均价同一口径）、带着的红利（税前，还没卖掉的部分）。 */
export type CorpLot = { id: string; time: number; qty: Dec; cost: Dec; income: Dec }

/**
 * 按累计分摊调整批次（TSP paper_etf.apportion 的口径）：第 i 批之后累计 units 股，送转后累计应得 ⌊units × after ÷ before⌋ 股，
 * 这一批拿「累计应得 − 已分」；红利按分累计，⌊units × 分 ÷ before⌋ − 已分。总成本不变：一批分到 0 股（只在折算比例小于 1 时会有）时，
 * 它的成本与红利并进下一批（最后几批都是 0 就并进前面最后一个有股数的批次）。before 是登记的股数（应该等于各批之和）。
 */
export function apportion<T extends { qty: Dec; cost: Dec; income: Dec }>(
  lots: readonly T[],
  before: Dec,
  after: Dec,
  cash: Dec,
): T[] {
  if (!before.gt(0)) return [...lots]
  const cents = cash.times(HUNDRED).integerValue(D.ROUND_DOWN)
  let units = ZERO
  let allocated = ZERO
  let credited = ZERO
  let carryCost = ZERO
  let carryIncome = ZERO
  const out: T[] = []
  for (const lot of lots) {
    units = units.plus(lot.qty)
    const target = units.times(after).idiv(before)
    const accrued = units.times(cents).idiv(before)
    const cost = carryCost.plus(lot.cost)
    const income = carryIncome.plus(lot.income).plus(accrued.minus(credited).div(HUNDRED))
    credited = accrued
    if (target.eq(allocated)) {
      carryCost = cost
      carryIncome = income
      continue
    }
    lot.qty = target.minus(allocated)
    lot.cost = cost
    lot.income = income
    out.push(lot)
    allocated = target
    carryCost = ZERO
    carryIncome = ZERO
  }
  const last = out.at(-1)
  if (last && (!carryCost.isZero() || !carryIncome.isZero())) {
    last.cost = last.cost.plus(carryCost)
    last.income = last.income.plus(carryIncome)
  }
  return out
}

/** 规划要的成交（台账 Trade 的几项）：送转的那笔带 corp。 */
export type CorpTradeIn = Pick<Trade, 'id' | 'side' | 'qty' | 'price' | 'time' | 'seq'> & { corp?: CorpAction | null }
/** 规划要的公司行为资金流水（台账 Cashflow 的几项，只要带 corp 的）。 */
export type CorpFlowIn = Pick<Cashflow, 'id' | 'time' | 'amount'> & { corp: CorpAction }

/** 一次卖出吃掉的各段（红利税按段算）。 */
export type CorpSellUse = {
  sellId: string
  time: number
  lines: { openTime: number; qty: Dec; income: Dec }[]
}

type Entry =
  | { order: 0; time: number; seq: number; id: string; flow: CorpFlowIn }
  | { order: 1 | 2; time: number; seq: number; id: string; trade: CorpTradeIn }

/** 同一时刻：先记红利应收（按送转前的股数分），再送转，最后普通成交。 */
function entries(trades: readonly CorpTradeIn[], flows: readonly CorpFlowIn[]): Entry[] {
  const list: Entry[] = [
    ...flows
      .filter((flow) => flow.corp.kind === 'dividendAccrual')
      .map((flow): Entry => ({ order: 0, time: flow.time, seq: 0, id: flow.id, flow })),
    ...trades.map((trade): Entry => ({
      order: trade.corp ? 1 : 2,
      time: trade.time,
      seq: trade.seq,
      id: trade.id,
      trade,
    })),
  ]
  return list.sort(
    (a, b) => a.time - b.time || a.order - b.order || a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
}

/**
 * 按时刻重放成交与公司行为，得到 until 之前（不含）的多头批次与每次卖出吃掉的各段。A 股模拟盘只做多：卖超（没有批次可卖）的部分不记。
 * 送转那笔按记录里的前后股数摊进批次（apportion），红利应收按登记股数摊进批次的 income。
 */
export function replayLots(
  trades: readonly CorpTradeIn[],
  flows: readonly CorpFlowIn[],
  until = Infinity,
): { lots: CorpLot[]; sells: CorpSellUse[] } {
  let lots: CorpLot[] = []
  const sells: CorpSellUse[] = []
  for (const entry of entries(trades, flows)) {
    if (entry.time >= until) break
    if (entry.order === 0) {
      const corp = entry.flow.corp
      if (corp.qtyBefore === null) continue
      const before = dec(corp.qtyBefore)
      lots = apportion(lots, before, before, dec(corp.cash))
      continue
    }
    const trade = entry.trade
    if (trade.corp) {
      if (trade.corp.kind === 'split' && trade.corp.qtyBefore !== null && trade.corp.qtyAfter !== null)
        lots = apportion(lots, dec(trade.corp.qtyBefore), dec(trade.corp.qtyAfter), ZERO)
      continue
    }
    const qty = dec(trade.qty)
    if (trade.side === 'buy') {
      lots.push({ id: trade.id, time: trade.time, qty, cost: qty.times(dec(trade.price)), income: ZERO })
      continue
    }
    let left = qty
    const use: CorpSellUse = { sellId: trade.id, time: trade.time, lines: [] }
    while (left.gt(0) && lots.length > 0) {
      const lot = lots[0]!
      const take = D.minimum(lot.qty, left)
      const income = take.eq(lot.qty) ? lot.income : lot.income.times(take).div(lot.qty)
      const cost = take.eq(lot.qty) ? lot.cost : lot.cost.times(take).div(lot.qty)
      use.lines.push({ openTime: lot.time, qty: take, income })
      lot.qty = lot.qty.minus(take)
      lot.cost = lot.cost.minus(cost)
      lot.income = lot.income.minus(income)
      left = left.minus(take)
      if (lot.qty.isZero()) lots.shift()
    }
    sells.push(use)
  }
  return { lots, sells }
}

/** 一次除权除息的方案（数据集给的）。数都是十进制字符串。 */
export type CorpEvent = {
  instrument: string
  /** stock：股票（cn.events 的分红送转）；fund：ETF（cn.adjustFactors 的比例折算）。 */
  asset: 'stock' | 'fund'
  recordDate: string
  exDate: string
  /** 现金红利到账日（股票按惯例同除权日，见文件头）。 */
  payDate: string
  /** 每 10 股送转（股）、每 10 股派现（元，税前）；没有是 "0"。 */
  bonusPer10: string
  cashPer10: string
  /** ETF 的折算比例（每 1 份变几份）；给了就不看 bonusPer10。 */
  ratio?: string
  plan: string | null
  source: CorpSource
}

export type CorpPlanInput = {
  instrument: string
  /** 最小价位（参考价取整）。 */
  tickSize: string
  /** 这个账户在这个品种上的全部成交（含已有的送转成交），不用排序。 */
  trades: readonly CorpTradeIn[]
  /** 这个账户在这个品种上已有的公司行为资金流水。 */
  flows: readonly CorpFlowIn[]
  events: readonly CorpEvent[]
  /** 除权日 → 登记日收盘价（参考价用）；取不到的不给。 */
  prevCloses?: Readonly<Record<string, string>>
  /** 现在：除权日零点到了才记送转与应收，到账日零点到了才记到账；红利税记在这一刻（盘后补扣）。 */
  now: number
  /** 只给这一刻（含）之前的卖出补扣红利税；不给是 now。盘中跑的时候由调用方给当天零点之前，当天的卖出等盘后（15:05）那一次再扣。 */
  taxBefore?: number
  /** 红利税记在哪一刻；不给是 now。服务给当天定版时刻之后 1 毫秒（15:05:00），记在那天定版之后、算进下一天的净值。 */
  taxAt?: number
  /** 这次没取到方案（原因原话、哪个数据源）：有持仓就记一条「没核对上」，同一天只记一次。 */
  unavailable?: { reason: string; source: CorpSource } | null
}

export type CorpPlanTrade = { time: number; side: 'buy' | 'sell'; qty: string; price: string; corp: CorpAction }
export type CorpPlanFlow = { time: number; amount: string; corp: CorpAction }
export type CorpPlan = { trades: CorpPlanTrade[]; flows: CorpPlanFlow[] }

/** 一次方案的写法：「10 送 3 派 2.5 元」这种，由界面按语言写；这里只给几个数。 */
const blank = (instrument: string, kind: CorpAction['kind'], key: string): CorpAction => ({
  kind,
  key,
  instrument,
  recordDate: null,
  exDate: null,
  payDate: null,
  bonusPer10: '0',
  cashPer10: '0',
  ratio: null,
  qtyBefore: null,
  qtyAfter: null,
  cost: null,
  cash: '0',
  prevClose: null,
  refPrice: null,
  excluded: [],
  plan: null,
  source: null,
})

export const corpEventKey = (instrument: string, exDate: string): string => `${instrument}@${exDate}`
const taxKey = (instrument: string, sellId: string) => `${instrument}#${sellId}`
const uncheckedKey = (instrument: string, day: string) => `${instrument}!${day}`

/**
 * 规划这次要追加的公司行为记录。幂等：（kind, key）已经有的不再记，所以同一天重跑、隔天补跑结果一样。
 * 顺序：按除权日逐个方案记应收与送转（后一个方案看得到前一个的送转）→ 到账日到了的记到账 → 卖出吃到带红利批次的记红利税 → 没取到方案的记一条没核对上。
 */
export function planCorpActions(input: CorpPlanInput): CorpPlan {
  const { instrument } = input
  const have = new Set<string>([
    ...input.trades.flatMap((trade) => (trade.corp ? [`${trade.corp.kind}|${trade.corp.key}`] : [])),
    ...input.flows.map((flow) => `${flow.corp.kind}|${flow.corp.key}`),
  ])
  const trades: CorpTradeIn[] = [...input.trades]
  const flows: CorpFlowIn[] = [...input.flows]
  const plan: CorpPlan = { trades: [], flows: [] }
  let made = 0
  const addTrade = (item: CorpPlanTrade) => {
    plan.trades.push(item)
    made += 1
    trades.push({
      id: `plan:${made}`,
      side: item.side,
      qty: item.qty,
      price: item.price,
      time: item.time,
      seq: 0,
      corp: item.corp,
    })
    have.add(`${item.corp.kind}|${item.corp.key}`)
  }
  const addFlow = (item: CorpPlanFlow) => {
    plan.flows.push(item)
    made += 1
    flows.push({ id: `plan:${made}`, time: item.time, amount: item.amount, corp: item.corp })
    have.add(`${item.corp.kind}|${item.corp.key}`)
  }

  const events = input.events
    .filter((event) => event.instrument === instrument)
    .sort((a, b) => (a.exDate < b.exDate ? -1 : a.exDate > b.exDate ? 1 : 0))
  for (const event of events) {
    const exAt = beijingDayStart(event.exDate)
    const key = corpEventKey(instrument, event.exDate)
    if (exAt > input.now || have.has(`dividendAccrual|${key}`)) continue
    const { lots } = replayLots(trades, flows, exAt)
    const before = lots.reduce((sum, lot) => sum.plus(lot.qty), ZERO)
    // 除权日（含）之后、到现在为止买的：不享有
    const excluded = trades
      .filter((trade) => !trade.corp && trade.side === 'buy' && trade.time >= exAt && trade.time <= input.now)
      .sort((a, b) => a.time - b.time || a.seq - b.seq)
      .map((trade) => ({ id: trade.id, qty: trade.qty, time: trade.time }))
    if (before.isZero() && excluded.length === 0) continue
    const bonus = dec(event.bonusPer10).div(TEN)
    const ratio = event.ratio !== undefined ? dec(event.ratio) : bonus.plus(1)
    const cashPerShare = dec(event.cashPer10).div(TEN)
    const after = before.times(ratio).integerValue(D.ROUND_DOWN)
    const cash = roundHalfUp(before.times(cashPerShare), CENT)
    const cost = lots.reduce((sum, lot) => sum.plus(lot.cost), ZERO)
    const prevClose = input.prevCloses?.[event.exDate] ?? null
    const corp: CorpAction = {
      ...blank(instrument, 'dividendAccrual', key),
      recordDate: event.recordDate,
      exDate: event.exDate,
      payDate: event.payDate,
      bonusPer10: canon(dec(event.bonusPer10)),
      cashPer10: canon(dec(event.cashPer10)),
      ratio: event.ratio !== undefined ? canon(ratio) : null,
      qtyBefore: canon(before),
      qtyAfter: canon(after),
      cost: canon(cost),
      cash: canon(cash),
      prevClose,
      refPrice: prevClose === null ? null : referencePrice(prevClose, cashPerShare, ratio.minus(1), input.tickSize),
      excluded,
      plan: event.plan,
      source: event.source,
    }
    // 应收是这次方案的标记：没有红利（只送转）、股数为 0（只有不享有的批次）也记，金额是 0，界面靠它讲「谁享有、谁不享有」
    addFlow({ time: exAt, amount: '0', corp })
    if (!after.eq(before))
      addTrade({
        time: exAt,
        side: after.gt(before) ? 'buy' : 'sell',
        qty: canon(after.minus(before).abs()),
        price: '0',
        corp: { ...corp, kind: 'split' },
      })
  }

  // 到账：到账日零点到了、红利大于 0、还没记到账的
  for (const flow of flows) {
    const corp = flow.corp
    if (corp.kind !== 'dividendAccrual' || !dec(corp.cash).gt(0) || corp.payDate === null) continue
    const payAt = beijingDayStart(corp.payDate)
    if (payAt > input.now || have.has(`dividendPayment|${corp.key}`)) continue
    addFlow({ time: payAt, amount: corp.cash, corp: { ...corp, kind: 'dividendPayment' } })
  }

  // 红利税：卖出吃到带红利的批次，按每段的持有期补扣；整笔舍入到分，0 不记
  const { sells } = replayLots(trades, flows, input.now + 1)
  const taxBefore = input.taxBefore ?? input.now
  for (const sell of sells) {
    const key = taxKey(instrument, sell.sellId)
    if (sell.time > taxBefore || have.has(`dividendTax|${key}`)) continue
    const sellDay = beijingDay(sell.time)
    const lines: CorpTaxLine[] = []
    let total = ZERO
    for (const line of sell.lines) {
      if (!line.income.gt(0)) continue
      const rate = dividendTaxRate(beijingDay(line.openTime), sellDay)
      const tax = line.income.times(rate)
      total = total.plus(tax)
      lines.push({
        openTime: line.openTime,
        qty: canon(line.qty),
        income: canon(line.income),
        rate: canon(rate),
        tax: canon(tax),
      })
    }
    const rounded = roundHalfUp(total, CENT)
    if (!rounded.gt(0)) continue
    addFlow({
      time: input.taxAt ?? input.now,
      amount: canon(rounded.negated()),
      corp: { ...blank(instrument, 'dividendTax', key), cash: canon(rounded), tax: { sellId: sell.sellId, lines } },
    })
  }

  // 没取到方案：现在还有持仓才记（空仓不用核对），同一天一条
  if (input.unavailable) {
    const day = beijingDay(input.now)
    const key = uncheckedKey(instrument, day)
    const held = replayLots(trades, flows, input.now + 1).lots.some((lot) => lot.qty.gt(0))
    if (held && !have.has(`unchecked|${key}`))
      addFlow({
        time: input.now,
        amount: '0',
        corp: {
          ...blank(instrument, 'unchecked', key),
          source: input.unavailable.source,
          reason: input.unavailable.reason,
        },
      })
  }
  return plan
}

/** 配对（pairing.ts）要的公司行为：送转按前后股数摊批次，红利应收按登记股数摊进批次的 income。 */
export type CorpAdjust =
  | { kind: 'split'; before: string; after: string }
  | { kind: 'income'; before: string; cash: string }

/** 一笔成交是不是公司行为（送转）；是就给配对要的调整，不是 null。 */
export function corpAdjustOfTrade(trade: { corp?: CorpAction | null }): CorpAdjust | null {
  const corp = trade.corp
  return corp && corp.kind === 'split' && corp.qtyBefore !== null && corp.qtyAfter !== null
    ? { kind: 'split', before: corp.qtyBefore, after: corp.qtyAfter }
    : null
}

/** 一条资金流水是不是红利应收；是就给配对要的调整（回合的红利用），不是 null。 */
export function corpAdjustOfFlow(flow: { corp?: CorpAction | null }): CorpAdjust | null {
  const corp = flow.corp
  return corp && corp.kind === 'dividendAccrual' && corp.qtyBefore !== null && dec(corp.cash).gt(0)
    ? { kind: 'income', before: corp.qtyBefore, cash: corp.cash }
    : null
}
