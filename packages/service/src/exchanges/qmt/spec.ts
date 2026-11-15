// SPDX-License-Identifier: AGPL-3.0-only
// A 股品种在台账里的规格（股票、ETF）：按代码段认，认不得的不进台账。数量步长不设（A 股的手数规则在网关的 A 股规则里判，卖零股合法），
// 股票不能做空（allowShort 随 kind 默认 false）。
import type { InstrumentInput } from '@katanaview/ledger'
import { kindOf, parseRef } from '../ashare/symbols.ts'

export function ashareSpecFor(ref: string): InstrumentInput | null {
  const symbol = parseRef(ref)
  const kind = symbol ? kindOf(symbol) : null
  if (!symbol || !kind || kind.category !== 'stocks') return null
  return {
    ref,
    kind: 'stock',
    base: symbol.code,
    quote: 'CNY',
    tickSize: kind.kind === 'fund' ? '0.001' : '0.01',
    contractSize: '1',
    qtyStep: '0',
  }
}
