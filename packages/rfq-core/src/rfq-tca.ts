// SPDX-License-Identifier: AGPL-3.0-only
// Post-trade Institutional RFQ Transaction Cost Analysis (#2627, #1992, #2030).
// Strictly separates four cost buckets for every requestId:
//   1. Selection cost (selected quote vs. best eligible comparable LP quote + ineligible rationale)
//   2. Implementation cost (selected quote / published fixing vs. confirmed fill price)
//   3. Settled fees & funding/cashflow adjustments (never double-counted into price slippage)
//   4. Unfilled / expired opportunity cost (remains 'unknown' when market ref is missing)
// Any discrepancy between parent totals and summed leg fills emits an explicit reconcileResidual.

import type {
  EpochMs,
  LpId,
  ReceiptId,
  RfqQuoteId,
  RfqRequestId,
  ScaledDecimal8,
} from '@katanaview/domain-primitives'
import {
  addDecimal,
  compareDecimal,
  formatDecimal,
  parseDecimal,
  signedCostAmount,
  signedCostBps,
  subDecimal,
} from './decimal-math.ts'
import { compareRfqQuotes, type QuoteRejectionReason } from './quote-comparator.ts'
import { evaluateSpreadToFix } from './spread-to-fix.ts'
import type {
  FixingPublication,
  RfqExecutionReceipt,
  RfqQuote,
  RfqRequest,
  SettlementRecord,
} from './types.ts'

export interface IneligibleBetterQuoteNote {
  readonly quoteId: RfqQuoteId
  readonly lpId: LpId
  readonly quotedMetric: string | null
  readonly reasons: readonly QuoteRejectionReason[]
}

export interface RfqTcaBucketValue {
  readonly status: 'computed' | 'unknown'
  readonly bps: string | null
  readonly amount: string | null
  readonly reason: string | null
}

export interface RfqLegTcaRow {
  readonly legId: string
  readonly instrument: string
  readonly side: 'buy' | 'sell'
  readonly confirmedFilledQty: string
  readonly unfilledQty: string
  readonly selectedReferencePrice: string | null
  readonly confirmedFillPrice: string | null
  readonly implementationCost: RfqTcaBucketValue
  readonly feeAmount: string
  readonly feeCurrency: string
  readonly unfilledOpportunityCost: RfqTcaBucketValue
  readonly provenance: {
    readonly requestId: RfqRequestId
    readonly quoteId: RfqQuoteId
    readonly receiptId: ReceiptId | null
  }
}

export interface RfqTcaReconcileResidual {
  readonly kind: 'qty_mismatch' | 'fee_mismatch' | 'settlement_mismatch'
  readonly currencyOrUnit: string
  readonly expected: string
  readonly observed: string
  readonly residual: string
}

export interface RfqTcaReport {
  readonly requestId: RfqRequestId
  readonly selectedQuoteId: RfqQuoteId
  readonly selectedLpId: LpId
  readonly strategyId: string | null
  readonly evaluatedAtMs: EpochMs
  readonly comparableEligibleCount: number
  readonly selectionCost: RfqTcaBucketValue
  readonly ineligibleBetterQuotes: readonly IneligibleBetterQuoteNote[]
  readonly implementationCost: RfqTcaBucketValue
  readonly settledFeesByCurrency: Readonly<Record<string, string>>
  readonly fundingAdjustmentsByCurrency: Readonly<Record<string, string>>
  readonly unfilledOpportunityCost: RfqTcaBucketValue
  readonly legs: readonly RfqLegTcaRow[]
  readonly residuals: readonly RfqTcaReconcileResidual[]
}

export interface AnalyzeRfqTcaInput {
  readonly request: RfqRequest
  readonly quotes: readonly RfqQuote[]
  readonly selectedQuoteId: RfqQuoteId
  readonly quoteSelectionAtMs: EpochMs
  readonly evaluatedAtMs: EpochMs
  readonly receipts: readonly RfqExecutionReceipt[]
  readonly fixings?: readonly FixingPublication[]
  readonly settlements?: readonly SettlementRecord[]
  /** Optional observed market reference prices by legId for unfilled opportunity cost. */
  readonly postTradeMarketRefByLeg?: Readonly<Record<string, string>>
  /** Optional parent-reported fee total by currency to check against leg sum. */
  readonly parentReportedFeesByCurrency?: Readonly<Record<string, string>>
}

function unknownBucket(reason: string): RfqTcaBucketValue {
  return { status: 'unknown', bps: null, amount: null, reason }
}

function isBetterMetric(side: 'buy' | 'sell', candidate: ScaledDecimal8, selected: ScaledDecimal8): boolean {
  const cmp = compareDecimal(candidate, selected)
  return side === 'buy' ? cmp < 0 : cmp > 0
}

/**
 * Produces a 4-bucket post-trade TCA report for a single RFQ request without mutating quotes.
 */
export function analyzeRfqTca(input: AnalyzeRfqTcaInput): RfqTcaReport | null {
  const selectedQuote = input.quotes.find((q) => q.quoteId === input.selectedQuoteId)
  if (!selectedQuote) return null

  const cmp = compareRfqQuotes(input.request, input.quotes, input.quoteSelectionAtMs)
  const fixings = input.fixings ?? []

  // Bucket 1: Selection cost vs. best eligible comparable quote + explain better-priced ineligible LPs.
  let selectionCost: RfqTcaBucketValue = unknownBucket('no_comparable_eligible_quote')
  const ineligibleBetterQuotes: IneligibleBetterQuoteNote[] = []

  const selectedMetricRaw =
    input.request.quoteMode === 'spread_to_fix'
      ? (selectedQuote.signedSpreadBps ?? null)
      : selectedQuote.netPrice
  const selectedMetricDec =
    selectedMetricRaw !== null ? parseDecimal(selectedMetricRaw, 'selectedMetric') : null

  if (selectedMetricDec?.ok) {
    for (const rej of cmp.ineligible) {
      const q = input.quotes.find((item) => item.quoteId === rej.quoteId)
      if (!q) continue
      const candRaw = input.request.quoteMode === 'spread_to_fix' ? (q.signedSpreadBps ?? null) : q.netPrice
      if (candRaw === null) continue
      const candDec = parseDecimal(candRaw, 'candMetric')
      if (candDec.ok && isBetterMetric(input.request.side, candDec.value, selectedMetricDec.value)) {
        ineligibleBetterQuotes.push({
          quoteId: rej.quoteId,
          lpId: rej.lpId,
          quotedMetric: candRaw,
          reasons: rej.reasons,
        })
      }
    }
  }

  if (cmp.comparable && cmp.bestQuote && selectedMetricDec?.ok) {
    const bestDec = parseDecimal(cmp.bestQuote.comparableMetric, 'bestMetric')
    const qtyDec = parseDecimal(input.request.requestedQty, 'requestedQty')
    if (bestDec.ok && qtyDec.ok) {
      if (input.request.quoteMode === 'spread_to_fix') {
        const diffBps =
          input.request.side === 'buy'
            ? subDecimal(selectedMetricDec.value, bestDec.value)
            : subDecimal(bestDec.value, selectedMetricDec.value)
        selectionCost = {
          status: 'computed',
          bps: formatDecimal(diffBps),
          amount: null,
          reason:
            cmp.bestQuote.quote.quoteId === selectedQuote.quoteId
              ? 'selected_best_comparable_lp'
              : 'selected_non_best_comparable_lp',
        }
      } else {
        const bpsRes = signedCostBps(input.request.side, selectedMetricDec.value, bestDec.value)
        const amt = signedCostAmount(input.request.side, qtyDec.value, selectedMetricDec.value, bestDec.value)
        if (bpsRes.ok) {
          selectionCost = {
            status: 'computed',
            bps: formatDecimal(bpsRes.value),
            amount: formatDecimal(amt),
            reason:
              cmp.bestQuote.quote.quoteId === selectedQuote.quoteId
                ? 'selected_best_comparable_lp'
                : 'selected_non_best_comparable_lp',
          }
        }
      }
    }
  }

  // Resolve Spread-to-Fix reference price at evaluatedAtMs (never look-ahead before publishedAtMs).
  const stfEval =
    selectedQuote.quoteMode === 'spread_to_fix'
      ? evaluateSpreadToFix(selectedQuote, fixings, input.evaluatedAtMs)
      : null

  // Collect latest confirmed receipt legs by legId.
  const latestLegReceipt = new Map<string, { readonly receiptId: ReceiptId; readonly leg: RfqExecutionReceipt['legs'][number] }>()
  const sortedReceipts = [...input.receipts]
    .filter((r) => r.requestId === input.request.requestId)
    .sort((a, b) => a.receiptSeq - b.receiptSeq)
  for (const r of sortedReceipts) {
    for (const leg of r.legs) {
      latestLegReceipt.set(leg.legId, { receiptId: r.receiptId, leg })
    }
  }

  const zero = parseDecimal('0', 'zero')
  const zeroDec = zero.ok ? zero.value : (0n as ScaledDecimal8)
  const feeSums = new Map<string, ScaledDecimal8>()
  const fundingSums = new Map<string, ScaledDecimal8>()
  const legRows: RfqLegTcaRow[] = []
  let implAmtAcc = zeroDec
  let implComputableCount = 0
  let unfilledOppAcc = zeroDec
  let unfilledOppComputable = true
  let hasAnyUnfilled = false
  let singleLegImplBps: string | null = null

  for (const qLeg of selectedQuote.legs) {
    const recEntry = latestLegReceipt.get(qLeg.legId)
    const rLeg = recEntry?.leg
    const confirmedFillQty =
      rLeg && (rLeg.status === 'filled' || rLeg.status === 'partial') ? rLeg.filledQty : '0'
    const unfilledQty = rLeg ? rLeg.unfilledQty : qLeg.fillableQty
    const fillPrice =
      rLeg && (rLeg.status === 'filled' || rLeg.status === 'partial') ? rLeg.fillPrice : null

    const refPrice =
      selectedQuote.quoteMode === 'spread_to_fix'
        ? stfEval?.status === 'published'
          ? stfEval.agreedPrice
          : null
        : qLeg.price

    let legImpl: RfqTcaBucketValue
    if (selectedQuote.quoteMode === 'spread_to_fix' && stfEval?.status !== 'published') {
      legImpl = unknownBucket('fixing_not_published')
    } else if (refPrice === null || fillPrice === null) {
      legImpl = unknownBucket('missing_fill_or_reference_price')
    } else {
      const refDec = parseDecimal(refPrice, 'refPrice')
      const fillDec = parseDecimal(fillPrice, 'fillPrice')
      const qtyDec = parseDecimal(confirmedFillQty, 'filledQty')
      if (refDec.ok && fillDec.ok && qtyDec.ok) {
        const bpsRes = signedCostBps(qLeg.side, fillDec.value, refDec.value)
        const amt = signedCostAmount(qLeg.side, qtyDec.value, fillDec.value, refDec.value)
        if (bpsRes.ok) {
          implAmtAcc = addDecimal(implAmtAcc, amt)
          implComputableCount += 1
          singleLegImplBps = formatDecimal(bpsRes.value)
          legImpl = {
            status: 'computed',
            bps: formatDecimal(bpsRes.value),
            amount: formatDecimal(amt),
            reason: null,
          }
        } else {
          legImpl = unknownBucket('invalid_reference_price')
        }
      } else {
        legImpl = unknownBucket('invalid_decimal')
      }
    }

    const legFee = rLeg && (rLeg.status === 'filled' || rLeg.status === 'partial') ? rLeg.feeAmount : '0'
    const legFeeCcy = rLeg ? rLeg.feeCurrency : qLeg.feeCurrency
    const legFeeDec = parseDecimal(legFee, 'feeAmount')
    if (legFeeDec.ok) {
      const prev = feeSums.get(legFeeCcy)
      feeSums.set(legFeeCcy, prev !== undefined ? addDecimal(prev, legFeeDec.value) : legFeeDec.value)
    }

    // Bucket 4: Unfilled opportunity cost (remains unknown if market ref unavailable).
    const unfilledDec = parseDecimal(unfilledQty, 'unfilledQty')
    let legOpp: RfqTcaBucketValue = { status: 'computed', bps: '0', amount: '0', reason: 'fully_filled' }
    if (unfilledDec.ok && compareDecimal(unfilledDec.value, zeroDec) > 0) {
      hasAnyUnfilled = true
      const mktRef = input.postTradeMarketRefByLeg?.[qLeg.legId]
      if (mktRef === undefined || refPrice === null) {
        unfilledOppComputable = false
        legOpp = unknownBucket('missing_post_trade_market_reference')
      } else {
        const mktDec = parseDecimal(mktRef, 'mktRef')
        const refDec = parseDecimal(refPrice, 'refPrice')
        if (mktDec.ok && refDec.ok) {
          const oppBps = signedCostBps(qLeg.side, mktDec.value, refDec.value)
          const oppAmt = signedCostAmount(qLeg.side, unfilledDec.value, mktDec.value, refDec.value)
          if (oppBps.ok) {
            unfilledOppAcc = addDecimal(unfilledOppAcc, oppAmt)
            legOpp = {
              status: 'computed',
              bps: formatDecimal(oppBps.value),
              amount: formatDecimal(oppAmt),
              reason: 'unfilled_leg_exposure',
            }
          } else {
            unfilledOppComputable = false
            legOpp = unknownBucket('invalid_reference_price')
          }
        } else {
          unfilledOppComputable = false
          legOpp = unknownBucket('invalid_decimal')
        }
      }
    }

    legRows.push({
      legId: qLeg.legId,
      instrument: String(qLeg.instrument),
      side: qLeg.side,
      confirmedFilledQty,
      unfilledQty,
      selectedReferencePrice: refPrice,
      confirmedFillPrice: fillPrice,
      implementationCost: legImpl,
      feeAmount: legFee,
      feeCurrency: legFeeCcy,
      unfilledOpportunityCost: legOpp,
      provenance: {
        requestId: input.request.requestId,
        quoteId: selectedQuote.quoteId,
        receiptId: recEntry?.receiptId ?? null,
      },
    })
  }

  for (const s of input.settlements ?? []) {
    if (s.requestId !== input.request.requestId) continue
    const fundDec = parseDecimal(s.fundingAdjustment, 'fundingAdjustment')
    if (fundDec.ok) {
      const prev = fundingSums.get(s.currency)
      fundingSums.set(s.currency, prev !== undefined ? addDecimal(prev, fundDec.value) : fundDec.value)
    }
  }

  const settledFeesByCurrency: Record<string, string> = {}
  for (const [ccy, val] of feeSums.entries()) {
    settledFeesByCurrency[ccy] = formatDecimal(val)
  }
  const fundingAdjustmentsByCurrency: Record<string, string> = {}
  for (const [ccy, val] of fundingSums.entries()) {
    fundingAdjustmentsByCurrency[ccy] = formatDecimal(val)
  }

  // Reconcile residuals if parent-reported fees differ from summed leg fees.
  const residuals: RfqTcaReconcileResidual[] = []
  for (const [ccy, expectedStr] of Object.entries(input.parentReportedFeesByCurrency ?? {})) {
    const expDec = parseDecimal(expectedStr, 'expectedFee')
    const obsDec = feeSums.get(ccy) ?? zeroDec
    if (expDec.ok && compareDecimal(expDec.value, obsDec) !== 0) {
      residuals.push({
        kind: 'fee_mismatch',
        currencyOrUnit: ccy,
        expected: formatDecimal(expDec.value),
        observed: formatDecimal(obsDec),
        residual: formatDecimal(subDecimal(expDec.value, obsDec)),
      })
    }
  }

  const implementationCost: RfqTcaBucketValue =
    selectedQuote.quoteMode === 'spread_to_fix' && stfEval?.status !== 'published'
      ? unknownBucket('fixing_not_published')
      : implComputableCount === 0
        ? unknownBucket('no_confirmed_fills')
        : {
            status: 'computed',
            bps: legRows.length === 1 ? singleLegImplBps : null,
            amount: formatDecimal(implAmtAcc),
            reason: implComputableCount < legRows.length ? 'partial_leg_implementation' : null,
          }

  const unfilledOpportunityCost: RfqTcaBucketValue = !hasAnyUnfilled
    ? { status: 'computed', bps: '0', amount: '0', reason: 'fully_filled' }
    : unfilledOppComputable
      ? { status: 'computed', bps: null, amount: formatDecimal(unfilledOppAcc), reason: 'unfilled_opportunity_cost' }
      : unknownBucket('missing_post_trade_market_reference')

  return {
    requestId: input.request.requestId,
    selectedQuoteId: selectedQuote.quoteId,
    selectedLpId: selectedQuote.lpId,
    strategyId: input.request.strategyId ?? null,
    evaluatedAtMs: input.evaluatedAtMs,
    comparableEligibleCount: cmp.eligibleRanked.length,
    selectionCost,
    ineligibleBetterQuotes,
    implementationCost,
    settledFeesByCurrency,
    fundingAdjustmentsByCurrency,
    unfilledOpportunityCost,
    legs: legRows,
    residuals,
  }
}
