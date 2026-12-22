// SPDX-License-Identifier: AGPL-3.0-only
import { D, dec, ZERO, type Dec } from './num.ts'
import type { FeeKind, PaperMeta, Side } from './types.ts'

// 模拟盘的费用（#1108）：佣金（有下限）、印花税（只卖出）、过户费，三项分开。网关成交时按它记台账，下单面板按它估手续费，
// 两边同一份算法，估的就是会记的。

export type PaperFeeRates = Pick<PaperMeta, 'commissionRate' | 'commissionMin' | 'stampRate' | 'transferRate'>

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
