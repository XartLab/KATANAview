// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { QuantityUnits } from '@katana-ui/react/quant/format'

// 成交类面板（Smart Tape、Bid/Ask Tape、All Prices）里量的列头与提示共用的写法：列名带单位，切 $ / 币 时跟着变，
// 同一张表里别的量列在提示里写「单位同成交量列」，不在每个列头上重复（#1663、#1673）。
// 币是品种的基础币（Instrument.base），金额是计价币（Instrument.quote）；品种里取不到（空串）就只写「成交量」「成交额」，不编。

/** 品种的基础币与计价币（Instrument 的 base、quote）。 */
export type UnitSymbols = { base: string; quote: string }

const named = (value: string): string | null => value.trim() || null

/** 成交量列的列头：币模式「成交量 (SIM1)」，$ 模式「成交额 (USDT)」。 */
export function volumeHeader(units: QuantityUnits, symbols: UnitSymbols): string {
  if (units === 'usd') {
    const quote = named(symbols.quote)
    return quote === null ? t`成交额` : t`成交额 (${quote})`
  }
  const base = named(symbols.base)
  return base === null ? t`成交量` : t`成交量 (${base})`
}

/** 挂单量列的列头：盘口里的量没有金额，一直按币，所以不管 $ / 币 怎么切都写「挂单量 (SIM1)」；取不到基础币只写「挂单量」。 */
export function restingHeader(symbols: UnitSymbols): string {
  const base = named(symbols.base)
  return base === null ? t`挂单量` : t`挂单量 (${base})`
}

/** 单位本身：币模式「币 (SIM1)」，$ 模式「$ (USDT)」。 */
export function unitName(units: QuantityUnits, symbols: UnitSymbols): string {
  if (units === 'usd') {
    const quote = named(symbols.quote)
    return quote === null ? '$' : `$ (${quote})`
  }
  const base = named(symbols.base)
  return base === null ? t`币` : t`币 (${base})`
}

/** 量列提示里的一句：单位同成交量列。 */
export function sameUnitHint(units: QuantityUnits, symbols: UnitSymbols): string {
  const unit = unitName(units, symbols)
  return t({ message: `单位同成交量列（当前：${unit}）`, context: 'tooltip' })
}

/** 带正号的量：正数前面加 +（0 与写出来是 0 的不加），负数 formatQuantity 已带 -。 */
export const withPlus = (text: string, value: number): string => (value > 0 && /[1-9]/.test(text) ? `+${text}` : text)
