// SPDX-License-Identifier: AGPL-3.0-only
import { canon, D, dec, ZERO, type Dec, type Lot, type Side } from '@katanaview/ledger'
import {
  accountMargin,
  bracketFor,
  crossCash,
  type AccountMarginIn,
  type MarkSource,
  type PositionMarginOut,
} from './margin.ts'

// 模拟盘、回放的强平：下一步平哪一份、平多少、按什么价、收多少费（纯函数，#3260、决策记录 0026）。
// 该不该强平只问 accountMargin 的「已到强平线」，这里不另算。
//
// 顺序照 OKX（2026-12-27 读）：
//   https://www.okx.com/en-us/help/forced-liquidation-faq
//   https://www.okx.com/help/iii-single-currency-margin-cross-margin-trading
// - 只看标记价；维持保证金率到 100% 就触发。先撤挂单再重算（全仓撤全部挂单，逐仓撤这一份的开仓单），还在线上就减仓；
// - 第 3 档以上每次降两档，每降一次重算；第 2 档以内整份平掉；
// - 费用是吃单手续费，加一笔等于触发那一刻维持保证金的强平费，剩下的退回余额；穿仓的由保险基金补上，用户不欠钱。
// 我们自己定的：
// - 几份全仓仓位先平亏得最多的。OKX 先平对冲的、再按流动性排，我们没有流动性数据；
// - 部分减仓的强平费按减掉的那一份摊（OKX 只写「按档位收一部分」）；
// - 一份逐仓平掉时最多拿走它的保证金（亏损、手续费、强平费合计），几次平也一样；止损、手动平也守这条（bookClose）；
// - 逐仓穿仓：成交价改记成破产价（正好亏完保证金的价），触发时的标记价留在成交的来历里，差额写在强平单上；
// - 全仓穿仓：成交照原价记，平光时平台补齐余额与逐仓锁额之间的缺口，资金流水与成交同批写入。
//   余额 = 本金 + 已实现 − 费用 + 平台承担的；
// - 只减仓的单都留到仓位平掉再撤（OKX 全仓连止盈止损一起撤）：止损和强平谁先到谁先，撤早了止损就没了。

export type LiquidationStep = {
  ref: string
  side: Side
  qty: Dec
  /** 单一价位无法同时限损和避免获利时，同一张强平单按开仓批次成交，price 是加权均价。 */
  parts?: { price: Dec; qty: Dec }[]
  price: Dec
  mark: string
  source: MarkSource
  fee: Dec
  /** 穿仓差的钱。 */
  shortfall: Dec
  partial: boolean
}

// ---- 平仓记账 ----

/** 单一价位无法同时限损和避免盈利时，按本次实际配对的开仓批次结算。 */
export function atCost(lots: readonly Pick<Lot, 'qty' | 'price'>[], qty: Dec) {
  const parts: { price: Dec; qty: Dec }[] = []
  let left = qty
  for (const lot of lots) {
    const amount = D.min(left, dec(lot.qty))
    parts.push({ price: dec(lot.price), qty: amount })
    left = left.minus(amount)
    if (left.isZero()) break
  }
  return parts
}

/** 平掉 qty 用掉的是哪几批，它们的成本（价格 × 数量之和），按台账的配对顺序（先进先出；平均成本法只有一批）。 */
export function closedCost(lots: readonly Pick<Lot, 'qty' | 'price'>[], qty: Dec): Dec {
  let left = qty
  let cost = ZERO
  for (const lot of lots) {
    const part = D.min(left, dec(lot.qty))
    cost = cost.plus(part.times(dec(lot.price)))
    left = left.minus(part)
    if (left.lte(0)) break
  }
  return cost
}

/** 平掉一段仓位：成本多少、按多少价、最多能从余额里拿走多少。 */
export type PartClose = {
  long: boolean
  qty: Dec
  /** 成本：这一段的开仓价 × 数量之和（没乘合约乘数）。 */
  cost: Dec
  contractSize: Dec
  tickSize: Dec
  price: Dec
  /** 亏损加手续费最多这么多；负的是反过来要补进来这么多。 */
  allowance: Dec
  /** 按这个价平的手续费。 */
  fee: (price: Dec) => Dec
}

/** 这一段按 price 平掉，从余额里拿走多少（亏损 + 手续费）。 */
export const takenBy = (closing: PartClose, price: Dec): Dec =>
  closing.cost
    .minus(price.times(closing.qty))
    .times(closing.contractSize)
    .times(closing.long ? 1 : -1)
    .plus(closing.fee(price))

/** 按原来的价平会不会拿过头。 */
export const affordable = (closing: PartClose): boolean => takenBy(closing, closing.price).lte(closing.allowance)

/**
 * 逐仓平仓记在哪个价（#3260）：止损、手动、强平都从这里过。拿走的钱不超过 allowance 就是原来的价；超过了，把价往有利的一侧挪到正好不超过
 * （破产价，按价位取整），差额由保险基金出，用户不欠钱。left 是还剩多少可以拿（强平费从这里收）。
 */
export function bookClose(closing: PartClose): { price: Dec; left: Dec } {
  const { long, qty, contractSize, tickSize, allowance } = closing
  const size = qty.times(contractSize)
  let price = closing.price
  let left = allowance.minus(takenBy(closing, price))
  if (!long && left.lt(0)) {
    // 买平空仓时，价格越低手续费也越低。按跳空价的费用一次倒推会多退钱。
    // 在不含费用的上界内找扣完实际手续费后还付得起的最高价位。
    const tick = tickSize.gt(0) ? tickSize : dec('0.000000000000000001')
    let low = ZERO
    let high = closing.cost.times(contractSize).plus(allowance).dividedToIntegerBy(size.times(tick)).plus(1)
    while (high.minus(low).gt(1)) {
      const mid = high.plus(low).dividedToIntegerBy(2)
      if (takenBy(closing, mid.times(tick)).lte(allowance)) low = mid
      else high = mid
    }
    price = D.max(low, 1).times(tick)
    return { price, left: D.max(allowance.minus(takenBy(closing, price)), ZERO) }
  }
  for (let i = 0; i < 100 && left.lt(0); i += 1) {
    const next = toStep(price.minus(left.div(size)), tickSize, D.ROUND_CEIL)
    if (next.eq(price) || !next.gt(0)) break
    price = next
    left = allowance.minus(takenBy(closing, price))
  }
  return { price, left: D.max(left, ZERO) }
}

const toStep = (value: Dec, step: Dec, mode: typeof D.ROUND_CEIL | typeof D.ROUND_FLOOR): Dec =>
  step.gt(0) ? value.div(step).integerValue(mode).times(step) : value

// ---- 强平 ----

/** 一池：全仓是整个账户的全仓仓位，逐仓一份一池。 */
export type LiquidationPool = {
  mode: 'cross' | 'isolated'
  rows: PositionMarginOut[]
  /** 按现在的价全平、不算费用还剩多少。 */
  funds: Dec
}

export function poolsOf(input: AccountMarginIn): LiquidationPool[] {
  const out = accountMargin(input)
  const cross = out.positions.filter((row) => row.mode === 'cross')
  const pools: LiquidationPool[] = out.positions
    .filter((row) => row.mode === 'isolated' && row.unrealized !== null)
    .map((row) => ({ mode: 'isolated', rows: [row], funds: dec(row.initialMargin!).plus(dec(row.unrealized!)) }))
  const cash = crossCash(out.marginFunds, out.isolatedMargin!)
  if (cross.length > 0 && cash !== null && cross.every((row) => row.unrealized !== null))
    pools.push({
      mode: 'cross',
      rows: cross,
      funds: cross.reduce((sum, row) => sum.plus(dec(row.unrealized!)), cash),
    })
  return pools
}

/** 已到强平线。有一份没有判断价（judge-price.ts）的，poolsOf 就不给那一池，不判。 */
export const isDue = (pool: LiquidationPool): boolean => pool.rows.some((row) => row.liquidationReason === 'reached')

export type LiquidationRules = {
  tickSize: Dec
  lots: readonly Pick<Lot, 'qty' | 'price'>[]
  /** 这一笔的吃单手续费。 */
  takerFee: (side: Side, price: Dec, qty: Dec) => Dec
}

/** 分档决定本步目标。成交量只决定这次能完成其中多少。 */
export function liquidationTarget(pool: LiquidationPool, input: AccountMarginIn, qtyStepOf: (ref: string) => Dec) {
  const row = pool.rows.reduce((worst, item) => (dec(item.unrealized!).lt(dec(worst.unrealized!)) ? item : worst))
  const { contractSize, brackets } = input.instruments.get(row.ref)!
  const qtyStep = qtyStepOf(row.ref)
  const held = dec(row.qty).abs()
  const mark = dec(row.mark!)
  let qty = held
  const target = brackets[brackets.indexOf(bracketFor(brackets, row.notional!)) - 2]
  if (target?.upTo && pool.funds.gt(0)) {
    const kept = toStep(dec(target.upTo).div(mark.times(contractSize)), qtyStep, D.ROUND_FLOOR)
    if (kept.gt(0) && kept.lt(held)) qty = held.minus(kept)
  }
  return { row, qty }
}

export function liquidationStep(
  pool: LiquidationPool,
  row: PositionMarginOut,
  qty: Dec,
  input: AccountMarginIn,
  { tickSize, lots, takerFee }: LiquidationRules,
): LiquidationStep {
  const { contractSize } = input.instruments.get(row.ref)!
  const long = dec(row.qty).gt(0)
  const side: Side = long ? 'sell' : 'buy'
  const held = dec(row.qty).abs()
  const mark = dec(row.mark!)
  const size = qty.times(contractSize)
  const share = qty.div(held)
  let raw = toStep(mark, tickSize, long ? D.ROUND_FLOOR : D.ROUND_CEIL)
  if (!raw.gt(0)) raw = tickSize
  const part = { cost: closedCost(lots, qty), qty, contractSize: dec(contractSize) }
  const allowance = allowanceOf(pool, row, part)
  if (pool.mode === 'isolated' && qty.lt(held)) {
    // FIFO 先配到盈利批次时，余仓可能已经穿仓。整仓仅剩 funds，不能让这一档
    // 释放的保证金减去已实现损失超过它，否则下一档限损会把差额变成盈利。
    const loss = D.max(allowance.minus(pool.funds), ZERO)
    const bound = part.cost
      .times(contractSize)
      .plus(loss.times(long ? -1 : 1))
      .div(size)
    raw = long ? D.min(raw, toStep(bound, tickSize, D.ROUND_FLOOR)) : D.max(raw, toStep(bound, tickSize, D.ROUND_CEIL))
  }
  const closing: PartClose = {
    long,
    ...part,
    tickSize,
    price: raw,
    allowance,
    fee: (price) => takerFee(side, price, qty),
  }
  const over = takenBy(closing, raw).minus(closing.allowance)
  const booked = pool.mode === 'isolated' ? bookClose(closing) : { price: raw, left: D.max(over.negated(), ZERO) }
  const fee = D.min(booked.left, dec(row.maintenanceMargin!).times(share)).decimalPlaces(8, D.ROUND_DOWN)
  let price = booked.price
  let parts: LiquidationStep['parts']
  if (pool.mode === 'isolated' && takenBy(closing, price).plus(fee).lt(0)) {
    parts = atCost(lots, qty)
    price = part.cost.div(qty)
  }
  const last = pool.rows.length === 1 && qty.eq(held)
  return {
    ref: row.ref,
    side,
    qty,
    price,
    parts,
    mark: canon(mark),
    source: row.markSource ?? 'last',
    fee,
    shortfall: (pool.mode === 'cross'
      ? last
        ? D.max(over.minus(input.spot?.cost ?? '0'), ZERO)
        : ZERO
      : D.max(
          price
            .minus(mark)
            .times(size)
            .times(long ? 1 : -1),
          ZERO,
        )
    ).decimalPlaces(8, D.ROUND_DOWN),
    partial: qty.lt(held),
  }
}

/**
 * 这一池平掉一段，最多能拿走多少：逐仓是这一段的保证金；全仓是池里剩的钱加上这一段的浮亏（平完池里正好是 0），
 * 池里还有别的仓位时这一段最多不亏，别的亏的由别的承担；全仓最后一份平光时要把前面欠的补回来，账户不欠钱。
 */
export function allowanceOf(
  pool: LiquidationPool,
  row: PositionMarginOut,
  part: { cost: Dec; qty: Dec; contractSize: Dec },
): Dec {
  if (pool.mode === 'isolated') return part.cost.times(part.contractSize).div(row.leverage)
  const loss = part.cost
    .minus(dec(row.mark!).times(part.qty))
    .times(part.contractSize)
    .times(dec(row.qty).gt(0) ? 1 : -1)
  const allowance = pool.funds.plus(loss)
  const last = pool.rows.length === 1 && part.qty.eq(dec(row.qty).abs())
  return last ? allowance : D.max(allowance, ZERO)
}
