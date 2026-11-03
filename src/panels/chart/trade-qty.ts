// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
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

/** 买卖按钮上的字：有价写「卖 107,738.5」，没有价只写「卖」，不放「—」占位（#352 评审）。 */
export const tradeButtonText = (side: 'sell' | 'buy', price: string | null): string => {
  const name = side === 'sell' ? t`卖` : t`买`
  return price === null ? name : `${name} ${price}`
}
