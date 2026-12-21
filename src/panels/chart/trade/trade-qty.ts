// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { D, dec, parseDec } from '@katanaview/ledger'
const MAX = 1_000_000

/**
 * 买卖条数量框里敲的字：只收非负小数（"0."、"1." 这类输入中间态要放行）、不超过上限。
 * 返回 null 是这次输入不收（框里保持原样）；否则是要存的 orderQty，空与 "." 存 0（= 用品种的默认数量）。
 */
export function parseQtyInput(text: string): number | null {
  if (!/^\d*\.?\d*$/.test(text)) return null
  if (text === '' || text === '.') return 0
  const value = Number(text)
  return value > MAX ? null : value
}

/** 买卖块下面那一行的字（照 TradingView 新版：价在上，SELL / BUY 在下）。 */
export const tradeSideLabel = (side: 'sell' | 'buy'): string => (side === 'sell' ? t`卖` : t`买`)

/**
 * 数量加减一格（滚轮、↑ ↓）：先对齐到步长的整数倍，再走一格；不低于一格。current 不是正数时从一格起。返回要存的 orderQty。
 */
export function stepQty(current: string, step: string, direction: 1 | -1): number {
  const unit = parseDec(step)
  const size = unit && unit.gt(0) ? unit : dec('1')
  const now = parseDec(current) ?? dec('0')
  const aligned = now.div(size)
  const steps =
    direction > 0 ? aligned.integerValue(D.ROUND_FLOOR).plus(1) : aligned.integerValue(D.ROUND_CEIL).minus(1)
  const next = D.max(steps, dec('1')).times(size)
  return Math.min(next.toNumber(), MAX)
}

/**
 * 一格多大：现在这个数的最后一位（0.01 → 0.01，整数是 1），不小于品种的数量步长 least。只按步长走的话，0.01 在步长 0.00001 的币上
 * 滚一下是 0.01001，滚不动（2026-12-18 走查）。
 */
export function qtyStepOf(shown: string, least: string | null): string {
  const digit = shown.includes('.') ? `0.${'0'.repeat(shown.split('.')[1].length - 1)}1` : '1'
  return least !== null && Number(least) > Number(digit) ? least : digit
}
