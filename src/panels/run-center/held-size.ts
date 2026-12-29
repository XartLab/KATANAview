// SPDX-License-Identifier: AGPL-3.0-only
// 持仓数量的写法：引擎报的是它自己的单位（OKX 永续是张），这里按快照里的合约乘数折成币数，张数放在悬停里。
// 乘数读不到就写明是「张」，不猜。
import { t } from '@lingui/core/macro'
import { canon, parseDec } from '@katanaview/ledger'
import { usesBaseQuantity, type EngineSnapshot, type EngineView } from '@katanaview/market/wire/engine'
import type { HistoryLeg } from '@katanaview/market/wire/engine-history'
import { okxSymbol } from '../kit/engine-symbol'

export type HeldUnits = EngineSnapshot['instruments'] | 'base'

export function holdingSnapshot(snapshot: EngineSnapshot | null | undefined, guards: EngineView['accountGuards']) {
  return snapshot && guards ? { ...snapshot, accountGuards: guards } : (snapshot ?? null)
}

export function heldUnits(
  snapshot: EngineSnapshot & Pick<EngineView, 'accountGuards'>,
  account?: string | null,
): HeldUnits {
  return usesBaseQuantity(snapshot, snapshot.accountGuards, account) ? 'base' : snapshot.instruments
}

export function scaledQuantity(quantity: string, multiplier: string) {
  const scale = parseDec(multiplier)
  const value = parseDec(quantity)
  return value && scale?.gt(0) ? canon(value.times(scale)) : null
}

export function heldSize(
  instruments: HeldUnits,
  instrumentId: string,
  quantity: string,
): { text: string; hint?: string } {
  if (instruments === 'base') return formatHeldSize(instrumentId, quantity, quantity, true)
  const found = instruments.find((item) => item.instrumentId === instrumentId)
  const size = found ? scaledQuantity(quantity, found.multiplier) : null
  return formatHeldSize(instrumentId, quantity, size)
}

export function historicalSize({ unit, instrumentId, quantity }: HistoryLeg): { text: string; hint?: string } {
  if (!unit) return { text: t`${quantity} 原量（单位未知）` }
  if (unit === 'base') return heldSize(unit, instrumentId, quantity)
  return formatHeldSize(instrumentId, quantity, unit.multiplier ? scaledQuantity(quantity, unit.multiplier) : null)
}

/** 已换算的数量只加单位。直连原本就是基础数量，没有对应的张数。 */
export function formatHeldSize(instrumentId: string, quantity: string, size: string | null, direct = false) {
  const okx = okxSymbol.exec(instrumentId)
  if (okx) {
    const [, base, quote, swap] = okx
    if (direct || !swap) return { text: `${size ?? quantity} ${base}` }
    if (size === null) return { text: t`${quantity} 张`, hint: t`读不到合约乘数，没有折成币数` }
    // 币本位合约（-USD-SWAP）一张值若干美元，乘出来是美元数，不是币数
    return { text: `${size} ${quote === 'USD' ? quote : base}`, hint: t`${quantity} 张` }
  }
  if (/\.(XSHG|XSHE|BJSE)$/.test(instrumentId)) return { text: t`${size ?? quantity} 股` }
  return { text: t`${quantity} 原量` }
}
