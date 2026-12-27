// SPDX-License-Identifier: AGPL-3.0-only
// Post-trade RFQ portfolio allocation (#2025) and non-custodial counterparty settlement
// + ledger cashflow projection (#2030, #1992, Talos Treasury & Settlement).
// Hard invariants:
// 1. sum(allocatedQty) + unattributedQty == confirmedFilledQty (exact conservation).
// 2. Unallocated or unowned fills are isolated under explicit 'unattributed' — never force-assigned.
// 3. Settlement tracking is strictly non-custodial (observational ledger state, never moves funds).

import {
  DECIMAL8_SCALE,
  err,
  ok,
  tradingError,
  type AccountId,
  type AllocationId,
  type EpochMs,
  type LpId,
  type ReceiptId,
  type Result,
  type RfqRequestId,
  type ScaledDecimal8,
  type SettlementId,
  type TradingError,
} from '@katanaview/domain-primitives'
import {
  addDecimal,
  compareDecimal,
  divRoundHalfEven,
  formatDecimal,
  parseDecimal,
  subDecimal,
} from './decimal-math.ts'
import type {
  AllocationTarget,
  RfqExecutionReceipt,
  RfqSettlementStatus,
  SettlementRecord,
} from './types.ts'

const TOTAL_WEIGHT_BPS: bigint = 10_000n

export interface AllocatedLegSlice {
  readonly allocationId: AllocationId | 'unattributed'
  readonly accountId: AccountId | null
  readonly strategyId: string | 'unattributed'
  readonly legId: string
  readonly instrument: string
  readonly allocatedQty: string
  readonly allocatedFee: string
  readonly feeCurrency: string
  readonly weightBps: number
}

export interface RfqAllocationResult {
  readonly receiptId: ReceiptId
  readonly requestId: RfqRequestId
  readonly slices: readonly AllocatedLegSlice[]
  readonly unattributedSlices: readonly AllocatedLegSlice[]
  readonly totalWeightBpsAssigned: number
  readonly hasUnattributedResidual: boolean
}

export interface CounterpartyCreditExposure {
  readonly lpId: LpId
  readonly currency: string
  readonly unsettledNotional: string
  readonly pendingFeeAmount: string
  readonly openSettlementCount: number
  readonly disputedCount: number
}

export interface RfqLedgerCashflowProjection {
  readonly kind: 'otc_settlement' | 'fee_adjustment' | 'funding'
  readonly settlementId: SettlementId
  readonly receiptId: ReceiptId
  readonly requestId: RfqRequestId
  readonly accountId: AccountId
  readonly lpId: LpId
  readonly currency: string
  readonly amount: string
  readonly atMs: EpochMs
}

function scaleByBps(value: ScaledDecimal8, weightBps: number): ScaledDecimal8 {
  const num = (value as bigint) * BigInt(weightBps)
  return divRoundHalfEven(num, TOTAL_WEIGHT_BPS) as ScaledDecimal8
}

/**
 * Allocates confirmed RFQ receipt legs across sub-account/strategy targets by weightBps.
 * If target weights sum to < 10,000 bps (or targets are empty), the remainder is explicitly
 * placed in `unattributed` per #2025 invariant (never assigned to the first strategy).
 * Rejects invalid weights summing above 10,000 bps.
 */
export function allocateRfqReceipt(
  receipt: RfqExecutionReceipt,
  targets: readonly AllocationTarget[],
): Result<RfqAllocationResult, TradingError> {
  let totalWeight = 0
  for (const t of targets) {
    if (!Number.isInteger(t.weightBps) || t.weightBps < 0 || t.weightBps > 10_000) {
      return err(tradingError('INVALID_QTY', 'Allocation weightBps must be an integer in [0, 10000]', 'weightBps'))
    }
    totalWeight += t.weightBps
  }
  if (totalWeight > 10_000) {
    return err(tradingError('INVALID_QTY', `Allocation weights sum to ${totalWeight} bps (> 10000)`, 'targets'))
  }

  const zero = parseDecimal('0', 'zero')
  const zeroDec = zero.ok ? zero.value : (0n as ScaledDecimal8)
  const slices: AllocatedLegSlice[] = []
  const unattributedSlices: AllocatedLegSlice[] = []

  for (const leg of receipt.legs) {
    if (leg.status !== 'filled' && leg.status !== 'partial') {
      continue
    }
    const qtyRes = parseDecimal(leg.filledQty, 'filledQty')
    const feeRes = parseDecimal(leg.feeAmount, 'feeAmount')
    if (!qtyRes.ok || !feeRes.ok) {
      return err(tradingError('INVALID_QTY', `Malformed fill/fee decimal on leg ${leg.legId}`, 'legs'))
    }

    let allocatedQtyAcc = zeroDec
    let allocatedFeeAcc = zeroDec

    for (let i = 0; i < targets.length; i += 1) {
      const target = targets[i]
      if (!target || target.weightBps === 0) continue
      const isLastFull = i === targets.length - 1 && totalWeight === 10_000
      const sliceQty = isLastFull
        ? subDecimal(qtyRes.value, allocatedQtyAcc)
        : scaleByBps(qtyRes.value, target.weightBps)
      const sliceFee = isLastFull
        ? subDecimal(feeRes.value, allocatedFeeAcc)
        : scaleByBps(feeRes.value, target.weightBps)
      allocatedQtyAcc = addDecimal(allocatedQtyAcc, sliceQty)
      allocatedFeeAcc = addDecimal(allocatedFeeAcc, sliceFee)

      slices.push({
        allocationId: target.allocationId,
        accountId: target.accountId,
        strategyId: target.strategyId,
        legId: leg.legId,
        instrument: String(leg.instrument),
        allocatedQty: formatDecimal(sliceQty),
        allocatedFee: formatDecimal(sliceFee),
        feeCurrency: leg.feeCurrency,
        weightBps: target.weightBps,
      })
    }

    const remQty = subDecimal(qtyRes.value, allocatedQtyAcc)
    const remFee = subDecimal(feeRes.value, allocatedFeeAcc)
    if (compareDecimal(remQty, zeroDec) > 0 || compareDecimal(remFee, zeroDec) > 0) {
      const remSlice: AllocatedLegSlice = {
        allocationId: 'unattributed',
        accountId: null,
        strategyId: 'unattributed',
        legId: leg.legId,
        instrument: String(leg.instrument),
        allocatedQty: formatDecimal(remQty),
        allocatedFee: formatDecimal(remFee),
        feeCurrency: leg.feeCurrency,
        weightBps: 10_000 - totalWeight,
      }
      slices.push(remSlice)
      unattributedSlices.push(remSlice)
    }
  }

  return ok({
    receiptId: receipt.receiptId,
    requestId: receipt.requestId,
    slices,
    unattributedSlices,
    totalWeightBpsAssigned: totalWeight,
    hasUnattributedResidual: unattributedSlices.length > 0,
  })
}

const VALID_SETTLEMENT_TRANSITIONS: Readonly<Record<RfqSettlementStatus, readonly RfqSettlementStatus[]>> = {
  unknown: ['unsettled', 'instructed', 'partially_settled', 'settled', 'disputed', 'failed'],
  unsettled: ['instructed', 'partially_settled', 'settled', 'disputed', 'failed'],
  instructed: ['partially_settled', 'settled', 'disputed', 'failed'],
  partially_settled: ['partially_settled', 'settled', 'disputed', 'failed'],
  disputed: ['instructed', 'partially_settled', 'settled', 'failed'],
  settled: ['settled'],
  failed: ['instructed', 'failed'],
}

export function applySettlementUpdate(
  record: SettlementRecord,
  nextStatus: RfqSettlementStatus,
  updatedAtMs: EpochMs,
  custodianRef?: string | null,
): Result<SettlementRecord, TradingError> {
  const allowed = VALID_SETTLEMENT_TRANSITIONS[record.status]
  if (!allowed.includes(nextStatus)) {
    return err(
      tradingError(
        'STALE_SEQUENCE',
        `Invalid settlement transition from ${record.status} to ${nextStatus}`,
        'status',
      ),
    )
  }
  return ok({
    ...record,
    status: nextStatus,
    updatedAtMs,
    custodianRef: custodianRef !== undefined ? custodianRef : record.custodianRef,
  })
}

/**
 * Aggregates unsettled OTC counterparty credit exposure per (lpId, currency).
 */
export function summarizeCounterpartyCredit(
  records: readonly SettlementRecord[],
): readonly CounterpartyCreditExposure[] {
  const zero = (0n as ScaledDecimal8)
  const buckets = new Map<
    string,
    {
      readonly lpId: LpId
      readonly currency: string
      unsettled: ScaledDecimal8
      fees: ScaledDecimal8
      openCount: number
      disputedCount: number
    }
  >()

  for (const r of records) {
    if (r.status === 'settled' || r.status === 'failed') continue
    const key = `${r.lpId}::${r.currency}`
    const existing = buckets.get(key) ?? {
      lpId: r.lpId,
      currency: r.currency,
      unsettled: zero,
      fees: zero,
      openCount: 0,
      disputedCount: 0,
    }
    const notional = parseDecimal(r.grossNotional, 'grossNotional')
    const fee = parseDecimal(r.feeAmount, 'feeAmount')
    if (notional.ok) existing.unsettled = addDecimal(existing.unsettled, notional.value)
    if (fee.ok) existing.fees = addDecimal(existing.fees, fee.value)
    existing.openCount += 1
    if (r.status === 'disputed') existing.disputedCount += 1
    buckets.set(key, existing)
  }

  return Array.from(buckets.values()).map((b) => ({
    lpId: b.lpId,
    currency: b.currency,
    unsettledNotional: formatDecimal(b.unsettled),
    pendingFeeAmount: formatDecimal(b.fees),
    openSettlementCount: b.openCount,
    disputedCount: b.disputedCount,
  }))
}

/**
 * Projects settled OTC settlement records into ledger cashflow items (#2030, #1992).
 */
export function toLedgerCashflowEntries(
  records: readonly SettlementRecord[],
): readonly RfqLedgerCashflowProjection[] {
  const out: RfqLedgerCashflowProjection[] = []
  const zero = 0n

  for (const r of records) {
    if (r.status !== 'settled') continue
    out.push({
      kind: 'otc_settlement',
      settlementId: r.settlementId,
      receiptId: r.receiptId,
      requestId: r.requestId,
      accountId: r.accountId,
      lpId: r.lpId,
      currency: r.currency,
      amount: r.grossNotional,
      atMs: r.updatedAtMs,
    })

    const feeDec = parseDecimal(r.feeAmount, 'feeAmount')
    if (feeDec.ok && (feeDec.value as bigint) !== zero) {
      out.push({
        kind: 'fee_adjustment',
        settlementId: r.settlementId,
        receiptId: r.receiptId,
        requestId: r.requestId,
        accountId: r.accountId,
        lpId: r.lpId,
        currency: r.currency,
        amount: formatDecimal((-(feeDec.value as bigint)) as ScaledDecimal8),
        atMs: r.updatedAtMs,
      })
    }

    const fundDec = parseDecimal(r.fundingAdjustment, 'fundingAdjustment')
    if (fundDec.ok && (fundDec.value as bigint) !== zero && DECIMAL8_SCALE > 0n) {
      out.push({
        kind: 'funding',
        settlementId: r.settlementId,
        receiptId: r.receiptId,
        requestId: r.requestId,
        accountId: r.accountId,
        lpId: r.lpId,
        currency: r.currency,
        amount: r.fundingAdjustment,
        atMs: r.updatedAtMs,
      })
    }
  }
  return out
}
