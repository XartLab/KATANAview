// SPDX-License-Identifier: AGPL-3.0-only
import {
  buyCashNeed,
  canon,
  D,
  dec,
  isMultiple,
  paperFeeItems,
  parseDec,
  qtyFromAmount,
  slipPrice,
  ZERO,
  type Dec,
  type PaperMeta,
  type PaperRates,
  type Side,
} from '@katanaview/ledger'
import type { OrderRequest } from '../../execution/client'

// A 股模拟盘的次日开盘单、今日收盘单（#3044，TSP P04）：下单面板的估算与请求。算法都是台账包 paper-fees.ts 的那一份（网关撮合与预检用的同一份），
// 这里只把面板上填的东西折成数量、按参考价估一遍费用与要的钱，并说清为什么下不了。真正的校验在网关（资金、T+1、时段、一手），这里先拦明显的。
// 按金额：金额 ÷ 参考价，向下取整到一手（TSP qty_from_amount），费用另从现金扣。参考价是现在的最新价，成交价是那一次集合竞价的价，估算会差。

export type AuctionTif = 'at_open' | 'at_close'
/** 成交时机：即时（市价、限价，KatanaUI 的票据），次日开盘，今日收盘。 */
export type Timing = 'now' | AuctionTif
export type SizeMode = 'qty' | 'amount'

/**
 * 可卖数按哪一刻算（同网关 replay-venue.ts 的 A 股判据）：次日开盘单按开盘那一刻，今天买的那时能卖；即时与今日收盘按现在。
 * 查不到下一次开盘是 null：算不出，次日开盘单先不给下。
 */
export const sellMoment = (timing: Timing, now: number, open: { at: number } | null): number | null =>
  timing === 'at_open' ? (open?.at ?? null) : now

export type AuctionIssue =
  | { kind: 'empty' }
  | { kind: 'number' }
  | { kind: 'lot'; min: number; step: number }
  | { kind: 'tooSmall'; lotCost: Dec }
  | { kind: 'cash'; need: Dec; available: Dec }
  | { kind: 'held'; held: Dec }
  | { kind: 'sellable'; sellable: Dec }

export type AuctionEstimate = {
  /** 这张单的股数；没填或折不出是 null。 */
  qty: Dec | null
  /** 按参考价加滑点的估算成交价、每股滑点。 */
  price: Dec
  slippage: Dec
  notional: Dec
  fees: { commission: Dec; tax: Dec; exchange: Dec }
  /** 买：成交额加费用（要付的）；卖：成交额减费用（到手的）。 */
  total: Dec
  issue: AuctionIssue | null
}

/** 账户的费率与滑点（旧账户没有滑点这一项，读成 0）。 */
export const ratesOf = (meta: PaperMeta): PaperRates => ({ ...meta, slippageBps: meta.slippageBps ?? '0' })

export function estimateAuction(input: {
  side: Side
  mode: SizeMode
  text: string
  ref: Dec
  rates: PaperRates
  lot: { min: number; step: number }
  tick: Dec
  /** 可用资金；不知道是 null（不拦）。 */
  available: Dec | null
  /** 持仓股数（卖出不能超过）。 */
  held: Dec
  /** 成交那一刻能卖的股数：T+1 当天买的、挂着的卖单占的已经扣掉。 */
  sellable: Dec
}): AuctionEstimate {
  const { side, mode, ref, rates, lot, tick, available, held, sellable } = input
  const text = input.text.trim().replaceAll(',', '')
  const typed = text === '' ? null : parseDec(text)
  const lotSize = dec(String(lot.step))
  let qty: Dec | null = null
  let issue: AuctionIssue | null = null
  if (typed === null) issue = text === '' ? { kind: 'empty' } : { kind: 'number' }
  else if (mode === 'amount') {
    qty = qtyFromAmount(typed, ref, lotSize)
    if (qty.lt(lot.min)) {
      issue = { kind: 'tooSmall', lotCost: ref.times(lot.min) }
      qty = null
    }
  } else {
    qty = typed
    const regular = typed.gte(lot.min) && isMultiple(typed.minus(lot.min), lotSize)
    // 卖出余额不足一手可以一次卖完（同网关的 A 股规则）
    if (!typed.isInteger() || !typed.gt(0) || (!regular && !(side === 'sell' && typed.eq(held) && held.lt(lot.min))))
      issue = { kind: 'lot', min: lot.min, step: lot.step }
  }
  const shares = qty ?? ZERO
  const { price, slippage } = slipPrice({ raw: ref, side, bps: dec(rates.slippageBps), tick, limits: null })
  const notional = price.times(shares)
  const items = Object.fromEntries(paperFeeItems(rates, side, notional)) as Record<string, Dec>
  const fees = shares.gt(0)
    ? { commission: items.commission ?? ZERO, tax: items.tax ?? ZERO, exchange: items.exchange ?? ZERO }
    : { commission: ZERO, tax: ZERO, exchange: ZERO }
  const feeSum = fees.commission.plus(fees.tax).plus(fees.exchange)
  const total = side === 'buy' ? notional.plus(feeSum) : notional.minus(feeSum)
  if (!issue && qty && side === 'buy' && available !== null) {
    // 预检照网关（TSP create_order：成交额按滑点放大，再加佣金与过户费）；面板上要的钱写成跟「合计要付」同一个数
    // （按价位取整以后的价算，比网关的预检略大，面板拦得不会比网关松）
    const { need } = buyCashNeed(qty, ref, rates)
    const shown = D.max(need, total)
    if (shown.gt(available)) issue = { kind: 'cash', need: shown, available }
  }
  if (!issue && qty && side === 'sell') {
    if (qty.gt(held)) issue = { kind: 'held', held }
    else if (qty.gt(sellable)) issue = { kind: 'sellable', sellable }
  }
  return { qty, price, slippage, notional, fees, total, issue }
}

/** 发给网关的请求：市价单，有效期是次日开盘或今日收盘。 */
export const auctionRequest = (
  account: string,
  instrument: string,
  side: Side,
  qty: Dec,
  tif: AuctionTif,
): OrderRequest => ({
  account,
  instrument,
  side,
  type: 'market',
  qty: canon(qty),
  tif,
})
