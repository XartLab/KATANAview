// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  asAccountId,
  asBenchmarkId,
  asEpochMs,
  asLpId,
  asReceiptId,
  asRfqQuoteId,
  asRfqRequestId,
  asSettlementId,
  asSymbolId,
  unwrapOr,
  type AccountId,
  type BenchmarkId,
  type EpochMs,
  type LpId,
  type ReceiptId,
  type RfqQuoteId,
  type RfqRequestId,
  type SettlementId,
  type SymbolId,
} from '@katanaview/domain-primitives'
import {
  analyzeRfqTca,
  buildReceiptIdempotencyKey,
  type FixingPublication,
  type RfqExecutionReceipt,
  type RfqQuote,
  type RfqRequest,
  type SettlementRecord,
  type SpreadToFixSpec,
} from './index.ts'

const reqId = (v: string): RfqRequestId => unwrapOr(asRfqRequestId(v), v as RfqRequestId)
const quoteId = (v: string): RfqQuoteId => unwrapOr(asRfqQuoteId(v), v as RfqQuoteId)
const lpId = (v: string): LpId => unwrapOr(asLpId(v), v as LpId)
const acctId = (v: string): AccountId => unwrapOr(asAccountId(v), v as AccountId)
const symId = (v: string): SymbolId => unwrapOr(asSymbolId(v), v as SymbolId)
const benchId = (v: string): BenchmarkId => unwrapOr(asBenchmarkId(v), v as BenchmarkId)
const rcptId = (v: string): ReceiptId => unwrapOr(asReceiptId(v), v as ReceiptId)
const stlId = (v: string): SettlementId => unwrapOr(asSettlementId(v), v as SettlementId)
const ms = (v: number): EpochMs => unwrapOr(asEpochMs(v), v as EpochMs)

describe('Milestone B — #2627 4-bucket RFQ TCA decomposition', () => {
  it('explains why LP B was selected over better-priced insufficient-qty LP A and preserves negative price improvement sign', () => {
    const req: RfqRequest = {
      protocolKind: 'otc_rfq',
      requestId: reqId('rfq-tca-1'),
      accountId: acctId('acct-1'),
      providerId: 'prov-1',
      productKind: 'spot',
      quoteMode: 'firm_price',
      side: 'buy',
      unit: 'BTC',
      quoteCurrency: 'USD',
      requestedQty: '10',
      legs: [
        {
          legId: 'leg-1',
          instrument: symId('BTC-USD.OTC'),
          side: 'buy',
          requestedQty: '10',
          unit: 'BTC',
          quoteCurrency: 'USD',
        },
      ],
      targetLps: [lpId('lp-a'), lpId('lp-b')],
      createdAtMs: ms(1_700_000_000_000),
      strategyId: 'strat-macro-1',
      permissionVersion: 1,
    }

    const lpA: RfqQuote = {
      protocolKind: 'otc_rfq',
      requestId: req.requestId,
      quoteId: quoteId('q-a'),
      quoteVersion: 1,
      lpId: lpId('lp-a'),
      productKind: 'spot',
      quoteMode: 'firm_price',
      side: 'buy',
      unit: 'BTC',
      quoteCurrency: 'USD',
      fillableQty: '4',
      minQty: '1',
      netPrice: '99900',
      feeAmount: '10',
      feeCurrency: 'USD',
      legs: [
        {
          legId: 'leg-1',
          instrument: symId('BTC-USD.OTC'),
          side: 'buy',
          unit: 'BTC',
          quoteCurrency: 'USD',
          fillableQty: '4',
          minQty: '1',
          price: '99900',
          feeAmount: '10',
          feeCurrency: 'USD',
        },
      ],
      status: 'received',
      submittedAtMs: ms(1_700_000_000_100),
      receivedAtMs: ms(1_700_000_000_200),
      expiresAtMs: ms(1_700_000_020_000),
    }

    const lpB: RfqQuote = {
      ...lpA,
      quoteId: quoteId('q-b'),
      lpId: lpId('lp-b'),
      fillableQty: '10',
      netPrice: '100000',
      feeAmount: '25',
      legs: [{ ...lpA.legs[0]!, fillableQty: '10', price: '100000', feeAmount: '25' }],
    }

    // Actual fill improved by 20 USD/BTC on buy side (99980 vs 100000 => -2 bps, -200 USD)
    const receipt: RfqExecutionReceipt = {
      protocolKind: 'otc_rfq',
      receiptId: rcptId('rcpt-tca-1'),
      idempotencyKey: buildReceiptIdempotencyKey(req.requestId, lpB.quoteId, 1, 1),
      receiptSeq: 1,
      requestId: req.requestId,
      quoteId: lpB.quoteId,
      quoteVersion: 1,
      lpId: lpB.lpId,
      accountId: req.accountId,
      receivedAtMs: ms(1_700_000_005_000),
      executedAtMs: ms(1_700_000_005_000),
      settlementStatus: 'settled',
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
          fillPrice: '99980',
          feeAmount: '25',
          feeCurrency: 'USD',
          status: 'filled',
          settlementStatus: 'settled',
          venueRef: 'fill-b-1',
        },
      ],
    }

    const settlement: SettlementRecord = {
      settlementId: stlId('stl-1'),
      receiptId: receipt.receiptId,
      requestId: req.requestId,
      lpId: lpB.lpId,
      accountId: req.accountId,
      currency: 'USD',
      grossNotional: '999800',
      feeAmount: '25',
      fundingAdjustment: '-12.5',
      status: 'settled',
      updatedAtMs: ms(1_700_000_050_000),
      custodianRef: 'cust-001',
    }

    const report = analyzeRfqTca({
      request: req,
      quotes: [lpA, lpB],
      selectedQuoteId: lpB.quoteId,
      quoteSelectionAtMs: ms(1_700_000_002_000),
      evaluatedAtMs: ms(1_700_000_060_000),
      receipts: [receipt],
      settlements: [settlement],
      parentReportedFeesByCurrency: { USD: '30' },
    })

    expect(report).not.toBeNull()
    expect(report?.selectionCost.status).toBe('computed')
    expect(report?.selectionCost.bps).toBe('0')
    expect(report?.ineligibleBetterQuotes).toHaveLength(1)
    expect(report?.ineligibleBetterQuotes[0]?.lpId).toBe(lpId('lp-a'))
    expect(report?.ineligibleBetterQuotes[0]?.reasons).toContain('insufficient_qty')
    expect(report?.implementationCost.bps).toBe('-2')
    expect(report?.implementationCost.amount).toBe('-200')
    expect(report?.settledFeesByCurrency['USD']).toBe('25')
    expect(report?.fundingAdjustmentsByCurrency['USD']).toBe('-12.5')
    expect(report?.residuals).toHaveLength(1)
    expect(report?.residuals[0]?.residual).toBe('5')
  })

  it('keeps Spread-to-Fix implementation cost unknown prior to fixing publication and computes after publication', () => {
    const fixSpec: SpreadToFixSpec = {
      benchmarkId: benchId('CF-BRR'),
      benchmarkSource: 'CF Benchmarks',
      fixingWindowStartMs: ms(1_700_000_000_000),
      fixingWindowEndMs: ms(1_700_000_060_000),
      expectedPublishAtMs: ms(1_700_000_065_000),
      spreadUnit: 'bps',
      formula: 'fix_times_one_plus_signed_bps',
    }
    const req: RfqRequest = {
      protocolKind: 'otc_rfq',
      requestId: reqId('rfq-stf-tca'),
      accountId: acctId('acct-1'),
      providerId: 'prov-1',
      productKind: 'spot',
      quoteMode: 'spread_to_fix',
      side: 'buy',
      unit: 'UNIT',
      quoteCurrency: 'USD',
      requestedQty: '100',
      legs: [
        {
          legId: 'leg-1',
          instrument: symId('BTC-USD.OTC'),
          side: 'buy',
          requestedQty: '100',
          unit: 'UNIT',
          quoteCurrency: 'USD',
          spreadToFix: fixSpec,
        },
      ],
      targetLps: [lpId('lp-1')],
      createdAtMs: ms(1_700_000_000_000),
      permissionVersion: 1,
      spreadToFix: fixSpec,
    }
    const q: RfqQuote = {
      protocolKind: 'otc_rfq',
      requestId: req.requestId,
      quoteId: quoteId('q-stf-tca'),
      quoteVersion: 1,
      lpId: lpId('lp-1'),
      productKind: 'spot',
      quoteMode: 'spread_to_fix',
      side: 'buy',
      unit: 'UNIT',
      quoteCurrency: 'USD',
      fillableQty: '100',
      minQty: '1',
      netPrice: null,
      signedSpreadBps: '12',
      feeAmount: '5',
      feeCurrency: 'USD',
      legs: [
        {
          legId: 'leg-1',
          instrument: symId('BTC-USD.OTC'),
          side: 'buy',
          unit: 'UNIT',
          quoteCurrency: 'USD',
          fillableQty: '100',
          minQty: '1',
          price: null,
          spreadBps: '12',
          feeAmount: '5',
          feeCurrency: 'USD',
        },
      ],
      status: 'received',
      submittedAtMs: ms(1_700_000_001_000),
      receivedAtMs: ms(1_700_000_001_200),
      expiresAtMs: ms(1_700_000_020_000),
      spreadToFix: fixSpec,
    }
    const pub: FixingPublication = {
      benchmarkId: benchId('CF-BRR'),
      fixingWindowStartMs: ms(1_700_000_000_000),
      fixingWindowEndMs: ms(1_700_000_060_000),
      publishedAtMs: ms(1_700_000_065_000),
      fixValue: '100',
      revision: 1,
    }
    const receipt: RfqExecutionReceipt = {
      protocolKind: 'otc_rfq',
      receiptId: rcptId('r-stf-1'),
      idempotencyKey: buildReceiptIdempotencyKey(req.requestId, q.quoteId, 1, 1),
      receiptSeq: 1,
      requestId: req.requestId,
      quoteId: q.quoteId,
      quoteVersion: 1,
      lpId: q.lpId,
      accountId: req.accountId,
      receivedAtMs: ms(1_700_000_066_000),
      executedAtMs: ms(1_700_000_066_000),
      settlementStatus: 'unsettled',
      overallStatus: 'confirmed',
      legs: [
        {
          legId: 'leg-1',
          instrument: symId('BTC-USD.OTC'),
          side: 'buy',
          requestedQty: '100',
          filledQty: '100',
          unfilledQty: '0',
          unit: 'UNIT',
          quoteCurrency: 'USD',
          fillPrice: '100.12',
          feeAmount: '5',
          feeCurrency: 'USD',
          status: 'filled',
          settlementStatus: 'unsettled',
          venueRef: 'stf-fill',
        },
      ],
    }

    const pre = analyzeRfqTca({
      request: req,
      quotes: [q],
      selectedQuoteId: q.quoteId,
      quoteSelectionAtMs: ms(1_700_000_005_000),
      evaluatedAtMs: ms(1_700_000_030_000),
      receipts: [receipt],
      fixings: [pub],
    })
    expect(pre?.implementationCost.status).toBe('unknown')
    expect(pre?.implementationCost.reason).toBe('fixing_not_published')

    const post = analyzeRfqTca({
      request: req,
      quotes: [q],
      selectedQuoteId: q.quoteId,
      quoteSelectionAtMs: ms(1_700_000_005_000),
      evaluatedAtMs: ms(1_700_000_070_000),
      receipts: [receipt],
      fixings: [pub],
    })
    expect(post?.implementationCost.status).toBe('computed')
    expect(post?.implementationCost.bps).toBe('0')
    expect(post?.implementationCost.amount).toBe('0')
  })
})
