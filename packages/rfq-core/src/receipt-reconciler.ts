// SPDX-License-Identifier: AGPL-3.0-only
// Idempotent RFQ execution receipt reconciliation (#2043, #2445, #2316, #1992).
// Guarantees:
// 1. Quotes and requests NEVER count as positions; only confirmed receipt legs do.
// 2. Duplicate/out-of-order/restart receipts preserve single event identity via idempotencyKey.
// 3. Ambiguous or timed-out legs remain 'pending_verification' and NEVER auto-resubmit.
// 4. OTC options positions & Greeks sum ONLY confirmed legs; unconfirmed legs expose explicit residual status.

import type {
  BasketId,
  LpId,
  RfqQuoteId,
  RfqRequestId,
  ScaledDecimal8,
  SymbolId,
} from '@katanaview/domain-primitives'
import { addDecimal, formatDecimal, mulDecimal, parseDecimal, subDecimal } from './decimal-math.ts'
import type { RfqExecutionReceipt, RfqLegReceipt, RfqSettlementStatus } from './types.ts'

export interface ReconciledLegState {
  readonly legId: string
  readonly instrument: SymbolId
  readonly side: 'buy' | 'sell'
  readonly requestedQty: string
  readonly confirmedFilledQty: string
  readonly unfilledQty: string
  readonly unit: string
  readonly quoteCurrency: string
  readonly fillPrice: string | null
  readonly feeAmount: string
  readonly feeCurrency: string
  readonly status: RfqLegReceipt['status']
  readonly settlementStatus: RfqSettlementStatus
  readonly pendingVerification: boolean
  readonly venueRef: string | null
}

export interface ReconciledRfqBasket {
  readonly protocolKind: 'otc_rfq'
  readonly requestId: RfqRequestId
  readonly basketId: BasketId | null
  readonly quoteId: RfqQuoteId
  readonly quoteVersion: number
  readonly lpId: LpId
  readonly overallStatus: 'confirmed' | 'partial' | 'rejected' | 'expired' | 'pending_verification'
  readonly legs: readonly ReconciledLegState[]
  readonly appliedIdempotencyKeys: readonly string[]
  readonly duplicateCount: number
  readonly outOfOrderCount: number
  readonly hasUnverifiedLegs: boolean
  readonly totalConfirmedFeesByCurrency: Readonly<Record<string, string>>
}

export interface ConfirmedOtcPositionSummary {
  readonly requestId: RfqRequestId
  readonly basketId: BasketId | null
  readonly confirmedLegCount: number
  readonly pendingOrMissingLegCount: number
  readonly residualExposureStatus: 'complete' | 'pending_verification' | 'unknown'
  readonly confirmedNetDelta: string | null
  readonly confirmedFeesByCurrency: Readonly<Record<string, string>>
  readonly greeksSource: 'provider_reported' | 'exchange_reported' | 'mixed' | 'unknown'
}

export function buildReceiptIdempotencyKey(
  requestId: RfqRequestId,
  quoteId: RfqQuoteId,
  quoteVersion: number,
  receiptSeq: number,
): string {
  return `${requestId}:${quoteId}:v${quoteVersion}:seq${receiptSeq}`
}

const LEG_RANK: Readonly<Record<RfqLegReceipt['status'], number>> = {
  unknown: 0,
  acknowledged: 1,
  partial: 2,
  filled: 3,
  rejected: 3,
  expired: 3,
}

function isConfirmedLegStatus(status: RfqLegReceipt['status']): boolean {
  return status === 'filled' || status === 'partial'
}

/**
 * Reconciles a stream of RFQ execution receipts for the same requestId idempotently,
 * tolerating duplicate deliveries, out-of-order receipt sequences, and restart replays.
 */
export function reconcileRfqReceipts(receipts: readonly RfqExecutionReceipt[]): ReconciledRfqBasket | null {
  const first = receipts[0]
  if (!first) return null

  const seenKeys = new Set<string>()
  const uniqueReceipts: RfqExecutionReceipt[] = []
  let duplicateCount = 0
  let outOfOrderCount = 0
  let highestSeqSeen = -1

  for (const r of receipts) {
    if (r.requestId !== first.requestId) continue
    if (seenKeys.has(r.idempotencyKey)) {
      duplicateCount += 1
      continue
    }
    if (r.receiptSeq < highestSeqSeen) {
      outOfOrderCount += 1
    } else {
      highestSeqSeen = r.receiptSeq
    }
    seenKeys.add(r.idempotencyKey)
    uniqueReceipts.push(r)
  }

  // Sort canonically by receiptSeq ascending so out-of-order replays converge identically.
  uniqueReceipts.sort((a, b) => a.receiptSeq - b.receiptSeq)

  const legMap = new Map<string, { readonly seq: number; readonly leg: RfqLegReceipt }>()
  let latestOverall: RfqExecutionReceipt['overallStatus'] = first.overallStatus

  for (const r of uniqueReceipts) {
    latestOverall = r.overallStatus
    for (const leg of r.legs) {
      const existing = legMap.get(leg.legId)
      if (!existing) {
        legMap.set(leg.legId, { seq: r.receiptSeq, leg })
        continue
      }
      const prevRank = LEG_RANK[existing.leg.status]
      const nextRank = LEG_RANK[leg.status]
      if (nextRank >= prevRank) {
        legMap.set(leg.legId, { seq: r.receiptSeq, leg })
      }
    }
  }

  const feesAcc = new Map<string, ScaledDecimal8>()
  const reconciledLegs: ReconciledLegState[] = []
  let confirmedCount = 0
  let fullFilledCount = 0
  let terminalFailCount = 0
  let hasUnverifiedLegs = false

  for (const { leg } of legMap.values()) {
    const reqDec = parseDecimal(leg.requestedQty, 'requestedQty')
    const rawFillDec = parseDecimal(leg.filledQty, 'filledQty')
    const zeroDec = parseDecimal('0', 'zero')
    const confirmedQtyDec =
      isConfirmedLegStatus(leg.status) && rawFillDec.ok
        ? rawFillDec.value
        : zeroDec.ok
          ? zeroDec.value
          : (0n as ScaledDecimal8)
    const computedUnfilled =
      reqDec.ok ? subDecimal(reqDec.value, confirmedQtyDec) : confirmedQtyDec

    const pendingVerification = leg.status === 'unknown' || leg.status === 'acknowledged'
    if (pendingVerification) hasUnverifiedLegs = true
    if (leg.status === 'filled') {
      confirmedCount += 1
      fullFilledCount += 1
    } else if (leg.status === 'partial') {
      confirmedCount += 1
    } else if (leg.status === 'rejected' || leg.status === 'expired') {
      terminalFailCount += 1
    }

    if (isConfirmedLegStatus(leg.status)) {
      const feeDec = parseDecimal(leg.feeAmount, 'feeAmount')
      if (feeDec.ok) {
        const prev = feesAcc.get(leg.feeCurrency)
        feesAcc.set(leg.feeCurrency, prev !== undefined ? addDecimal(prev, feeDec.value) : feeDec.value)
      }
    }

    reconciledLegs.push({
      legId: leg.legId,
      instrument: leg.instrument,
      side: leg.side,
      requestedQty: leg.requestedQty,
      confirmedFilledQty: formatDecimal(confirmedQtyDec),
      unfilledQty: formatDecimal(computedUnfilled),
      unit: leg.unit,
      quoteCurrency: leg.quoteCurrency,
      fillPrice: isConfirmedLegStatus(leg.status) ? leg.fillPrice : null,
      feeAmount: isConfirmedLegStatus(leg.status) ? leg.feeAmount : '0',
      feeCurrency: leg.feeCurrency,
      status: leg.status,
      settlementStatus: leg.settlementStatus,
      pendingVerification,
      venueRef: leg.venueRef,
    })
  }

  let overallStatus: ReconciledRfqBasket['overallStatus'] = latestOverall
  if (hasUnverifiedLegs) {
    overallStatus = confirmedCount > 0 ? 'partial' : 'pending_verification'
  } else if (fullFilledCount === reconciledLegs.length && reconciledLegs.length > 0) {
    overallStatus = 'confirmed'
  } else if (confirmedCount > 0) {
    overallStatus = 'partial'
  } else if (terminalFailCount === reconciledLegs.length && reconciledLegs.length > 0) {
    overallStatus = reconciledLegs.every((l) => l.status === 'expired') ? 'expired' : 'rejected'
  }

  const totalConfirmedFeesByCurrency: Record<string, string> = {}
  for (const [ccy, val] of feesAcc.entries()) {
    totalConfirmedFeesByCurrency[ccy] = formatDecimal(val)
  }

  return {
    protocolKind: 'otc_rfq',
    requestId: first.requestId,
    basketId: first.basketId ?? null,
    quoteId: first.quoteId,
    quoteVersion: first.quoteVersion,
    lpId: first.lpId,
    overallStatus,
    legs: reconciledLegs,
    appliedIdempotencyKeys: Array.from(seenKeys),
    duplicateCount,
    outOfOrderCount,
    hasUnverifiedLegs,
    totalConfirmedFeesByCurrency,
  }
}

/**
 * Computes confirmed-only OTC options exposure and Greeks (#2043 acceptance criterion):
 * Only confirmed receipt legs contribute to position delta and fees; missing/unconfirmed legs
 * mark residualExposureStatus as 'pending_verification' or 'unknown'.
 */
export function computeConfirmedOtcPositionSummary(
  expectedLegIds: readonly string[],
  receipts: readonly RfqExecutionReceipt[],
): ConfirmedOtcPositionSummary | null {
  const reconciled = reconcileRfqReceipts(receipts)
  if (!reconciled) return null

  const latestLegById = new Map<string, RfqLegReceipt>()
  const sorted = [...receipts].sort((a, b) => a.receiptSeq - b.receiptSeq)
  for (const r of sorted) {
    for (const leg of r.legs) {
      latestLegById.set(leg.legId, leg)
    }
  }

  let confirmedLegCount = 0
  let pendingOrMissingLegCount = 0
  let deltaSum = parseDecimal('0', 'zero')
  let deltaAcc = deltaSum.ok ? deltaSum.value : (0n as ScaledDecimal8)
  let hasAnyDelta = false
  let hasUnknownGreeks = false
  const sources = new Set<'provider_reported' | 'exchange_reported' | 'unknown'>()

  for (const legId of expectedLegIds) {
    const leg = latestLegById.get(legId)
    if (!leg || !isConfirmedLegStatus(leg.status)) {
      pendingOrMissingLegCount += 1
      continue
    }
    confirmedLegCount += 1
    const opt = leg.option
    if (!opt?.greeks || opt.greeks.delta === null) {
      hasUnknownGreeks = true
      sources.add('unknown')
      continue
    }
    sources.add(opt.greeks.source)
    const d = parseDecimal(opt.greeks.delta, 'delta')
    const q = parseDecimal(leg.filledQty, 'filledQty')
    const mult = parseDecimal(opt.contractMultiplier, 'contractMultiplier')
    if (d.ok && q.ok && mult.ok) {
      const sign = parseDecimal(leg.side === 'buy' ? '1' : '-1', 'sign')
      if (sign.ok) {
        const legDelta = mulDecimal(mulDecimal(mulDecimal(d.value, q.value), mult.value), sign.value)
        deltaAcc = addDecimal(deltaAcc, legDelta)
        hasAnyDelta = true
      }
    } else {
      hasUnknownGreeks = true
    }
  }

  let greeksSource: ConfirmedOtcPositionSummary['greeksSource'] = 'unknown'
  if (sources.size === 1) {
    const only = Array.from(sources)[0]
    if (only !== undefined) greeksSource = only
  } else if (sources.size > 1) {
    greeksSource = 'mixed'
  }

  const residualExposureStatus: ConfirmedOtcPositionSummary['residualExposureStatus'] =
    pendingOrMissingLegCount === 0 && !hasUnknownGreeks
      ? 'complete'
      : reconciled.hasUnverifiedLegs || pendingOrMissingLegCount > 0
        ? 'pending_verification'
        : 'unknown'

  return {
    requestId: reconciled.requestId,
    basketId: reconciled.basketId,
    confirmedLegCount,
    pendingOrMissingLegCount,
    residualExposureStatus,
    confirmedNetDelta: hasAnyDelta ? formatDecimal(deltaAcc) : null,
    confirmedFeesByCurrency: reconciled.totalConfirmedFeesByCurrency,
    greeksSource,
  }
}
