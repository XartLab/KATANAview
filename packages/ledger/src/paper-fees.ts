// SPDX-License-Identifier: AGPL-3.0-only
import { D, dec, normalize, parseDec, ZERO, type Dec } from './num.ts'
import { OKX_REGULAR_FEES, okxFeeClass, type OkxFeeRole } from './fee-defaults.ts'
import type { FeeKind, InstrumentKind, Message, PaperFeeTable, PaperMeta, Side } from './types.ts'

// 模拟盘的费用（#1108）：佣金（有下限）、印花税（只卖出）、过户费，三项分开。网关成交时按它记台账，下单面板按它估手续费，
// 两边同一份算法，估的就是会记的。

export type PaperFeeRates = Pick<PaperMeta, 'commissionRate' | 'commissionMin' | 'stampRate' | 'transferRate'>

/** 一笔成交真正按哪个佣金率收：账户分了档就按品种和挂单 / 吃单取，没分档的四档都是 commissionRate。 */
export const paperRatesFor = <T extends PaperFeeRates & Pick<PaperMeta, 'fees'>>(
  meta: T,
  kind: InstrumentKind,
  role: OkxFeeRole,
): T => (meta.fees ? { ...meta, commissionRate: meta.fees[okxFeeClass(kind)][role] } : meta)

/** 加密账户还停在以前的默认费率（现货吃单价一刀切）：永续比 OKX 贵一倍，界面提示人自己改。自己改过数的账户不算。 */
export const onOldCryptoFees = (meta: PaperMeta): boolean =>
  meta.market === 'crypto' && !meta.fees && dec(meta.commissionRate).eq(OKX_REGULAR_FEES.spot.taker)

/** 上面那种账户点「改成 OKX 永续费率」：只换永续两档，现货仍按原数收。 */
export const withOkxPerpFees = (meta: PaperMeta): PaperFeeTable => ({
  spot: { maker: meta.commissionRate, taker: meta.commissionRate },
  perp: { ...OKX_REGULAR_FEES.perp },
})

/** 按成交额算三项费用；金额为 0 的项也在（调用方自己决定记不记）。 */
export function paperFeeItems(rates: PaperFeeRates, side: Side, notional: Dec): [FeeKind, Dec][] {
  return [
    ['commission', D.max(notional.times(dec(rates.commissionRate)), dec(rates.commissionMin))],
    ['tax', side === 'sell' ? notional.times(dec(rates.stampRate)) : ZERO],
    ['exchange', notional.times(dec(rates.transferRate))],
  ]
}

/** 三项合计。 */
export const paperFeeTotal = (rates: PaperFeeRates, side: Side, notional: Dec): Dec =>
  paperFeeItems(rates, side, notional).reduce((sum, [, amount]) => sum.plus(amount), ZERO)

// ---- 费率上下限、比例滑点、按金额折股数、买入预检（#3044，TSP P02 / P04）----
// 网关撮合与预检、下单面板估算、开户与改费率的表单用同一份（前端碰不到执行包，所以放在台账包）。集合竞价单的撮合在执行包 paper-orders.ts。
//
// 参考口径：tick-stock-panel（MIT）提交 e86be45 的 backend/app/strategy/paper.py（2026-12-24 读），只取思路，按我们的架构重写：
//   - 费率上下限：update_settings（258–284 行）佣金率 ≤ 1%、印花税 ≤ 5%、滑点 ≤ 200 bps。
//   - 滑点：apply_slippage（316 行）买入向上、卖出向下按 bps 挪；ETF 按最小价位 ROUND_HALF_UP 取整（_fill_order 788–791 行，tick_price）。
//     我们股票也按最小价位取整（TSP 股票留 4 位小数，交易所不收非价位的价），并且封顶在涨跌停价（同 #3041 回测的 S13：交易所不收越过涨跌停价的申报，
//     封掉的部分不算滑点）。
//   - 按金额：qty_from_amount（362 行）金额 ÷ 参考价，向下取整到一手（100 股），费用另从现金扣。
//   - 买入预检：create_order（471–474 行）数量 × 参考价 ×（1 + 滑点）+ 佣金 ≤ 现金。我们多算过户费（TSP 没有这一项）。

/** 账户的费率与滑点，都是十进制字符串；slippageBps 是基点（「5」= 万分之 5）。 */
export type PaperRates = PaperFeeRates & { slippageBps: string }
export type PaperRateField = keyof PaperRates

/**
 * 每一项的上下限（含两端）。依据：
 *   - commissionRate ≤ 0.01、stampRate ≤ 0.05、slippageBps ≤ 200：TSP update_settings（paper.py 272–274 行）。
 *   - transferRate ≤ 0.01：TSP 没有过户费这一项；过户费跟佣金一样按成交额收，上限借佣金率的 1%（推导）。
 *   - commissionMin ≤ 100 元：TSP 写死 5 元（MIN_COMMISSION，61 行）不可改；上限待定，挂测量票 #2400，先取 5 元的 20 倍防手误。
 */
export const PAPER_RATE_BOUNDS: Readonly<Record<PaperRateField, { min: string; max: string }>> = {
  commissionRate: { min: '0', max: '0.01' },
  commissionMin: { min: '0', max: '100' },
  stampRate: { min: '0', max: '0.05' },
  transferRate: { min: '0', max: '0.01' },
  slippageBps: { min: '0', max: '200' },
}
export const PAPER_RATE_FIELDS = Object.keys(PAPER_RATE_BOUNDS) as PaperRateField[]

export type RateVerdict =
  | { ok: true; rates: Partial<PaperRates> }
  | { ok: false; field: PaperRateField; message: Message }

/** 校验给了的几项（没给的不管）：要是十进制字符串、在上下限里。返回规范化以后的值。 */
export function checkPaperRates(input: Partial<Record<PaperRateField, string | undefined>>): RateVerdict {
  const rates: Partial<PaperRates> = {}
  for (const field of PAPER_RATE_FIELDS) {
    const raw = input[field]
    if (raw === undefined) continue
    const value = typeof raw === 'string' ? normalize(raw.trim()) : null
    const { min, max } = PAPER_RATE_BOUNDS[field]
    if (value === null || parseDec(value)!.lt(min) || parseDec(value)!.gt(max))
      return {
        ok: false,
        field,
        message: /*i18n*/ {
          id: 'ledger.paper.rateRange',
          message: '{field} 要在 {min} 到 {max} 之间，填的是「{value}」',
          values: { field, min, max, value: String(raw) },
        },
      }
    rates[field] = value
  }
  return { ok: true, rates }
}

/** 校验四档佣金率：上下限同 commissionRate。 */
export function checkPaperFees(
  input: PaperFeeTable,
): { ok: true; fees: PaperFeeTable } | { ok: false; message: Message } {
  const fees: PaperFeeTable = { spot: { maker: '0', taker: '0' }, perp: { maker: '0', taker: '0' } }
  for (const kind of ['spot', 'perp'] as const)
    for (const role of ['maker', 'taker'] as const) {
      const checked = checkPaperRates({ commissionRate: input[kind][role] })
      if (!checked.ok) return { ok: false, message: checked.message }
      fees[kind][role] = checked.rates.commissionRate!
    }
  return { ok: true, fees }
}

const BPS = dec('10000')

/** 涨跌停价；不设涨跌幅或不知道（新股前几天、加密）是 null。 */
export type PriceLimits = { up: Dec; down: Dec } | null

/**
 * 加滑点以后的成交价：买入 raw ×（1 + bps / 10000），卖出 raw ×（1 − bps / 10000），按最小价位 ROUND_HALF_UP 取整（tick 为 0 不取整），
 * 买价不高于涨停价、卖价不低于跌停价（cap 是限价：同样不越过）。卖价至少一个价位。slippage 是每股的滑点（≥ 0，封顶以后的）。
 */
export function slipPrice(input: {
  raw: Dec
  side: Side
  bps: Dec
  tick: Dec
  limits: PriceLimits
  cap?: Dec | null
}): { price: Dec; slippage: Dec } {
  const { raw, side, bps, tick, limits, cap } = input
  const factor = bps.div(BPS)
  let price = side === 'buy' ? raw.times(factor.plus(1)) : raw.times(dec('1').minus(factor))
  if (tick.gt(0)) price = price.div(tick).integerValue(D.ROUND_HALF_UP).times(tick)
  if (side === 'buy') {
    if (limits) price = D.min(price, D.max(limits.up, raw))
    if (cap) price = D.min(price, D.max(cap, raw))
    price = D.max(price, raw)
  } else {
    if (limits) price = D.max(price, D.min(limits.down, raw))
    if (cap) price = D.max(price, D.min(cap, raw))
    price = D.min(price, raw)
    if (price.lte(0)) price = tick.gt(0) ? D.min(tick, raw) : raw
  }
  return { price, slippage: price.minus(raw).abs() }
}

/** 按金额折股数（TSP qty_from_amount）：金额 ÷ 参考价，向下取整到一手；参考价不是正数是 0。 */
export function qtyFromAmount(amount: Dec, refPrice: Dec, lot: Dec): Dec {
  if (!refPrice.gt(0) || !amount.gt(0) || !lot.gt(0)) return ZERO
  return amount.div(refPrice).div(lot).integerValue(D.ROUND_FLOOR).times(lot)
}

/**
 * 一张买单要的钱（TSP create_order 的资金预检，471–474 行）：数量 × 参考价 ×（1 + 滑点）+ 佣金（含每笔最低）+ 过户费。
 * 佣金、过户费按加了滑点的成交额算（我们的口径，会记的就是这个数）；TSP 按参考价算佣金。
 */
export function buyCashNeed(qty: Dec, refPrice: Dec, rates: PaperRates): { need: Dec; notional: Dec; fees: Dec } {
  const notional = qty.times(refPrice).times(dec(rates.slippageBps).div(BPS).plus(1))
  const fees = paperFeeTotal(rates, 'buy', notional)
  return { need: notional.plus(fees), notional, fees }
}
