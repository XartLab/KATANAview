// SPDX-License-Identifier: AGPL-3.0-only
// Spread-to-Fix exact decimal valuation with replay-safe temporal guard (#2629, #2627).
// Enforces:
// 1. agreedPrice = fixValue * (1 + signedSpreadBps / 10000), fees reported separately.
// 2. Before publishedAtMs (asOfMs < publishedAtMs), fixing and final price remain 'unknown'.
// 3. Original quote record is never mutated; fixing publications create append-only revisions.
// 4. Multi-leg baskets with any unpublished leg fixing report status: 'incomplete' (never zero-fill).

import type { BenchmarkId, EpochMs, RfqQuoteId, RfqRequestId } from '@katanaview/domain-primitives'
import { addDecimal, applySpreadToFixBps, formatDecimal, mulDecimal, parseDecimal } from './decimal-math.ts'
import type { FixingPublication, RfqQuote, SpreadToFixSpec } from './types.ts'

export interface SpreadToFixUnknownValuation {
  readonly status: 'unknown'
  readonly reason: 'fixing_not_published' | 'missing_spread_to_fix_spec' | 'invalid_input'
  readonly quoteId: RfqQuoteId
  readonly requestId: RfqRequestId
  readonly asOfMs: EpochMs
  readonly benchmarkId: BenchmarkId | null
  readonly agreedPrice: null
  readonly feeAmount: string
  readonly feeCurrency: string
}

export interface SpreadToFixPublishedValuation {
  readonly status: 'published'
  readonly quoteId: RfqQuoteId
  readonly requestId: RfqRequestId
  readonly asOfMs: EpochMs
  readonly benchmarkId: BenchmarkId
  readonly fixValue: string
  readonly signedSpreadBps: string
  readonly agreedPrice: string
  readonly feeAmount: string
  readonly feeCurrency: string
  readonly revision: number
  readonly publishedAtMs: EpochMs
  readonly supersedesRevision?: number
}

export type SpreadToFixValuation = SpreadToFixUnknownValuation | SpreadToFixPublishedValuation

export interface BasketLegFixResult {
  readonly legId: string
  readonly status: 'published' | 'unknown'
  readonly agreedPrice: string | null
  readonly legNotional: string | null
  readonly feeAmount: string
  readonly feeCurrency: string
  readonly reason?: string
}

export interface BasketFixingSummary {
  readonly status: 'complete' | 'incomplete'
  readonly asOfMs: EpochMs
  readonly missingLegIds: readonly string[]
  readonly totalNotionalExFees: string | null
  readonly totalFees: string
  readonly legs: readonly BasketLegFixResult[]
}

function matchesFixingSpec(spec: SpreadToFixSpec, pub: FixingPublication): boolean {
  return (
    spec.benchmarkId === pub.benchmarkId &&
    spec.fixingWindowStartMs === pub.fixingWindowStartMs &&
    spec.fixingWindowEndMs === pub.fixingWindowEndMs
  )
}

/**
 * Selects the latest fixing revision visible at `asOfMs` (strictly publishedAtMs <= asOfMs)
 * to guarantee zero look-ahead leakage during historical replay.
 */
export function selectVisibleFixing(
  spec: SpreadToFixSpec,
  publications: readonly FixingPublication[],
  asOfMs: EpochMs,
): FixingPublication | null {
  let latest: FixingPublication | null = null
  for (const pub of publications) {
    if (!matchesFixingSpec(spec, pub)) continue
    if (Number(pub.publishedAtMs) > Number(asOfMs)) continue
    if (latest === null || pub.revision > latest.revision) {
      latest = pub
    }
  }
  return latest
}

/**
 * Evaluates a Spread-to-Fix quote at observation time `asOfMs` without mutating the quote.
 */
export function evaluateSpreadToFix(
  quote: RfqQuote,
  publications: readonly FixingPublication[],
  asOfMs: EpochMs,
): SpreadToFixValuation {
  if (quote.quoteMode !== 'spread_to_fix' || !quote.spreadToFix || quote.signedSpreadBps === undefined) {
    return {
      status: 'unknown',
      reason: 'missing_spread_to_fix_spec',
      quoteId: quote.quoteId,
      requestId: quote.requestId,
      asOfMs,
      benchmarkId: quote.spreadToFix?.benchmarkId ?? null,
      agreedPrice: null,
      feeAmount: quote.feeAmount,
      feeCurrency: quote.feeCurrency,
    }
  }

  const visible = selectVisibleFixing(quote.spreadToFix, publications, asOfMs)
  if (visible === null) {
    return {
      status: 'unknown',
      reason: 'fixing_not_published',
      quoteId: quote.quoteId,
      requestId: quote.requestId,
      asOfMs,
      benchmarkId: quote.spreadToFix.benchmarkId,
      agreedPrice: null,
      feeAmount: quote.feeAmount,
      feeCurrency: quote.feeCurrency,
    }
  }

  const fixDec = parseDecimal(visible.fixValue, 'fixValue')
  const bpsDec = parseDecimal(quote.signedSpreadBps, 'signedSpreadBps')
  if (!fixDec.ok || !bpsDec.ok) {
    return {
      status: 'unknown',
      reason: 'invalid_input',
      quoteId: quote.quoteId,
      requestId: quote.requestId,
      asOfMs,
      benchmarkId: quote.spreadToFix.benchmarkId,
      agreedPrice: null,
      feeAmount: quote.feeAmount,
      feeCurrency: quote.feeCurrency,
    }
  }

  const agreed = applySpreadToFixBps(fixDec.value, bpsDec.value)
  const base: SpreadToFixPublishedValuation = {
    status: 'published',
    quoteId: quote.quoteId,
    requestId: quote.requestId,
    asOfMs,
    benchmarkId: quote.spreadToFix.benchmarkId,
    fixValue: formatDecimal(fixDec.value),
    signedSpreadBps: formatDecimal(bpsDec.value),
    agreedPrice: formatDecimal(agreed),
    feeAmount: quote.feeAmount,
    feeCurrency: quote.feeCurrency,
    revision: visible.revision,
    publishedAtMs: visible.publishedAtMs,
    ...(visible.supersedesRevision !== undefined ? { supersedesRevision: visible.supersedesRevision } : {}),
  }
  return base
}

/**
 * Evaluates all legs of a multi-leg Spread-to-Fix basket at `asOfMs`.
 * If any leg lacks a visible fixing, marks total status 'incomplete' and totalNotionalExFees null.
 */
export function evaluateBasketFixing(
  quote: RfqQuote,
  legSpecs: ReadonlyMap<string, SpreadToFixSpec>,
  publications: readonly FixingPublication[],
  asOfMs: EpochMs,
): BasketFixingSummary {
  const legResults: BasketLegFixResult[] = []
  const missingLegIds: string[] = []
  let totalNotional = parseDecimal('0', 'zero')
  let totalFees = parseDecimal('0', 'zero')
  if (!totalNotional.ok || !totalFees.ok) {
    return {
      status: 'incomplete',
      asOfMs,
      missingLegIds: quote.legs.map((l) => l.legId),
      totalNotionalExFees: null,
      totalFees: '0',
      legs: [],
    }
  }

  let runningNotional = totalNotional.value
  let runningFees = totalFees.value

  for (const leg of quote.legs) {
    const feeDec = parseDecimal(leg.feeAmount, 'feeAmount')
    if (feeDec.ok) {
      runningFees = addDecimal(runningFees, feeDec.value)
    }

    const spec = legSpecs.get(leg.legId) ?? quote.spreadToFix
    if (!spec || leg.spreadBps === undefined) {
      missingLegIds.push(leg.legId)
      legResults.push({
        legId: leg.legId,
        status: 'unknown',
        agreedPrice: null,
        legNotional: null,
        feeAmount: leg.feeAmount,
        feeCurrency: leg.feeCurrency,
        reason: 'missing_spread_to_fix_spec',
      })
      continue
    }

    const visible = selectVisibleFixing(spec, publications, asOfMs)
    if (visible === null) {
      missingLegIds.push(leg.legId)
      legResults.push({
        legId: leg.legId,
        status: 'unknown',
        agreedPrice: null,
        legNotional: null,
        feeAmount: leg.feeAmount,
        feeCurrency: leg.feeCurrency,
        reason: 'fixing_not_published',
      })
      continue
    }

    const fixDec = parseDecimal(visible.fixValue, 'fixValue')
    const bpsDec = parseDecimal(leg.spreadBps, 'spreadBps')
    const qtyDec = parseDecimal(leg.fillableQty, 'fillableQty')
    if (!fixDec.ok || !bpsDec.ok || !qtyDec.ok) {
      missingLegIds.push(leg.legId)
      legResults.push({
        legId: leg.legId,
        status: 'unknown',
        agreedPrice: null,
        legNotional: null,
        feeAmount: leg.feeAmount,
        feeCurrency: leg.feeCurrency,
        reason: 'invalid_decimal',
      })
      continue
    }

    const agreed = applySpreadToFixBps(fixDec.value, bpsDec.value)
    const notional = mulDecimal(agreed, qtyDec.value)
    runningNotional = addDecimal(runningNotional, notional)
    legResults.push({
      legId: leg.legId,
      status: 'published',
      agreedPrice: formatDecimal(agreed),
      legNotional: formatDecimal(notional),
      feeAmount: leg.feeAmount,
      feeCurrency: leg.feeCurrency,
    })
  }

  const complete = missingLegIds.length === 0 && legResults.length > 0
  return {
    status: complete ? 'complete' : 'incomplete',
    asOfMs,
    missingLegIds,
    totalNotionalExFees: complete ? formatDecimal(runningNotional) : null,
    totalFees: formatDecimal(runningFees),
    legs: legResults,
  }
}
