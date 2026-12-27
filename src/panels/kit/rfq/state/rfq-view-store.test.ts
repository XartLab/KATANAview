// SPDX-License-Identifier: AGPL-3.0-only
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
import type {
  FixingPublication,
  RfqProviderCapabilities,
  RfqQuote,
  RfqRequest,
  SpreadToFixSpec,
} from '@katanaview/rfq-core'
import { createRfqViewController } from './rfq-view-store.ts'

const reqId = (v: string): RfqRequestId => unwrapOr(asRfqRequestId(v), v as RfqRequestId)
const quoteId = (v: string): RfqQuoteId => unwrapOr(asRfqQuoteId(v), v as RfqQuoteId)
const lpId = (v: string): LpId => unwrapOr(asLpId(v), v as LpId)
const acctId = (v: string): AccountId => unwrapOr(asAccountId(v), v as AccountId)
const symId = (v: string): SymbolId => unwrapOr(asSymbolId(v), v as SymbolId)
const benchId = (v: string): BenchmarkId => unwrapOr(asBenchmarkId(v), v as BenchmarkId)
const ms = (v: number): EpochMs => unwrapOr(asEpochMs(v), v as EpochMs)

describe('RfqViewController read-only store invariants (#2629, #2031)', () => {
  it('blocks authorization when provider declares supportsRfq=false and updates Spread-to-Fix only after publication', () => {
    const fixSpec: SpreadToFixSpec = {
      benchmarkId: benchId('CF-BRR-NY'),
      benchmarkSource: 'CF Benchmarks',
      fixingWindowStartMs: ms(1_700_000_000_000),
      fixingWindowEndMs: ms(1_700_000_060_000),
      expectedPublishAtMs: ms(1_700_000_065_000),
      spreadUnit: 'bps',
      formula: 'fix_times_one_plus_signed_bps',
    }
    const unavailableCap: RfqProviderCapabilities = {
      providerId: 'okx-exchange',
      providerCategory: 'exchange',
      accountScope: acctId('acct-1'),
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
      unavailableReason: 'No LP RFQ capability declared',
      declaredAtMs: ms(1_700_000_000_000),
    }
    const req: RfqRequest = {
      protocolKind: 'otc_rfq',
      requestId: reqId('rfq-ui-1'),
      accountId: acctId('acct-1'),
      providerId: 'okx-exchange',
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
    const quote: RfqQuote = {
      protocolKind: 'otc_rfq',
      requestId: req.requestId,
      quoteId: quoteId('q-ui-1'),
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
      feeAmount: '2',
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
          feeAmount: '2',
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
      benchmarkId: benchId('CF-BRR-NY'),
      fixingWindowStartMs: ms(1_700_000_000_000),
      fixingWindowEndMs: ms(1_700_000_060_000),
      publishedAtMs: ms(1_700_000_065_000),
      fixValue: '100',
      revision: 1,
    }

    const ctrl = createRfqViewController(ms(1_700_000_010_000))
    ctrl.loadSnapshot({
      capabilities: unavailableCap,
      request: req,
      quotes: [quote],
      fixings: [pub],
      asOfMs: ms(1_700_000_010_000),
    })

    // Pre-fix replay must show unknown
    expect(ctrl.store.state.spreadToFixValuations['q-ui-1']?.status).toBe('unknown')

    // Attempting to authorize when supportsRfq=false must fail closed
    ctrl.selectQuoteForAuthorization(quote.quoteId, 'act-fail')
    expect(ctrl.store.state.pendingAction).toBeNull()
    expect(ctrl.store.state.authorizationError).toContain('No LP RFQ capability declared')

    // Advancing clock past fixing publication computes 100.12
    ctrl.advanceClock(ms(1_700_000_070_000))
    const postFix = ctrl.store.state.spreadToFixValuations['q-ui-1']
    expect(postFix?.status).toBe('published')
    if (postFix?.status === 'published') {
      expect(postFix.agreedPrice).toBe('100.12')
    }
  })
})
