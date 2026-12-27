// SPDX-License-Identifier: AGPL-3.0-only
// Strict multi-LP RFQ quote comparability filter and ranking engine (#2629, #2627).
// Enforces same product, side, unit, quote currency, benchmark/window, full qty coverage,
// and unexpired TTL. Never produces a "best" quote when comparability fails.

import type { EpochMs, LpId, RfqQuoteId, ScaledDecimal8 } from '@katanaview/domain-primitives'
import { compareDecimal, parseDecimal } from './decimal-math.ts'
import type { RfqQuote, RfqRequest, SpreadToFixSpec } from './types.ts'

export type QuoteRejectionReason =
  | 'request_mismatch'
  | 'product_mismatch'
  | 'quote_mode_mismatch'
  | 'side_mismatch'
  | 'unit_mismatch'
  | 'currency_mismatch'
  | 'benchmark_mismatch'
  | 'fixing_window_mismatch'
  | 'status_not_executable'
  | 'expired'
  | 'insufficient_qty'
  | 'below_min_qty'
  | 'missing_comparable_price'
  | 'leg_set_mismatch'

export interface RankedRfqQuote {
  readonly rank: number
  readonly quote: RfqQuote
  readonly comparableMetric: string
  readonly comparableMetricKind: 'net_price' | 'signed_spread_bps'
  readonly remainingTtlMs: number
  readonly feeAmount: string
  readonly feeCurrency: string
}

export interface RejectedRfqQuote {
  readonly quoteId: RfqQuoteId
  readonly quoteVersion: number
  readonly lpId: LpId
  readonly status: RfqQuote['status']
  readonly reasons: readonly QuoteRejectionReason[]
}

export interface RfqQuoteComparisonResult {
  readonly comparable: boolean
  readonly evaluatedAtMs: EpochMs
  readonly bestQuote: RankedRfqQuote | null
  readonly eligibleRanked: readonly RankedRfqQuote[]
  readonly ineligible: readonly RejectedRfqQuote[]
  readonly summaryReason: string | null
}

function sameSpreadToFixBasis(a: SpreadToFixSpec | undefined, b: SpreadToFixSpec | undefined): {
  readonly benchmarkMatch: boolean
  readonly windowMatch: boolean
} {
  if (!a || !b) {
    return { benchmarkMatch: false, windowMatch: false }
  }
  const benchmarkMatch = a.benchmarkId === b.benchmarkId && a.benchmarkSource === b.benchmarkSource
  const windowMatch =
    a.fixingWindowStartMs === b.fixingWindowStartMs &&
    a.fixingWindowEndMs === b.fixingWindowEndMs &&
    a.spreadUnit === b.spreadUnit &&
    a.formula === b.formula
  return { benchmarkMatch, windowMatch }
}

function legsMatchRequest(request: RfqRequest, quote: RfqQuote): boolean {
  if (request.legs.length !== quote.legs.length) {
    return false
  }
  const quoteByLeg = new Map(quote.legs.map((leg) => [leg.legId, leg]))
  for (const reqLeg of request.legs) {
    const qLeg = quoteByLeg.get(reqLeg.legId)
    if (!qLeg) return false
    if (
      qLeg.instrument !== reqLeg.instrument ||
      qLeg.side !== reqLeg.side ||
      qLeg.unit !== reqLeg.unit ||
      qLeg.quoteCurrency !== reqLeg.quoteCurrency
    ) {
      return false
    }
  }
  return true
}

function evaluateSingleQuote(
  request: RfqRequest,
  quote: RfqQuote,
  reqQty: ScaledDecimal8,
  nowMs: EpochMs,
): { readonly reasons: readonly QuoteRejectionReason[]; readonly sortKey: ScaledDecimal8 | null } {
  const reasons: QuoteRejectionReason[] = []

  if (quote.requestId !== request.requestId) reasons.push('request_mismatch')
  if (quote.productKind !== request.productKind) reasons.push('product_mismatch')
  if (quote.quoteMode !== request.quoteMode) reasons.push('quote_mode_mismatch')
  if (quote.side !== request.side) reasons.push('side_mismatch')
  if (quote.unit !== request.unit) reasons.push('unit_mismatch')
  if (quote.quoteCurrency !== request.quoteCurrency) reasons.push('currency_mismatch')
  if (!legsMatchRequest(request, quote)) reasons.push('leg_set_mismatch')

  if (quote.status !== 'received') {
    reasons.push('status_not_executable')
  }
  if (Number(nowMs) >= Number(quote.expiresAtMs)) {
    reasons.push('expired')
  }

  const fillable = parseDecimal(quote.fillableQty, 'fillableQty')
  const minQty = parseDecimal(quote.minQty, 'minQty')
  if (!fillable.ok || compareDecimal(fillable.value, reqQty) < 0) {
    reasons.push('insufficient_qty')
  }
  if (!minQty.ok || compareDecimal(reqQty, minQty.value) < 0) {
    reasons.push('below_min_qty')
  }

  let sortKey: ScaledDecimal8 | null = null
  if (request.quoteMode === 'spread_to_fix') {
    const basis = sameSpreadToFixBasis(request.spreadToFix, quote.spreadToFix)
    if (!basis.benchmarkMatch) reasons.push('benchmark_mismatch')
    if (!basis.windowMatch) reasons.push('fixing_window_mismatch')
    if (quote.signedSpreadBps === undefined) {
      reasons.push('missing_comparable_price')
    } else {
      const parsedBps = parseDecimal(quote.signedSpreadBps, 'signedSpreadBps')
      if (!parsedBps.ok) {
        reasons.push('missing_comparable_price')
      } else {
        sortKey = parsedBps.value
      }
    }
  } else {
    if (quote.netPrice === null) {
      reasons.push('missing_comparable_price')
    } else {
      const parsedPrice = parseDecimal(quote.netPrice, 'netPrice')
      if (!parsedPrice.ok) {
        reasons.push('missing_comparable_price')
      } else {
        sortKey = parsedPrice.value
      }
    }
  }

  return { reasons, sortKey }
}

/**
 * Compares discrete LP quotes for a single RFQ request at timestamp `nowMs`.
 * Buy side ranks lower price / lower spread first; sell side ranks higher price / higher spread first.
 * Tie-breakers: earlier receivedAtMs, then lexicographic quoteId for determinism.
 */
export function compareRfqQuotes(
  request: RfqRequest,
  quotes: readonly RfqQuote[],
  nowMs: EpochMs,
): RfqQuoteComparisonResult {
  const reqQty = parseDecimal(request.requestedQty, 'requestedQty')
  if (!reqQty.ok) {
    return {
      comparable: false,
      evaluatedAtMs: nowMs,
      bestQuote: null,
      eligibleRanked: [],
      ineligible: quotes.map((q) => ({
        quoteId: q.quoteId,
        quoteVersion: q.quoteVersion,
        lpId: q.lpId,
        status: q.status,
        reasons: ['insufficient_qty'],
      })),
      summaryReason: 'Requested quantity is invalid',
    }
  }

  const eligibleEntries: { readonly quote: RfqQuote; readonly sortKey: ScaledDecimal8 }[] = []
  const ineligible: RejectedRfqQuote[] = []

  for (const quote of quotes) {
    const check = evaluateSingleQuote(request, quote, reqQty.value, nowMs)
    if (check.reasons.length > 0 || check.sortKey === null) {
      ineligible.push({
        quoteId: quote.quoteId,
        quoteVersion: quote.quoteVersion,
        lpId: quote.lpId,
        status: quote.status,
        reasons: check.reasons.length > 0 ? check.reasons : ['missing_comparable_price'],
      })
    } else {
      eligibleEntries.push({ quote, sortKey: check.sortKey })
    }
  }

  eligibleEntries.sort((a, b) => {
    const cmp = compareDecimal(a.sortKey, b.sortKey)
    if (cmp !== 0) {
      return request.side === 'buy' ? cmp : -cmp
    }
    const timeDiff = Number(a.quote.receivedAtMs) - Number(b.quote.receivedAtMs)
    if (timeDiff !== 0) {
      return timeDiff
    }
    return String(a.quote.quoteId).localeCompare(String(b.quote.quoteId))
  })

  const metricKind: 'net_price' | 'signed_spread_bps' =
    request.quoteMode === 'spread_to_fix' ? 'signed_spread_bps' : 'net_price'

  const eligibleRanked: RankedRfqQuote[] = eligibleEntries.map((entry, idx) => ({
    rank: idx + 1,
    quote: entry.quote,
    comparableMetric:
      metricKind === 'signed_spread_bps'
        ? (entry.quote.signedSpreadBps ?? '0')
        : (entry.quote.netPrice ?? '0'),
    comparableMetricKind: metricKind,
    remainingTtlMs: Math.max(0, Number(entry.quote.expiresAtMs) - Number(nowMs)),
    feeAmount: entry.quote.feeAmount,
    feeCurrency: entry.quote.feeCurrency,
  }))

  const bestQuote = eligibleRanked[0] ?? null
  return {
    comparable: bestQuote !== null,
    evaluatedAtMs: nowMs,
    bestQuote,
    eligibleRanked,
    ineligible,
    summaryReason:
      bestQuote === null ? 'No comparable executable LP quote satisfies all request terms' : null,
  }
}
