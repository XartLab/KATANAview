// SPDX-License-Identifier: AGPL-3.0-only
import { zonedParts, zonedWallToTime } from '@katanaview/chart'
import { parseSymbolRef, type ProductType } from '@katanaview/market/catalog'
import type { InstrumentKind } from '@katanaview/ledger'
import type { DisplayZone } from '../../time/zone'

// 补录成交对话框里的小函数：时间输入框的写法、从代码猜基础币与计价币、品种目录的产品类型对台账品种类型。

const pad = (value: number) => String(value).padStart(2, '0')

/** 毫秒时间 → 时间输入框的值（显示时区里的墙上时间，年-月-日T时:分:秒）。 */
export function zonedInput(time: number, zone: DisplayZone): string {
  const p = zonedParts(time, zone)
  return `${String(p.year).padStart(4, '0')}-${pad(p.month + 1)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`
}

/** 时间输入框的值（显示时区里的墙上时间）→ 毫秒；写得不对是 null。输入框有的浏览器不给秒，补 0。夏令时被跳过的钟点顺延到拨快之后。 */
export function parseZonedInput(value: string, zone: DisplayZone): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim())
  if (!match) return null
  const [year, month, day, hour, minute] = match.slice(1, 6).map(Number)
  const second = match[6] ? Number(match[6]) : 0
  const time = zonedWallToTime({ year, month: month - 1, day, hour, minute, second }, zone)
  // 2 月 31 日会被悄悄进位成 3 月 3 日：换回墙上时间日子对不上，就是写错了
  const back = zonedParts(time, zone)
  return back.year === year && back.month === month - 1 && back.day === day ? time : null
}

const QUOTE_SUFFIXES = ['USDT', 'USDC', 'FDUSD', 'BUSD', 'USD', 'EUR', 'CNY']

/** 从「BTCUSDT-PERP.BINANCE」猜基础币和计价币；猜不出来给空串，让用户填。 */
export function guessPair(ref: string): { base: string; quote: string } {
  const code = parseSymbolRef(ref).code.replace(/\.P$/i, '').toUpperCase()
  const quote = QUOTE_SUFFIXES.find((suffix) => code.endsWith(suffix) && code.length > suffix.length)
  return quote ? { base: code.slice(0, -quote.length), quote } : { base: '', quote: '' }
}

export function kindFromProduct(product: ProductType): InstrumentKind {
  if (product === 'spot') return 'spot'
  if (product === 'perp') return 'linear'
  return 'future'
}

/** 打开补录成交对话框时预填的几项（仓位簿给手工 / 导入账户的仓位「平仓」：反方向、同数量，价格由用户填实际成交价）。 */
export type ExecutionPrefill = { accountId: string; instrument: string; side: 'buy' | 'sell'; qty: string; why: string }

export function asExecutionPrefill(value: unknown): ExecutionPrefill | null {
  if (typeof value !== 'object' || value === null) return null
  const item = value as Record<string, unknown>
  const text = (key: string) => (typeof item[key] === 'string' ? (item[key] as string) : null)
  const side = item.side === 'buy' || item.side === 'sell' ? item.side : null
  const [accountId, instrument, qty, why] = [text('accountId'), text('instrument'), text('qty'), text('why')]
  return accountId && instrument && qty && side && why !== null ? { accountId, instrument, side, qty, why } : null
}
