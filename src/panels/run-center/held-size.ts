// SPDX-License-Identifier: AGPL-3.0-only
// 原生持仓按快照里的乘数折一次，品种目录只负责给出单位。
import { t } from '@lingui/core/macro'
import { canon, parseDec } from '@katanaview/ledger'
import { engineQuantityUnit, type EngineSnapshot } from '@katanaview/market/wire/engine'
import type { HistoryLeg } from '@katanaview/market/wire/engine-history'
import { engineTerms, type EngineDirectory } from '../kit/engine-symbol'

export type HeldUnits = EngineSnapshot['instruments'] | 'base' | 'unknown'

export function heldUnits(snapshot: EngineSnapshot): HeldUnits {
  const unit = engineQuantityUnit(snapshot.engine)
  return unit === 'native' ? snapshot.instruments : unit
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
  directory?: EngineDirectory,
): { text: string; hint?: string } {
  if (instruments === 'base') return formatHeldSize(instrumentId, quantity, quantity, true, directory)
  if (instruments === 'unknown') {
    const kind = engineTerms(instrumentId, directory)?.kind
    return kind === 'linear' || kind === 'inverse'
      ? { text: t`${quantity} 张`, hint: t`引擎数量单位未知，按张显示，未换算` }
      : { text: t`${quantity} 原量（单位未知）` }
  }
  const specs = instruments.filter((item) => item.instrumentId === instrumentId)
  const size = specs.length === 1 ? scaledQuantity(quantity, specs[0].multiplier) : null
  return formatHeldSize(instrumentId, quantity, size, false, directory)
}

export function historicalSize({ unit, instrumentId, quantity }: HistoryLeg): { text: string; hint?: string } {
  if (!unit) return { text: t`${quantity} 原量（单位未知）` }
  if (typeof unit === 'string') return heldSize(unit, instrumentId, quantity)
  return formatHeldSize(instrumentId, quantity, unit.multiplier ? scaledQuantity(quantity, unit.multiplier) : null)
}

/** 已换算的数量只加单位。直连原本就是基础数量，没有对应的张数。 */
export function formatHeldSize(
  instrumentId: string,
  quantity: string,
  size: string | null,
  direct = false,
  directory?: EngineDirectory,
) {
  const terms = engineTerms(instrumentId, directory)
  if (!terms) return { text: t`${quantity} 原量` }
  const { kind, base, quote } = terms
  if (kind === 'stock') return size === null ? { text: t`${quantity} 原量` } : { text: t`${size} 股` }
  if (direct) return { text: `${quantity} ${base}` }
  if (kind === 'spot') {
    // 协议本身就能识别的现货报基础数量；只从目录识别的品种仍需核实引擎单位。
    if (size === null && engineTerms(instrumentId)?.kind !== 'spot') return { text: t`${quantity} 原量` }
    return { text: `${size ?? quantity} ${base}` }
  }
  if (size === null) return { text: t`${quantity} 张`, hint: t`读不到合约乘数，没有折成币数` }
  return { text: `${size} ${kind === 'inverse' ? quote : base}`, hint: t`${quantity} 张` }
}
