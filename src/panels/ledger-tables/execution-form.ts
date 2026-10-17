// SPDX-License-Identifier: AGPL-3.0-only
import type { ProductType } from '@katanaview/market'
import type { InstrumentKind } from '../../ledger/types'

// 补录成交对话框里的小函数：时间输入框的写法、从代码猜基础币与计价币、品种目录的产品类型对台账品种类型。

const pad = (value: number) => String(value).padStart(2, '0')

/** 毫秒时间 → 时间输入框的值（本地时间，年-月-日T时:分:秒）。 */
export function localInput(time: number): string {
  const date = new Date(time)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** 时间输入框的值（本地时间）→ 毫秒；写得不对是 null。输入框有的浏览器不给秒，补 0。 */
export function parseLocalInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim())
  if (!match) return null
  const [year, month, day, hour, minute] = match.slice(1, 6).map(Number)
  const second = match[6] ? Number(match[6]) : 0
  const date = new Date(year, month - 1, day, hour, minute, second)
  // Date 会把 2 月 31 日悄悄进位成 3 月 3 日：进位了就是写错了
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date.getTime()
}

const QUOTE_SUFFIXES = ['USDT', 'USDC', 'FDUSD', 'BUSD', 'USD', 'EUR', 'CNY']

/** 从「BTCUSDT.P@binance」猜基础币和计价币；猜不出来给空串，让用户填。 */
export function guessPair(ref: string): { base: string; quote: string } {
  const code = ref.split('@')[0].replace(/\.P$/i, '').toUpperCase()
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
