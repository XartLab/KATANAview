// SPDX-License-Identifier: AGPL-3.0-only
// Zero-throw discriminated Result<T, E> and canonical trading error taxonomy.
// Fully compatible with isolatedDeclarations, erasableSyntaxOnly, and exactOptionalPropertyTypes.

export type TradingErrorCode =
  | 'INVALID_PRICE'
  | 'INVALID_QTY'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_IDENTIFIER'
  | 'INVALID_TICK_SIZE'
  | 'DECIMAL_OVERFLOW'
  | 'RISK_REJECTED'
  | 'INSUFFICIENT_BALANCE'
  | 'STALE_SEQUENCE'
  | 'SCHEMA_MISMATCH'
  | 'TRANSPORT_TIMEOUT'
  | 'VENUE_ERROR'
  | 'RFQ_UNAVAILABLE'
  | 'QUOTE_EXPIRED'
  | 'QUOTE_NOT_COMPARABLE'
  | 'QUOTE_QTY_INSUFFICIENT'
  | 'PERMISSION_CHANGED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'FIXING_NOT_PUBLISHED'
  | 'INCOMPLETE_BASKET_FIXING'

export interface TradingError {
  readonly code: TradingErrorCode
  readonly message: string
  readonly field?: string
}

export interface Ok<T> {
  readonly ok: true
  readonly value: T
}

export interface Err<E> {
  readonly ok: false
  readonly error: E
}

export type Result<T, E = TradingError> = Ok<T> | Err<E>

export function tradingError(code: TradingErrorCode, message: string, field?: string): TradingError {
  return field !== undefined ? { code, message, field } : { code, message }
}

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value }
}

export function err<E>(error: E): Err<E> {
  return { ok: false, error }
}

export function isOk<T, E>(result: Result<T, E>): result is Ok<T> {
  return result.ok
}

export function isErr<T, E>(result: Result<T, E>): result is Err<E> {
  return !result.ok
}

export function mapResult<T, U, E>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> {
  return result.ok ? ok(fn(result.value)) : result
}

export function andThen<T, U, E>(result: Result<T, E>, fn: (value: T) => Result<U, E>): Result<U, E> {
  return result.ok ? fn(result.value) : result
}

export function unwrapOr<T, E>(result: Result<T, E>, fallback: T): T {
  return result.ok ? result.value : fallback
}
