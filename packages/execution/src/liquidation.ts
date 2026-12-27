// SPDX-License-Identifier: AGPL-3.0-only
import { canon, D, dec, ZERO, type Dec, type Lot, type Side } from '@katanaview/ledger'
import { accountMargin, bracketFor, type AccountMarginIn, type MarkSource, type PositionMarginOut } from './margin.ts'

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
// - 全仓穿仓：成交照原价记，最后一份平掉以后余额补到 0，补的钱单独记一笔资金流水「穿仓由平台承担」（gateway.ts 的 coverDebt）。
//   余额 = 本金 + 已实现 − 费用 + 平台承担的；
// - 只减仓的单都留到仓位平掉再撤（OKX 全仓连止盈止损一起撤）：止损和强平谁先到谁先，撤早了止损就没了。

export type LiquidationStep = {
  ref: string
  side: Side
  qty: Dec
  /** 记进台账的成交价：标记价按价位往不利的一侧取整；逐仓穿仓时是破产价。 */
  price: Dec
  mark: string
  source: MarkSource
  fee: Dec
  /** 穿仓差的钱。 */
  shortfall: Dec
  partial: boolean
}

// ---- 平仓记账 ----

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
const takenBy = (closing: PartClose, price: Dec): Dec =>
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
  for (let i = 0; i < 100 && left.lt(0); i += 1) {
    const next = toStep(
      price.plus(
        left
          .negated()
          .div(size)
          .times(long ? 1 : -1),
      ),
      tickSize,
      long ? D.ROUND_CEIL : D.ROUND_FLOOR,
    )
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
  if (cross.length > 0 && out.marginFunds !== null && cross.every((row) => row.unrealized !== null))
    pools.push({
      mode: 'cross',
      rows: cross,
      funds: cross.reduce(
        (sum, row) => sum.plus(dec(row.unrealized!)),
        dec(out.marginFunds).minus(dec(out.isolatedMargin!)),
      ),
    })
  return pools
}

/**
 * 已到强平线、每一份都有连上以后收到过的新价（断线、作废的价不算），而且这一池里有刚来的新价（fresh：引起这次判断的品种就在这一池）：
 * 一个品种一时没有新价，用它最后一个新价估，不拖住整个全仓。
 */
export const isDue = (pool: LiquidationPool, input: AccountMarginIn, fresh: boolean): boolean =>
  pool.rows.some((row) => row.liquidationReason === 'reached') &&
  pool.rows.every((row) => input.instruments.get(row.ref)?.live !== false) &&
  (fresh || pool.rows.some((row) => input.instruments.get(row.ref)?.aged !== true))

export type LiquidationRules = {
  tickSize: Dec
  qtyStep: Dec
  /** 平掉这么多的成本（closedCost）。 */
  cost: (qty: Dec) => Dec
  /** 这一笔的吃单手续费。 */
  takerFee: (side: Side, price: Dec, qty: Dec) => Dec
}

/** 这一池下一步平哪一份、平多少、什么价。 */
export function liquidationStep(
  pool: LiquidationPool,
  input: AccountMarginIn,
  rulesOf: (ref: string) => LiquidationRules,
): LiquidationStep {
  const row = pool.rows.reduce((worst, item) => (dec(item.unrealized!).lt(dec(worst.unrealized!)) ? item : worst))
  const { contractSize, brackets } = input.instruments.get(row.ref)!
  const { tickSize, qtyStep, cost, takerFee } = rulesOf(row.ref)
  const long = dec(row.qty).gt(0)
  const side: Side = long ? 'sell' : 'buy'
  const held = dec(row.qty).abs()
  const mark = dec(row.mark!)
  let qty = held
  const target = brackets[brackets.indexOf(bracketFor(brackets, row.notional!)) - 2]
  if (target?.upTo && pool.funds.gt(0)) {
    const kept = toStep(dec(target.upTo).div(mark.times(contractSize)), qtyStep, D.ROUND_FLOOR)
    if (kept.gt(0) && kept.lt(held)) qty = held.minus(kept)
  }
  const size = qty.times(contractSize)
  const share = qty.div(held)
  let raw = toStep(mark, tickSize, long ? D.ROUND_FLOOR : D.ROUND_CEIL)
  if (!raw.gt(0)) raw = tickSize
  const closing: PartClose = {
    long,
    qty,
    cost: cost(qty),
    contractSize: dec(contractSize),
    tickSize,
    price: raw,
    allowance: allowanceOf(pool, row, { cost: cost(qty), qty, contractSize: dec(contractSize) }),
    fee: (price) => takerFee(side, price, qty),
  }
  const over = takenBy(closing, raw).minus(closing.allowance)
  const { price, left } =
    pool.mode === 'isolated' ? bookClose(closing) : { price: raw, left: D.max(over.negated(), ZERO) }
  const last = pool.rows.length === 1 && qty.eq(held)
  return {
    ref: row.ref,
    side,
    qty,
    price,
    mark: canon(mark),
    source: row.markSource ?? 'last',
    fee: D.min(left, dec(row.maintenanceMargin!).times(share)).decimalPlaces(8, D.ROUND_DOWN),
    shortfall: (pool.mode === 'cross'
      ? last
        ? D.max(over, ZERO)
        : ZERO
      : price
          .minus(mark)
          .times(size)
          .times(price.eq(raw) ? 0 : long ? 1 : -1)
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
