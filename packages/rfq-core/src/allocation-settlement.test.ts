// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  asAccountId,
  asAllocationId,
  asEpochMs,
  asLpId,
  asReceiptId,
  asRfqQuoteId,
  asRfqRequestId,
  asSettlementId,
  asSymbolId,
  unwrapOr,
  type AccountId,
  type AllocationId,
  type EpochMs,
  type LpId,
  type ReceiptId,
  type RfqQuoteId,
  type RfqRequestId,
  type SettlementId,
  type SymbolId,
} from '@katanaview/domain-primitives'
import {
  addDecimal,
  allocateRfqReceipt,
  applySettlementUpdate,
  buildReceiptIdempotencyKey,
  formatDecimal,
  parseDecimal,
  summarizeCounterpartyCredit,
  toLedgerCashflowEntries,
  type AllocationTarget,
  type RfqExecutionReceipt,
  type SettlementRecord,
} from './index.ts'

const reqId = (v: string): RfqRequestId => unwrapOr(asRfqRequestId(v), v as RfqRequestId)
const quoteId = (v: string): RfqQuoteId => unwrapOr(asRfqQuoteId(v), v as RfqQuoteId)
const lpId = (v: string): LpId => unwrapOr(asLpId(v), v as LpId)
const acctId = (v: string): AccountId => unwrapOr(asAccountId(v), v as AccountId)
const symId = (v: string): SymbolId => unwrapOr(asSymbolId(v), v as SymbolId)
const rcptId = (v: string): ReceiptId => unwrapOr(asReceiptId(v), v as ReceiptId)
const allocId = (v: string): AllocationId => unwrapOr(asAllocationId(v), v as AllocationId)
const stlId = (v: string): SettlementId => unwrapOr(asSettlementId(v), v as SettlementId)
const ms = (v: number): EpochMs => unwrapOr(asEpochMs(v), v as EpochMs)

describe('Milestone B — #2025 allocation conservation & #2030 settlement cashflow ledger', () => {
  const receipt: RfqExecutionReceipt = {
    protocolKind: 'otc_rfq',
    receiptId: rcptId('rcpt-alloc-1'),
    idempotencyKey: buildReceiptIdempotencyKey(reqId('rfq-alloc-1'), quoteId('q-alloc-1'), 1, 1),
    receiptSeq: 1,
    requestId: reqId('rfq-alloc-1'),
    quoteId: quoteId('q-alloc-1'),
    quoteVersion: 1,
    lpId: lpId('lp-prime'),
    accountId: acctId('acct-master'),
    receivedAtMs: ms(1_700_000_010_000),
    executedAtMs: ms(1_700_000_010_000),
    settlementStatus: 'unsettled',
    overallStatus: 'confirmed',
    legs: [
      {
        legId: 'leg-1',
        instrument: symId('BTC-USD.OTC'),
        side: 'buy',
        requestedQty: '10',
        filledQty: '10',
        unfilledQty: '0',
        unit: 'BTC',
        quoteCurrency: 'USD',
        fillPrice: '100000',
        feeAmount: '100',
        feeCurrency: 'USD',
        status: 'filled',
        settlementStatus: 'unsettled',
        venueRef: 'prime-fill-1',
      },
    ],
  }

  it('isolates unallocated fill portion under unattributed rather than forcing onto first strategy (#2025)', () => {
    const targets: readonly AllocationTarget[] = [
      { allocationId: allocId('al-1'), accountId: acctId('sub-a'), strategyId: 'strat-a', weightBps: 6000 },
      { allocationId: allocId('al-2'), accountId: acctId('sub-b'), strategyId: 'strat-b', weightBps: 2500 },
    ]
    const res = allocateRfqReceipt(receipt, targets)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.value.hasUnattributedResidual).toBe(true)
    expect(res.value.unattributedSlices).toHaveLength(1)
    expect(res.value.unattributedSlices[0]?.allocatedQty).toBe('1.5')
    expect(res.value.unattributedSlices[0]?.allocatedFee).toBe('15')
  })

  it('property: allocated quantities always sum exactly to confirmed filled quantity', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5000 }),
        fc.integer({ min: 1, max: 5000 }),
        (w1, w2) => {
          const targets: readonly AllocationTarget[] = [
            { allocationId: allocId('al-a'), accountId: acctId('sub-a'), strategyId: 's1', weightBps: w1 },
            { allocationId: allocId('al-b'), accountId: acctId('sub-b'), strategyId: 's2', weightBps: w2 },
          ]
          const res = allocateRfqReceipt(receipt, targets)
          expect(res.ok).toBe(true)
          if (!res.ok) return
          const zero = parseDecimal('0', 'z')
          if (!zero.ok) return
          let sum = zero.value
          for (const sl of res.value.slices) {
            const q = parseDecimal(sl.allocatedQty, 'q')
            if (q.ok) sum = addDecimal(sum, q.value)
          }
          expect(formatDecimal(sum)).toBe('10')
        },
      ),
      { numRuns: 50 },
    )
  })

  it('tracks non-custodial counterparty credit and projects settled records into #2030 ledger cashflows', () => {
    const initial: SettlementRecord = {
      settlementId: stlId('stl-2030'),
      receiptId: receipt.receiptId,
      requestId: receipt.requestId,
      lpId: receipt.lpId,
      accountId: receipt.accountId,
      currency: 'USD',
      grossNotional: '1000000',
      feeAmount: '100',
      fundingAdjustment: '-25',
      status: 'unsettled',
      updatedAtMs: ms(1_700_000_010_000),
      custodianRef: null,
    }
    const openCredit = summarizeCounterpartyCredit([initial])
    expect(openCredit).toHaveLength(1)
    expect(openCredit[0]?.unsettledNotional).toBe('1000000')

    const instructed = applySettlementUpdate(initial, 'instructed', ms(1_700_000_020_000), 'cust-ref-1')
    expect(instructed.ok).toBe(true)
    if (!instructed.ok) return
    const settled = applySettlementUpdate(instructed.value, 'settled', ms(1_700_000_030_000))
    expect(settled.ok).toBe(true)
    if (!settled.ok) return

    expect(summarizeCounterpartyCredit([settled.value])).toHaveLength(0)
    const cashflows = toLedgerCashflowEntries([settled.value])
    expect(cashflows).toHaveLength(3)
    expect(cashflows.map((c) => c.kind)).toEqual(['otc_settlement', 'fee_adjustment', 'funding'])
  })
})
