// SPDX-License-Identifier: AGPL-3.0-only
// 启动表单在 A 股节点上的单位、一手和默认金额。引擎的策略清单只给品种号，参数还是按加密品种写的（USDT、每期 50），
// 一手取品种的交易规则（市场包 rulesFor，跟本机 A 股撮合同一份）。
import { isCnVenue, parseSymbolRef } from '@katanaview/market/catalog'
import { boardOf, rulesFor, type PricedInstrument } from '@katanaview/market/rules'
import { D } from '@katanaview/ledger'

export type BoardLot = { min: number; step: number; limitPercent: number | null }

/** 品种目录里还没有这只时，只凭品种号认板块；不是沪深北是 null。 */
export function ashareInstrumentOf(ref: string): PricedInstrument | null {
  const venue = parseSymbolRef(ref).venue?.id
  if (!venue || !isCnVenue(venue)) return null
  const code = ref.slice(0, ref.lastIndexOf('.'))
  const board = boardOf(venue, code)
  return { venue, symbol: code, precision: 2, tickSize: 0.01, ...(board ? { board } : {}) }
}

export function boardLot(instrument: PricedInstrument, now: number): BoardLot | null {
  const rules = isCnVenue(instrument.venue) ? rulesFor(instrument, now) : null
  return rules ? { min: rules.lot.min, step: rules.lot.step, limitPercent: rules.priceLimitPercent } : null
}

/** A 股节点上引擎写的 USDT 是人民币。 */
export const ashareProperty = <P extends { unit?: string }>(property: P): P =>
  property.unit === 'USDT' ? { ...property, unit: 'CNY' } : property

/** 引擎按加密品种给的默认值，在 A 股上没有意义的几项：金额和价格。 */
export const CRYPTO_MONEY_PARAMS = ['amount', 'capital', 'lower', 'upper'] as const

/** 按现价买一手要多少钱（人民币）；没有现价是 null。 */
export const lotCost = (lot: BoardLot, price: number | null): string | null =>
  price !== null && price > 0 ? new D(price).times(lot.min).toFixed() : null

// 表单里是文本；引擎参数 schema 里 number / integer 类型的默认值是数值。
const positive = (value: unknown) => {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
  return /^\d+(\.\d+)?$/.test(text) && new D(text).gt(0) ? new D(text) : null
}

/**
 * 默认金额：涨停价上的一手向上取整到百元（下一个交易日高开到涨停也还买得起一手）。没有现价不给。
 * 总投入照引擎两项默认值的比例（策略清单里的参数 schema），引擎没给出就留空。
 */
export function ashareDefaults(
  lot: BoardLot,
  price: number | null,
  engine: { amount?: { default?: unknown }; capital?: { default?: unknown } },
): { amount: string; capital: string } | null {
  const cost = lotCost(lot, price)
  if (cost === null) return null
  const amount = new D(cost)
    .times(100 + (lot.limitPercent ?? 10))
    .div(10_000)
    .integerValue(D.ROUND_CEIL)
    .times(100)
  const base = positive(engine.amount?.default)
  const total = positive(engine.capital?.default)
  const capital = base && total ? amount.times(total).div(base).integerValue(D.ROUND_FLOOR).toFixed() : ''
  return { amount: amount.toFixed(), capital }
}

/** 按现在的每期金额和总投入上限，约买几期后停；填得不全或连一期都不够是 null。 */
export function buyCount(amount: unknown, capital: unknown): number | null {
  const each = positive(amount)
  const total = positive(capital)
  if (!each || !total || total.lt(each)) return null
  return total.div(each).integerValue(D.ROUND_FLOOR).toNumber()
}

/** 填了金额但连一手都买不起。空着、填得不是数、没有现价都不判。 */
export function amountShortfall(amount: unknown, cost: string | null): boolean {
  if (cost === null || typeof amount !== 'string' || !/^\d+(\.\d+)?$/.test(amount.trim())) return false
  return new D(amount.trim()).lt(cost)
}
