// SPDX-License-Identifier: AGPL-3.0-only
import { dividendTaxRate } from './corp-actions.ts'
import { dec, ZERO, type Dec } from './num.ts'
import { pairFills, pnlCurrency, type FillIn, type Leg, type Lot, type Match, type SpecIn } from './pairing.ts'
import type { PricePoint } from './excursion.ts'
import type { Money } from './types.ts'

// FIFO 开平回合（#2710，对齐 TSP P10）：一次平仓吃掉一个开仓批次的一段，算一个回合。
// 口径照 tick-stock-panel（MIT，shy3130/tick-stock-panel@51f0929）backend/app/strategy/paper.py 的 round_trips / stats：
// 先进先出消耗批次，部分平仓按数量拆批；入场成本含这一段分到的开仓费，出场扣这一段分到的平仓费（佣金、印花税都算）；
// 持有天数是开仓日到平仓日的自然日差。只参考口径，没有抄代码。
//
// 不另写一套配对：回合就是 pairing.ts 的 FIFO 配对（pairFills 的 Match，一次平仓对一个批次一段），这里只补三样：
// 批次消耗（这一批原有多少、这一回合拿走多少、之后还剩多少）、开平两端各分到的费用、持有天数。
// 跟「一笔交易」（trips.ts，空仓到空仓）是两种切法：一笔里加仓后分两次平，是两到四个回合。
//
// 跟 TSP 不同的地方（有意的）：
// - 净盈亏等于 0 的回合算平局，不进亏损（TSP 的 stats 把 pnl ≤ 0 算亏，平局会拉低平均亏损）；同 journal-stats 的胜负口径。
// - 金额用十进制不舍入（TSP 每个回合 round 到分）；金样例对拍时按分比。
// - 平的比持仓多、缺开仓数据的那段不算回合，单列 unmatched（TSP 防御性地丢掉，不留痕）。
// - 空头、反手也成回合（TSP 只有 A 股多头）。反手的那笔成交拆两段：平掉旧批次的那段成回合，余量开一个新批次（pairing.ts 的规则）。
// - 现货买入、手续费按基础币扣的（币安现货默认），到手数量减掉手续费、手续费按成交价折成计价币算进开仓费（pairing.ts 的 prepare）。
// - 汇总多给期望（每回合平均净盈亏）与最大连续亏损回合数（按平仓时刻排，平局断开，同 journal-stats 的连亏），#2728。
// - 回合内最大浮亏（roundExcursion）：行情由调用方给，逐笔是准的，K 线的高低价分不出先后、偏宽（同 excursion.ts）。

const DAY_MS = 86_400_000
const ONE = dec('1')

export type Round = {
  /** 平仓成交 id + 开仓批次 id：一次平仓吃一个批次只有一段，所以唯一。 */
  id: string
  instrument: string
  direction: 'long' | 'short'
  openId: string
  closeId: string
  openTime: number
  closeTime: number
  /** 开仓日、平仓日（调用方按显示时区或交易所时区给的 YYYY-MM-DD）。 */
  openDay: string
  closeDay: string
  /** 开仓日到平仓日的自然日差（同日开平是 0）。 */
  holdDays: number
  holdMs: number
  qty: Dec
  openPrice: Dec
  closePrice: Dec
  /** 毛盈亏（价差 × 数量 × 合约乘数），币种 currency。 */
  gross: Dec
  /** 这一段分到的开仓费、平仓费（只算盈亏币种的，别的币种在 otherFees，不折算）。 */
  openFee: Dec
  closeFee: Dec
  otherFees: Money[]
  /**
   * 这一段带着的现金红利（税前）与卖出时按持有期补扣的红利税（#2984，P11）：开仓批次在除权日分到的红利按数量拆到这一段，
   * 税率照 corp-actions.ts 的 dividendTaxRate（开仓日到平仓日）。没有分红是 0。
   */
  income: Dec
  dividendTax: Dec
  /** 净盈亏 = 毛盈亏 − 开仓费 − 平仓费 + 红利 − 红利税。 */
  net: Dec
  /** 入场成本（盈亏币种）= 开仓价 × 数量 × 合约乘数 + 开仓费（同 TSP 的 cost_part）；币本位合约是 数量 × 面值 ÷ 开仓价 + 开仓费。 */
  cost: Dec
  /** 净盈亏 ÷ 入场成本；成本为 0 时 null。 */
  netRatio: number | null
  currency: string
  /** 批次消耗：这个批次开仓时的数量，和这一回合之后还剩多少。 */
  lotQty: Dec
  lotLeft: Dec
}

export type RoundsResult = {
  rounds: Round[]
  /** 缺开仓数据的平仓段（不算回合）。 */
  unmatched: Match[]
  /** 还没平的批次（先进先出的顺序）。 */
  openLots: Lot[]
}

const sumIn = (list: readonly Money[], currency: string): Dec =>
  list.reduce((sum, money) => (money.currency === currency ? sum.plus(dec(money.amount)) : sum), ZERO)

const dayNumber = (day: string): number => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS)

/** 两个 YYYY-MM-DD 之间的自然日差。 */
export const daysBetween = (from: string, to: string): number => dayNumber(to) - dayNumber(from)

/**
 * 一个品种（一条腿）上的 FIFO 回合。fills 不用排好序；dayOf 把毫秒时刻写成 YYYY-MM-DD（时区由调用方定）。
 * 永远按 FIFO 配，不看账户的记账方法：回合的定义就是先进先出的批次。
 */
export function fifoRounds(
  fills: readonly FillIn[],
  spec: SpecIn,
  instrument: string,
  dayOf: (time: number) => string,
  leg: Leg = 'net',
): RoundsResult {
  const paired = pairFills(fills, spec, 'fifo', leg)
  const currency = pnlCurrency(spec)
  const size = dec(spec.contractSize)
  // 每个批次开仓时的数量 = 被平掉的各段 + 还剩的
  const lotQty = new Map<string, Dec>()
  for (const match of paired.matches)
    if (match.openId !== null) lotQty.set(match.openId, (lotQty.get(match.openId) ?? ZERO).plus(dec(match.qty)))
  for (const lot of paired.position.lots) lotQty.set(lot.id, (lotQty.get(lot.id) ?? ZERO).plus(dec(lot.qty)))

  const used = new Map<string, Dec>()
  const rounds: Round[] = []
  const unmatched: Match[] = []
  for (const match of paired.matches) {
    if (match.openId === null || match.openPrice === null || match.openTime === null || match.pnl === null) {
      unmatched.push(match)
      continue
    }
    const qty = dec(match.qty)
    const openPrice = dec(match.openPrice)
    const gross = dec(match.pnl)
    const allFee = sumIn(match.fees, currency)
    const openFee = sumIn(match.openFees, currency)
    const closeFee = allFee.minus(openFee)
    // 入场成本用盈亏的币种算，跟毛盈亏、手续费同一量纲：币本位（inverse）合约的盈亏是基础币，入场价值 = 数量 × 面值 ÷ 开仓价
    // （面值 100 USD 的一张在 50,000 开仓值 0.002 BTC）；其余是计价币，开仓价 × 数量 × 乘数（#2716 评审 P2）
    const cost = (spec.kind === 'inverse' ? qty.times(size).div(openPrice) : openPrice.times(qty).times(size)).plus(
      openFee,
    )
    const openDay = dayOf(match.openTime)
    const closeDay = dayOf(match.closeTime)
    const income = match.income === undefined ? ZERO : dec(match.income)
    const dividendTax = income.isZero() ? ZERO : income.times(dividendTaxRate(openDay, closeDay))
    const net = gross.minus(allFee).plus(income).minus(dividendTax)
    const total = lotQty.get(match.openId) ?? qty
    const consumed = (used.get(match.openId) ?? ZERO).plus(qty)
    used.set(match.openId, consumed)
    rounds.push({
      id: `${match.closeId}>${match.openId}`,
      instrument,
      direction: match.direction,
      openId: match.openId,
      closeId: match.closeId,
      openTime: match.openTime,
      closeTime: match.closeTime,
      openDay,
      closeDay,
      holdDays: daysBetween(openDay, closeDay),
      holdMs: match.closeTime - match.openTime,
      qty,
      openPrice,
      closePrice: dec(match.closePrice),
      gross,
      openFee,
      closeFee,
      otherFees: match.fees.filter((money) => money.currency !== currency),
      income,
      dividendTax,
      net,
      cost,
      netRatio: cost.isZero() ? null : net.div(cost).toNumber(),
      currency,
      lotQty: total,
      lotLeft: total.minus(consumed),
    })
  }
  return { rounds, unmatched, openLots: paired.position.lots }
}

export type RoundStats = {
  rounds: number
  wins: number
  losses: number
  breakeven: number
  /** 盈利回合 ÷ 回合数；没有回合是 null。 */
  winRate: number | null
  avgWin: Dec | null
  /** 亏损回合净盈亏的平均（负数）。 */
  avgLoss: Dec | null
  /** 平均盈亏比 = 平均盈利 ÷ |平均亏损|（TSP 的 profit_loss_ratio）；没有盈利或没有亏损时 null。 */
  payoffRatio: number | null
  /** 平均持有天数（自然日）。 */
  avgHoldDays: number | null
  /** 期望 = 每回合平均净盈亏（Σ 净 ÷ 回合数）；没有回合是 null。 */
  expectancy: Dec | null
  /** 最大连续亏损回合数：按平仓时刻排，净盈亏 < 0 的连着几个；平局断开。 */
  maxLossStreak: number
  net: Dec
  gross: Dec
  fees: Dec
}

/** 回合汇总。currency 不同的回合调用方先分开（这里不折算币种）。 */
export function roundStats(rounds: readonly Round[]): RoundStats {
  let wins = 0
  let losses = 0
  let winSum = ZERO
  let lossSum = ZERO
  let net = ZERO
  let gross = ZERO
  let fees = ZERO
  let days = 0
  for (const round of rounds) {
    net = net.plus(round.net)
    gross = gross.plus(round.gross)
    fees = fees.plus(round.openFee).plus(round.closeFee)
    days += round.holdDays
    if (round.net.gt(0)) {
      wins++
      winSum = winSum.plus(round.net)
    } else if (round.net.lt(0)) {
      losses++
      lossSum = lossSum.plus(round.net)
    }
  }
  const count = rounds.length
  let streak = 0
  let maxLossStreak = 0
  const ordered = [...rounds].sort((a, b) => a.closeTime - b.closeTime || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  for (const round of ordered) {
    streak = round.net.lt(0) ? streak + 1 : 0
    if (streak > maxLossStreak) maxLossStreak = streak
  }
  const avgWin = wins ? winSum.div(wins) : null
  const avgLoss = losses ? lossSum.div(losses) : null
  return {
    rounds: count,
    wins,
    losses,
    breakeven: count - wins - losses,
    winRate: count ? wins / count : null,
    avgWin,
    avgLoss,
    payoffRatio: avgWin && avgLoss ? avgWin.div(avgLoss.abs()).toNumber() : null,
    avgHoldDays: count ? days / count : null,
    expectancy: count ? net.div(count) : null,
    maxLossStreak,
    net,
    gross,
    fees,
  }
}

export type RoundExcursion = {
  /** 回合内最大浮亏（≤ 0，盈亏币种，毛的、不含费用）；按开仓价、这一回合的数量算。 */
  mae: Dec
  /** 最大浮亏占入场成本（同 Round.cost 的分母，不含费用）的比例（≤ 0）。 */
  maeRatio: number | null
  /** 出现在哪个价、哪一刻（K 线是开盘时刻）。 */
  price: Dec
  time: number
  /** 用到了 K 线（高低价分不出先后，偏宽）。 */
  approximate: boolean
}

/**
 * 回合内最大浮亏：持仓期间 [开仓, 平仓] 里每个价位按这一回合的数量与开仓价算浮动盈亏，取最低的那个（不到 0 取 0：开仓那一刻是 0）。
 * 线性品种 价差 × 数量 × 乘数，币本位 数量 × 面值 × (1 ÷ 开仓价 − 1 ÷ 价)（同 pairing.ts 的盈亏）。行情点跟持仓期间不重叠时是 null，
 * 不拿成交价顶替（只看成交的极值会显得「没逆行过」，同 excursion.ts）。
 */
export function roundExcursion(
  round: Pick<Round, 'direction' | 'qty' | 'openPrice' | 'closePrice' | 'openTime' | 'closeTime'>,
  spec: Pick<SpecIn, 'kind' | 'contractSize'>,
  prices: readonly PricePoint[],
): RoundExcursion | null {
  const size = dec(spec.contractSize)
  const sign = round.direction === 'long' ? 1 : -1
  const pnlAt = (price: Dec): Dec =>
    spec.kind === 'inverse'
      ? round.qty
          .times(size)
          .times(ONE.div(round.openPrice).minus(ONE.div(price)))
          .times(sign)
      : price.minus(round.openPrice).times(round.qty).times(size).times(sign)
  let worst: { value: Dec; price: Dec; time: number } = { value: ZERO, price: round.openPrice, time: round.openTime }
  let covered = false
  let approximate = false
  for (const point of prices) {
    const bar = point.endTime !== undefined
    const overlaps = bar
      ? point.time <= round.closeTime && (point.endTime as number) > round.openTime
      : point.time >= round.openTime && point.time <= round.closeTime
    if (!overlaps) continue
    // 多头怕跌（看低价），空头怕涨（看高价）
    const price = dec(sign > 0 ? point.low : point.high)
    if (!price.gt(0)) continue
    covered = true
    if (bar) approximate = true
    const value = pnlAt(price)
    if (value.lt(worst.value)) worst = { value, price, time: point.time }
  }
  if (!covered) return null
  // 平仓价本身也是持仓期间的真实价位
  const atClose = pnlAt(round.closePrice)
  if (atClose.lt(worst.value)) worst = { value: atClose, price: round.closePrice, time: round.closeTime }
  const cost =
    spec.kind === 'inverse' ? round.qty.times(size).div(round.openPrice) : round.openPrice.times(round.qty).times(size)
  return {
    mae: worst.value,
    maeRatio: cost.gt(0) ? worst.value.div(cost).toNumber() : null,
    price: worst.price,
    time: worst.time,
    approximate,
  }
}
