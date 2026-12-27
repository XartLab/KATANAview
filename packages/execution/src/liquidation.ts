// SPDX-License-Identifier: AGPL-3.0-only
import { canon, D, dec, ZERO, type Dec, type Side } from '@katanaview/ledger'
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
// - 穿仓不另记一笔入账：成交价改记成破产价（平完正好不欠钱的价），触发时的标记价留在成交的来历里，差额写在强平单上。
//   这样余额 = 本金 + 已实现 − 费用照样成立；
// - 只减仓的单都留到仓位平掉再撤（OKX 全仓连止盈止损一起撤）：止损和强平谁先到谁先，撤早了止损就没了。

export type LiquidationStep = {
  ref: string
  side: Side
  qty: Dec
  /** 记进台账的成交价：标记价按价位往不利的一侧取整；穿仓时是破产价。 */
  price: Dec
  mark: string
  source: MarkSource
  fee: Dec
  /** 穿仓差的钱。 */
  shortfall: Dec
  partial: boolean
}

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

/** 已到强平线、而且每一份的价都是现在的（断线、作废的价不算）。 */
export const isDue = (pool: LiquidationPool, input: AccountMarginIn): boolean =>
  pool.rows.some((row) => row.liquidationReason === 'reached') &&
  pool.rows.every((row) => input.instruments.get(row.ref)?.live !== false)

const toStep = (value: Dec, step: Dec, mode: typeof D.ROUND_CEIL | typeof D.ROUND_FLOOR): Dec =>
  step.gt(0) ? value.div(step).integerValue(mode).times(step) : value

export type LiquidationRules = {
  tickSize: Dec
  qtyStep: Dec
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
  const { tickSize, qtyStep, takerFee } = rulesOf(row.ref)
  const long = dec(row.qty).gt(0)
  const side: Side = long ? 'sell' : 'buy'
  const held = dec(row.qty).abs()
  const mark = dec(row.mark!)
  const favourable = long ? D.ROUND_CEIL : D.ROUND_FLOOR

  let qty = held
  const target = brackets[brackets.indexOf(bracketFor(brackets, row.notional!)) - 2]
  if (target?.upTo && pool.funds.gt(0)) {
    const kept = toStep(dec(target.upTo).div(mark.times(contractSize)), qtyStep, D.ROUND_FLOOR)
    if (kept.gt(0) && kept.lt(held)) qty = held.minus(kept)
  }
  const size = qty.times(contractSize)
  const share = qty.div(held)
  /** 按 price 平掉这些比按标记价多（少）拿多少。 */
  const gain = (price: Dec) =>
    price
      .minus(mark)
      .times(size)
      .times(long ? 1 : -1)
  let price = toStep(mark, tickSize, long ? D.ROUND_FLOOR : D.ROUND_CEIL)
  if (!price.gt(0)) price = tickSize
  // 平完、付完吃单手续费还欠钱：成交价往回挪到不欠为止。最多挪到这一份自己不亏、手续费也补上（别的份亏的由别的份承担）
  const loss = D.max(ZERO, dec(row.unrealized!).times(share).negated())
  let left = pool.funds.plus(gain(price)).minus(takerFee(side, price, qty))
  for (let i = 0; i < 50 && left.lt(0); i += 1) {
    const allowed = loss.plus(takerFee(side, price, qty)).minus(gain(price))
    if (allowed.lte(0)) break
    const need = D.min(left.negated(), allowed)
    const next = toStep(price.plus(need.div(size).times(long ? 1 : -1)), tickSize, favourable)
    if (next.eq(price) || !next.gt(0)) break
    price = next
    left = pool.funds.plus(gain(price)).minus(takerFee(side, price, qty))
  }
  return {
    ref: row.ref,
    side,
    qty,
    price,
    mark: canon(mark),
    source: row.markSource ?? 'last',
    fee: D.max(ZERO, D.min(left, dec(row.maintenanceMargin!).times(share))).decimalPlaces(8, D.ROUND_DOWN),
    shortfall: D.max(ZERO, gain(price)).decimalPlaces(8, D.ROUND_DOWN),
    partial: qty.lt(held),
  }
}
