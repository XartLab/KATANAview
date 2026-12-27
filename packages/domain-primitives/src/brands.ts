// SPDX-License-Identifier: AGPL-3.0-only
// Zero-runtime-cost nominal (branded) primitives for high-precision financial domains.
// Matches packages/replay-engine/src/fixed.rs (SCALE = 10^8) and integer-tick orderflow math.

import { err, ok, tradingError, type Result, type TradingError } from './result.ts'

declare const brandSymbol: unique symbol

export type Brand<T, Tag extends string> = T & { readonly [brandSymbol]: Tag }

export type PriceTick = Brand<number, 'PriceTick'>
export type ScaledDecimal8 = Brand<bigint, 'ScaledDecimal8'>
export type EpochMs = Brand<number, 'EpochMs'>
export type EpochSec = Brand<number, 'EpochSec'>
export type OrderId = Brand<string, 'OrderId'>
export type ClientOrderId = Brand<string, 'ClientOrderId'>
export type AccountId = Brand<string, 'AccountId'>
export type SymbolId = Brand<string, 'SymbolId'>
export type BarIndex = Brand<number, 'BarIndex'>
export type TraceId = Brand<number, 'TraceId'>

export const DECIMAL8_SCALE: bigint = 100_000_000n
export const DECIMAL8_DIGITS: number = 8
const MAX_I128: bigint = (1n << 127n) - 1n
const MIN_I128: bigint = -(1n << 127n)
const DECIMAL_RE: RegExp = /^([+-])?(\d+)(?:\.(\d+))?$/
const MAX_ID_LEN: number = 128

export function asPriceTick(value: number): Result<PriceTick, TradingError> {
  if (!Number.isSafeInteger(value)) {
    return err(tradingError('INVALID_PRICE', 'Price tick must be a safe integer', 'priceTick'))
  }
  return ok(value as PriceTick)
}

export function priceToTick(price: number, tickSize: number): Result<PriceTick, TradingError> {
  if (!Number.isFinite(tickSize) || tickSize <= 0) {
    return err(tradingError('INVALID_TICK_SIZE', 'Tick size must be positive and finite', 'tickSize'))
  }
  if (!Number.isFinite(price)) {
    return err(tradingError('INVALID_PRICE', 'Price must be finite', 'price'))
  }
  const tick = Math.round(price / tickSize)
  return asPriceTick(tick)
}

export function tickToPrice(tick: PriceTick, tickSize: number): number {
  return Number(tick) * tickSize
}

export function asEpochMs(value: number): Result<EpochMs, TradingError> {
  if (!Number.isSafeInteger(value) || value < 0) {
    return err(tradingError('INVALID_TIMESTAMP', 'Epoch milliseconds must be a non-negative safe integer', 'epochMs'))
  }
  return ok(value as EpochMs)
}

export function asEpochSec(value: number): Result<EpochSec, TradingError> {
  if (!Number.isSafeInteger(value) || value < 0) {
    return err(tradingError('INVALID_TIMESTAMP', 'Epoch seconds must be a non-negative safe integer', 'epochSec'))
  }
  return ok(value as EpochSec)
}

export function epochSecToMs(sec: EpochSec): EpochMs {
  return (Number(sec) * 1000) as EpochMs
}

export function asBarIndex(value: number): Result<BarIndex, TradingError> {
  if (!Number.isSafeInteger(value) || value < 0) {
    return err(tradingError('INVALID_IDENTIFIER', 'Bar index must be a non-negative safe integer', 'barIndex'))
  }
  return ok(value as BarIndex)
}

export function asTraceId(value: number): Result<TraceId, TradingError> {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffff_ffff) {
    return err(tradingError('INVALID_IDENTIFIER', 'TraceId must be a uint32 integer', 'traceId'))
  }
  return ok(value as TraceId)
}

function validateNonEmptyId(raw: string, field: string): Result<string, TradingError> {
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_ID_LEN) {
    return err(tradingError('INVALID_IDENTIFIER', `${field} must be 1..${MAX_ID_LEN} characters`, field))
  }
  return ok(trimmed)
}

export function asOrderId(raw: string): Result<OrderId, TradingError> {
  const checked = validateNonEmptyId(raw, 'orderId')
  return checked.ok ? ok(checked.value as OrderId) : checked
}

export function asClientOrderId(raw: string): Result<ClientOrderId, TradingError> {
  const checked = validateNonEmptyId(raw, 'clientOrderId')
  return checked.ok ? ok(checked.value as ClientOrderId) : checked
}

export function asAccountId(raw: string): Result<AccountId, TradingError> {
  const checked = validateNonEmptyId(raw, 'accountId')
  return checked.ok ? ok(checked.value as AccountId) : checked
}

export function asSymbolId(raw: string): Result<SymbolId, TradingError> {
  const checked = validateNonEmptyId(raw, 'symbolId')
  return checked.ok ? ok(checked.value as SymbolId) : checked
}

/** Lossless base-10 string parser to i128-bounded ScaledDecimal8 (SCALE = 10^8). */
export function parseScaledDecimal8(raw: string): Result<ScaledDecimal8, TradingError> {
  const trimmed = raw.trim()
  const match = DECIMAL_RE.exec(trimmed)
  if (!match) {
    return err(tradingError('INVALID_QTY', `Malformed decimal literal: ${trimmed}`, 'decimal'))
  }
  const sign = match[1] === '-' ? -1n : 1n
  const wholePart = match[2] ?? '0'
  const fracRaw = match[3] ?? ''
  if (fracRaw.length > DECIMAL8_DIGITS) {
    return err(
      tradingError('DECIMAL_OVERFLOW', `Fractional precision exceeds ${DECIMAL8_DIGITS} digits`, 'decimal'),
    )
  }
  const fracPadded = fracRaw.padEnd(DECIMAL8_DIGITS, '0')
  const scaled = sign * (BigInt(wholePart) * DECIMAL8_SCALE + BigInt(fracPadded))
  if (scaled > MAX_I128 || scaled < MIN_I128) {
    return err(tradingError('DECIMAL_OVERFLOW', 'Scaled decimal exceeds i128 bounds', 'decimal'))
  }
  return ok(scaled as ScaledDecimal8)
}

/** Formats ScaledDecimal8 back into canonical base-10 decimal string without float drift. */
export function formatScaledDecimal8(value: ScaledDecimal8): string {
  const raw: bigint = value
  const negative = raw < 0n
  const abs = negative ? -raw : raw
  const whole = abs / DECIMAL8_SCALE
  const frac = abs % DECIMAL8_SCALE
  const signPrefix = negative ? '-' : ''
  if (frac === 0n) {
    return `${signPrefix}${whole.toString()}`
  }
  const fracStr = frac.toString().padStart(DECIMAL8_DIGITS, '0').replace(/0+$/, '')
  return `${signPrefix}${whole.toString()}.${fracStr}`
}

export function addScaledDecimal8(a: ScaledDecimal8, b: ScaledDecimal8): Result<ScaledDecimal8, TradingError> {
  const sum = (a as bigint) + (b as bigint)
  if (sum > MAX_I128 || sum < MIN_I128) {
    return err(tradingError('DECIMAL_OVERFLOW', 'Addition overflows i128 ScaledDecimal8'))
  }
  return ok(sum as ScaledDecimal8)
}

export function subScaledDecimal8(a: ScaledDecimal8, b: ScaledDecimal8): Result<ScaledDecimal8, TradingError> {
  const diff = (a as bigint) - (b as bigint)
  if (diff > MAX_I128 || diff < MIN_I128) {
    return err(tradingError('DECIMAL_OVERFLOW', 'Subtraction overflows i128 ScaledDecimal8'))
  }
  return ok(diff as ScaledDecimal8)
}

export type RfqRequestId = Brand<string, 'RfqRequestId'>
export type RfqQuoteId = Brand<string, 'RfqQuoteId'>
export type LpId = Brand<string, 'LpId'>
export type BenchmarkId = Brand<string, 'BenchmarkId'>
export type BasketId = Brand<string, 'BasketId'>
export type ReceiptId = Brand<string, 'ReceiptId'>
export type AllocationId = Brand<string, 'AllocationId'>
export type SettlementId = Brand<string, 'SettlementId'>
export type BasisPoints = Brand<number, 'BasisPoints'>

export function asRfqRequestId(raw: string): Result<RfqRequestId, TradingError> {
  const checked = validateNonEmptyId(raw, 'rfqRequestId')
  return checked.ok ? ok(checked.value as RfqRequestId) : checked
}

export function asRfqQuoteId(raw: string): Result<RfqQuoteId, TradingError> {
  const checked = validateNonEmptyId(raw, 'rfqQuoteId')
  return checked.ok ? ok(checked.value as RfqQuoteId) : checked
}

export function asLpId(raw: string): Result<LpId, TradingError> {
  const checked = validateNonEmptyId(raw, 'lpId')
  return checked.ok ? ok(checked.value as LpId) : checked
}

export function asBenchmarkId(raw: string): Result<BenchmarkId, TradingError> {
  const checked = validateNonEmptyId(raw, 'benchmarkId')
  return checked.ok ? ok(checked.value as BenchmarkId) : checked
}

export function asBasketId(raw: string): Result<BasketId, TradingError> {
  const checked = validateNonEmptyId(raw, 'basketId')
  return checked.ok ? ok(checked.value as BasketId) : checked
}

export function asReceiptId(raw: string): Result<ReceiptId, TradingError> {
  const checked = validateNonEmptyId(raw, 'receiptId')
  return checked.ok ? ok(checked.value as ReceiptId) : checked
}

export function asAllocationId(raw: string): Result<AllocationId, TradingError> {
  const checked = validateNonEmptyId(raw, 'allocationId')
  return checked.ok ? ok(checked.value as AllocationId) : checked
}

export function asSettlementId(raw: string): Result<SettlementId, TradingError> {
  const checked = validateNonEmptyId(raw, 'settlementId')
  return checked.ok ? ok(checked.value as SettlementId) : checked
}

export function asBasisPoints(value: number): Result<BasisPoints, TradingError> {
  if (!Number.isFinite(value) || Math.abs(value) > 100_000) {
    return err(tradingError('INVALID_PRICE', 'Basis points must be finite and within [-100000, 100000]', 'bps'))
  }
  return ok(value as BasisPoints)
}
