// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  asAccountId,
  asBenchmarkId,
  asEpochMs,
  asLpId,
  asRfqQuoteId,
  asRfqRequestId,
  asSymbolId,
  unwrapOr,
  type AccountId,
  type BenchmarkId,
  type EpochMs,
  type LpId,
  type RfqQuoteId,
  type RfqRequestId,
  type SymbolId,
} from '@katanaview/domain-primitives'
import {
  compareRfqQuotes,
  evaluateBasketFixing,
  evaluateSpreadToFix,
  parseProviderCapabilities,
  type FixingPublication,
  type RfqQuote,
  type RfqRequest,
  type SpreadToFixSpec,
} from './index.ts'

const reqId = (v: string): RfqRequestId => unwrapOr(asRfqRequestId(v), v as RfqRequestId)
const quoteId = (v: string): RfqQuoteId => unwrapOr(asRfqQuoteId(v), v as RfqQuoteId)
const lpId = (v: string): LpId => unwrapOr(asLpId(v), v as LpId)
const acctId = (v: string): AccountId => unwrapOr(asAccountId(v), v as AccountId)
const symId = (v: string): SymbolId => unwrapOr(asSymbolId(v), v as SymbolId)
const benchId = (v: string): BenchmarkId => unwrapOr(asBenchmarkId(v), v as BenchmarkId)
const ms = (v: number): EpochMs => unwrapOr(asEpochMs(v), v as EpochMs)

describe('Milestone A — #2629 multi-LP quote comparability & expiry', () => {
  const baseRequest: RfqRequest = {
    protocolKind: 'otc_rfq',
    requestId: reqId('rfq-2629-01'),
    accountId: acctId('acct-inst-01'),
    providerId: 'lp-network-ref',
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
    targetLps: [lpId('lp-alpha'), lpId('lp-beta'), lpId('lp-gamma')],
    createdAtMs: ms(1_700_000_000_000),
    permissionVersion: 3,
  }

  it('selects only the valid full-size LP quote and preserves rejection reasons for expired and partial LPs', () => {
    const now = ms(1_700_000_005_000)
    const quotes: readonly RfqQuote[] = [
      {
        protocolKind: 'otc_rfq',
        requestId: baseRequest.requestId,
        quoteId: quoteId('q-alpha-expired'),
        quoteVersion: 1,
        lpId: lpId('lp-alpha'),
        productKind: 'spot',
        quoteMode: 'firm_price',
        side: 'buy',
        unit: 'BTC',
        quoteCurrency: 'USD',
        fillableQty: '10',
        minQty: '1',
        netPrice: '99800',
        feeAmount: '5',
        feeCurrency: 'USD',
        legs: [
          {
            legId: 'leg-1',
            instrument: symId('BTC-USD.OTC'),
            side: 'buy',
            unit: 'BTC',
            quoteCurrency: 'USD',
            fillableQty: '10',
            minQty: '1',
            price: '99800',
            feeAmount: '5',
            feeCurrency: 'USD',
          },
        ],
        status: 'received',
        submittedAtMs: ms(1_700_000_000_100),
        receivedAtMs: ms(1_700_000_000_200),
        expiresAtMs: ms(1_700_000_004_000),
      },
      {
        protocolKind: 'otc_rfq',
        requestId: baseRequest.requestId,
        quoteId: quoteId('q-beta-partial'),
        quoteVersion: 1,
        lpId: lpId('lp-beta'),
        productKind: 'spot',
        quoteMode: 'firm_price',
        side: 'buy',
        unit: 'BTC',
        quoteCurrency: 'USD',
        fillableQty: '6',
        minQty: '1',
        netPrice: '99900',
        feeAmount: '5',
        feeCurrency: 'USD',
        legs: [
          {
            legId: 'leg-1',
            instrument: symId('BTC-USD.OTC'),
            side: 'buy',
            unit: 'BTC',
            quoteCurrency: 'USD',
            fillableQty: '6',
            minQty: '1',
            price: '99900',
            feeAmount: '5',
            feeCurrency: 'USD',
          },
        ],
        status: 'received',
        submittedAtMs: ms(1_700_000_000_100),
        receivedAtMs: ms(1_700_000_000_250),
        expiresAtMs: ms(1_700_000_015_000),
      },
      {
        protocolKind: 'otc_rfq',
        requestId: baseRequest.requestId,
        quoteId: quoteId('q-gamma-valid'),
        quoteVersion: 1,
        lpId: lpId('lp-gamma'),
        productKind: 'spot',
        quoteMode: 'firm_price',
        side: 'buy',
        unit: 'BTC',
        quoteCurrency: 'USD',
        fillableQty: '10',
        minQty: '1',
        netPrice: '100050',
        feeAmount: '8',
        feeCurrency: 'USD',
        legs: [
          {
            legId: 'leg-1',
            instrument: symId('BTC-USD.OTC'),
            side: 'buy',
            unit: 'BTC',
            quoteCurrency: 'USD',
            fillableQty: '10',
            minQty: '1',
            price: '100050',
            feeAmount: '8',
            feeCurrency: 'USD',
          },
        ],
        status: 'received',
        submittedAtMs: ms(1_700_000_000_100),
        receivedAtMs: ms(1_700_000_000_300),
        expiresAtMs: ms(1_700_000_015_000),
      },
    ]

    const result = compareRfqQuotes(baseRequest, quotes, now)
    expect(result.comparable).toBe(true)
    expect(result.eligibleRanked).toHaveLength(1)
    expect(result.bestQuote?.quote.quoteId).toBe(quoteId('q-gamma-valid'))
    expect(result.ineligible).toHaveLength(2)
    expect(result.ineligible[0]?.reasons).toContain('expired')
    expect(result.ineligible[1]?.reasons).toContain('insufficient_qty')
  })
})

describe('Milestone A — #2629 Spread-to-Fix exact valuation and temporal replay guard', () => {
  const fixSpec: SpreadToFixSpec = {
    benchmarkId: benchId('CF-BRR-NY'),
    benchmarkSource: 'CF Benchmarks',
    fixingWindowStartMs: ms(1_700_000_000_000),
    fixingWindowEndMs: ms(1_700_000_060_000),
    expectedPublishAtMs: ms(1_700_000_065_000),
    spreadUnit: 'bps',
    formula: 'fix_times_one_plus_signed_bps',
  }

  const stfQuote: RfqQuote = {
    protocolKind: 'otc_rfq',
    requestId: reqId('rfq-stf-01'),
    quoteId: quoteId('q-stf-01'),
    quoteVersion: 1,
    lpId: lpId('lp-fix-1'),
    productKind: 'spot',
    quoteMode: 'spread_to_fix',
    side: 'buy',
    unit: 'UNIT',
    quoteCurrency: 'USD',
    fillableQty: '100',
    minQty: '1',
    netPrice: null,
    signedSpreadBps: '12',
    feeAmount: '2.5',
    feeCurrency: 'USD',
    legs: [
      {
        legId: 'leg-a',
        instrument: symId('BTC-USD.OTC'),
        side: 'buy',
        unit: 'UNIT',
        quoteCurrency: 'USD',
        fillableQty: '100',
        minQty: '1',
        price: null,
        spreadBps: '12',
        feeAmount: '2.5',
        feeCurrency: 'USD',
      },
    ],
    status: 'received',
    submittedAtMs: ms(1_700_000_001_000),
    receivedAtMs: ms(1_700_000_001_200),
    expiresAtMs: ms(1_700_000_020_000),
    spreadToFix: fixSpec,
  }

  const publication: FixingPublication = {
    benchmarkId: benchId('CF-BRR-NY'),
    fixingWindowStartMs: ms(1_700_000_000_000),
    fixingWindowEndMs: ms(1_700_000_060_000),
    publishedAtMs: ms(1_700_000_065_000),
    fixValue: '100',
    revision: 1,
  }

  it('keeps price unknown prior to fixing publication and computes 100 * (1 + 12/10000) = 100.12 after publication', () => {
    const preFix = evaluateSpreadToFix(stfQuote, [publication], ms(1_700_000_010_000))
    expect(preFix.status).toBe('unknown')
    expect(preFix.agreedPrice).toBeNull()

    const postFix = evaluateSpreadToFix(stfQuote, [publication], ms(1_700_000_070_000))
    expect(postFix.status).toBe('published')
    if (postFix.status === 'published') {
      expect(postFix.agreedPrice).toBe('100.12')
      expect(postFix.feeAmount).toBe('2.5')
    }
    expect(stfQuote.netPrice).toBeNull()
  })

  it('rejects heterogeneous benchmarks in comparison and marks basket incomplete when any leg lacks a fixing', () => {
    const otherSpec: SpreadToFixSpec = {
      ...fixSpec,
      benchmarkId: benchId('OTHER-INDEX'),
    }
    const req: RfqRequest = {
      protocolKind: 'otc_rfq',
      requestId: stfQuote.requestId,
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
          legId: 'leg-a',
          instrument: symId('BTC-USD.OTC'),
          side: 'buy',
          requestedQty: '100',
          unit: 'UNIT',
          quoteCurrency: 'USD',
          spreadToFix: otherSpec,
        },
      ],
      targetLps: [lpId('lp-fix-1')],
      createdAtMs: ms(1_700_000_000_500),
      permissionVersion: 1,
      spreadToFix: otherSpec,
    }
    const cmp = compareRfqQuotes(req, [stfQuote], ms(1_700_000_005_000))
    expect(cmp.comparable).toBe(false)
    expect(cmp.bestQuote).toBeNull()
    expect(cmp.ineligible[0]?.reasons).toContain('benchmark_mismatch')

    const basketQuote: RfqQuote = {
      ...stfQuote,
      productKind: 'multi_leg_basket',
      legs: [
        stfQuote.legs[0]!,
        {
          legId: 'leg-b',
          instrument: symId('ETH-USD.OTC'),
          side: 'buy',
          unit: 'UNIT',
          quoteCurrency: 'USD',
          fillableQty: '50',
          minQty: '1',
          price: null,
          spreadBps: '15',
          feeAmount: '1.5',
          feeCurrency: 'USD',
        },
      ],
    }
    const legSpecs = new Map<string, SpreadToFixSpec>([
      ['leg-a', fixSpec],
      ['leg-b', otherSpec],
    ])
    const basketFix = evaluateBasketFixing(basketQuote, legSpecs, [publication], ms(1_700_000_070_000))
    expect(basketFix.status).toBe('incomplete')
    expect(basketFix.totalNotionalExFees).toBeNull()
    expect(basketFix.missingLegIds).toEqual(['leg-b'])
  })

  it('validates provider capabilities schema and preserves coming_soon_unsupported markers', () => {
    const cap = parseProviderCapabilities({
      providerId: 'okx-spot-only',
      providerCategory: 'exchange',
      accountScope: 'acct-1',
      market: 'crypto',
      supportsRfq: false,
      supportsBasket: false,
      supportsSpreadToFix: false,
      supportsOptionsOtc: false,
      acceptMode: 'none',
      settlementSupported: false,
      productSupport: {
        spot: 'unavailable',
        multi_leg_basket: 'unavailable',
        options_otc: 'unavailable',
        block_otc: 'unavailable',
        prediction_market: 'unavailable',
        loan: 'coming_soon_unsupported',
        repo: 'coming_soon_unsupported',
        forward: 'coming_soon_unsupported',
      },
      permissionVersion: 1,
      unavailableReason: 'No external multi-LP RFQ provider connected',
      declaredAtMs: 1_700_000_000_000,
    })
    expect(cap.ok).toBe(true)
  })

  it('property: Spread-to-Fix strictly increases with positive spread bps for positive fixing values', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 500_000 }),
        fc.integer({ min: 1, max: 500 }),
        (fixInt, bpsInt) => {
          const q: RfqQuote = { ...stfQuote, signedSpreadBps: String(bpsInt) }
          const pub: FixingPublication = { ...publication, fixValue: String(fixInt) }
          const res = evaluateSpreadToFix(q, [pub], ms(1_700_000_070_000))
          expect(res.status).toBe('published')
          if (res.status === 'published') {
            expect(Number(res.agreedPrice)).toBeGreaterThan(fixInt)
          }
        },
      ),
      { numRuns: 50 },
    )
  })
})
