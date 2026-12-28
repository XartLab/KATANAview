// SPDX-License-Identifier: AGPL-3.0-only
import { formatSymbolRef } from '@katanaview/market/catalog'

/** 引擎的品种号换成台账和界面用的品种引用。 */
export const okxSymbol = /^([^-]+)-([^-]+)(-SWAP)?\.OKX$/
export function symbolRef(id: string): string {
  const match = okxSymbol.exec(id)
  return match ? formatSymbolRef(match[1] + match[2], 'OKX', match[3] ? 'perp' : 'spot') : id
}
