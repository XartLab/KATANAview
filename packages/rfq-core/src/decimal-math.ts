// SPDX-License-Identifier: AGPL-3.0-only
// Exact base-10 scaled arithmetic (10^8) over bigint for RFQ pricing, Spread-to-Fix, and TCA.
// Avoids IEEE-754 floating-point drift and eliminates external runtime dependencies.

import {
  DECIMAL8_SCALE,
  err,
  formatScaledDecimal8,
  ok,
  parseScaledDecimal8,
  tradingError,
  type Result,
  type ScaledDecimal8,
  type TradingError,
} from '@katanaview/domain-primitives'

const BPS_DENOMINATOR: bigint = 10_000n

export function parseDecimal(raw: string, field: string): Result<ScaledDecimal8, TradingError> {
  const parsed = parseScaledDecimal8(raw)
  if (!parsed.ok) {
    return err(tradingError(parsed.error.code, parsed.error.message, field))
  }
  return parsed
}

export function formatDecimal(value: ScaledDecimal8): string {
  return formatScaledDecimal8(value)
}

export function compareDecimal(a: ScaledDecimal8, b: ScaledDecimal8): -1 | 0 | 1 {
  const av: bigint = a
  const bv: bigint = b
  if (av < bv) return -1
  if (av > bv) return 1
  return 0
}

export function addDecimal(a: ScaledDecimal8, b: ScaledDecimal8): ScaledDecimal8 {
  return ((a as bigint) + (b as bigint)) as ScaledDecimal8
}

export function subDecimal(a: ScaledDecimal8, b: ScaledDecimal8): ScaledDecimal8 {
  return ((a as bigint) - (b as bigint)) as ScaledDecimal8
}

export function mulDecimal(a: ScaledDecimal8, b: ScaledDecimal8): ScaledDecimal8 {
  const prod = (a as bigint) * (b as bigint)
  return divRoundHalfEven(prod, DECIMAL8_SCALE) as ScaledDecimal8
}

export function divDecimal(
  numerator: ScaledDecimal8,
  denominator: ScaledDecimal8,
  field: string,
): Result<ScaledDecimal8, TradingError> {
  const den: bigint = denominator
  if (den === 0n) {
    return err(tradingError('INVALID_PRICE', 'Division by zero in decimal calculation', field))
  }
  const scaledNum = (numerator as bigint) * DECIMAL8_SCALE
  return ok(divRoundHalfEven(scaledNum, den) as ScaledDecimal8)
}

/**
 * Exact Spread-to-Fix formula (#2629):
 * agreedPrice = fixValue * (1 + signedSpreadBps / 10000)
 * Uses exact scaled bigint arithmetic (10^8 scale) with round-half-to-even.
 */
export function applySpreadToFixBps(
  fixValue: ScaledDecimal8,
  signedSpreadBps: ScaledDecimal8,
): ScaledDecimal8 {
  const fixBig: bigint = fixValue
  const bpsBig: bigint = signedSpreadBps
  const factorNum = BPS_DENOMINATOR * DECIMAL8_SCALE + bpsBig
  const numerator = fixBig * factorNum
  const denominator = BPS_DENOMINATOR * DECIMAL8_SCALE
  return divRoundHalfEven(numerator, denominator) as ScaledDecimal8
}

/**
 * Signed basis points cost:
 * buy:  +1 * (actual - reference) / reference * 10000 (positive = unfavorable cost)
 * sell: -1 * (actual - reference) / reference * 10000 (positive = unfavorable cost)
 */
export function signedCostBps(
  side: 'buy' | 'sell',
  actualPrice: ScaledDecimal8,
  referencePrice: ScaledDecimal8,
): Result<ScaledDecimal8, TradingError> {
  const ref: bigint = referencePrice
  if (ref <= 0n) {
    return err(tradingError('INVALID_PRICE', 'Reference price must be positive', 'referencePrice'))
  }
  const sign = side === 'buy' ? 1n : -1n
  const diff = (actualPrice as bigint) - ref
  const numerator = sign * diff * BPS_DENOMINATOR * DECIMAL8_SCALE
  return ok(divRoundHalfEven(numerator, ref) as ScaledDecimal8)
}

/**
 * Signed cost amount in quote currency:
 * buy:  +1 * qty * (actual - reference)
 * sell: -1 * qty * (actual - reference)
 */
export function signedCostAmount(
  side: 'buy' | 'sell',
  qty: ScaledDecimal8,
  actualPrice: ScaledDecimal8,
  referencePrice: ScaledDecimal8,
): ScaledDecimal8 {
  const sign = side === 'buy' ? 1n : -1n
  const diff = ((actualPrice as bigint) - (referencePrice as bigint)) * sign
  const prod = (qty as bigint) * diff
  return divRoundHalfEven(prod, DECIMAL8_SCALE) as ScaledDecimal8
}

export function divRoundHalfEven(numerator: bigint, denominator: bigint): bigint {
  if (denominator < 0n) {
    return divRoundHalfEven(-numerator, -denominator)
  }
  const negative = numerator < 0n
  const absNum = negative ? -numerator : numerator
  const quotient = absNum / denominator
  const remainder = absNum % denominator
  const twiceRem = remainder * 2n
  let rounded = quotient
  if (twiceRem > denominator) {
    rounded = quotient + 1n
  } else if (twiceRem === denominator && (quotient & 1n) === 1n) {
    rounded = quotient + 1n
  }
  return negative ? -rounded : rounded
}
