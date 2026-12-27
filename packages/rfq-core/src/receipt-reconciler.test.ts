// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  asAccountId,
  asBasketId,
  asEpochMs,
  asLpId,
  asReceiptId,
  asRfqQuoteId,
  asRfqRequestId,
  asSymbolId,
  unwrapOr,
  type AccountId,
  type BasketId,
  type EpochMs,
  type LpId,
  type ReceiptId,
  type RfqQuoteId,
  type RfqRequestId,
  type SymbolId,
} from '@katanaview/domain-primitives'
import {
  buildReceiptIdempotencyKey,
  computeConfirmedOtcPositionSummary,
  prepareRfqAuthorization,
  reconcileRfqReceipts,
  verifyPreConfirmInvariants,
  type RfqExecutionReceipt,
  type RfqProviderCapabilities,
  type RfqQuote,
  type RfqRequest,
} from './index.ts'

const reqId = (v: string): RfqRequestId => unwrapOr(asRfqRequestId(v), v as RfqRequestId)
const quoteId = (v: string): RfqQuoteId => unwrapOr(asRfqQuoteId(v), v as RfqQuoteId)
const lpId = (v: string): LpId => unwrapOr(asLpId(v), v as LpId)
const acctId = (v: string): AccountId => unwrapOr(asAccountId(v), v as AccountId)
const symId = (v: string): SymbolId => unwrapOr(asSymbolId(v), v as SymbolId)
const bskId = (v: string): BasketId => unwrapOr(asBasketId(v), v as BasketId)
const rcptId = (v: string): ReceiptId => unwrapOr(asReceiptId(v), v as ReceiptId)
const ms = (v: number): EpochMs => unwrapOr(asEpochMs(v), v as EpochMs)

describe('Milestone B — #2043 OTC options single-leg confirmation & #2445 idempotent basket reconciliation', () => {
  const leg1Receipt: RfqExecutionReceipt = {
    protocolKind: 'otc_rfq',
    receiptId: rcptId('r-opt-1'),
    idempotencyKey: buildReceiptIdempotencyKey(reqId('rfq-opt-1'), quoteId('q-opt-1'), 1, 1),
    receiptSeq: 1,
    requestId: reqId('rfq-opt-1'),
    quoteId: quoteId('q-opt-1'),
    quoteVersion: 1,
    lpId: lpId('lp-falcon-ref'),
    accountId: acctId('acct-opt'),
    basketId: bskId('bsk-opt-1'),
    receivedAtMs: ms(1_700_000_010_000),
    executedAtMs: ms(1_700_000_010_000),
    settlementStatus: 'unsettled',
    overallStatus: 'partial',
    legs: [
      {
        legId: 'opt-call',
        instrument: symId('BTC-20261227-100000-C.OTC'),
        side: 'buy',
        requestedQty: '5',
        filledQty: '5',
        unfilledQty: '0',
        unit: 'CONTRACT',
        quoteCurrency: 'USD',
        fillPrice: '3200',
        feeAmount: '40',
        feeCurrency: 'USD',
        status: 'filled',
        settlementStatus: 'unsettled',
        venueRef: 'otc-fill-leg1',
        option: {
          underlying: symId('BTC-USD.OTC'),
          strike: '100000',
          expiryMs: ms(1_798_329_600_000),
          right: 'call',
          contractMultiplier: '1',
          greeks: {
            delta: '0.52',
            gamma: '0.0001',
            vega: '120',
            theta: '-45',
            iv: '0.62',
            source: 'provider_reported',
          },
        },
      },
      {
        legId: 'opt-put',
        instrument: symId('BTC-20261227-90000-P.OTC'),
        side: 'sell',
        requestedQty: '5',
        filledQty: '0',
        unfilledQty: '5',
        unit: 'CONTRACT',
        quoteCurrency: 'USD',
        fillPrice: null,
        feeAmount: '0',
        feeCurrency: 'USD',
        status: 'unknown',
        settlementStatus: 'unknown',
        venueRef: null,
      },
    ],
  }

  const leg2Receipt: RfqExecutionReceipt = {
    ...leg1Receipt,
    receiptId: rcptId('r-opt-2'),
    idempotencyKey: buildReceiptIdempotencyKey(reqId('rfq-opt-1'), quoteId('q-opt-1'), 1, 2),
    receiptSeq: 2,
    overallStatus: 'confirmed',
    legs: [
      {
        legId: 'opt-put',
        instrument: symId('BTC-20261227-90000-P.OTC'),
        side: 'sell',
        requestedQty: '5',
        filledQty: '5',
        unfilledQty: '0',
        unit: 'CONTRACT',
        quoteCurrency: 'USD',
        fillPrice: '1800',
        feeAmount: '35',
        feeCurrency: 'USD',
        status: 'filled',
        settlementStatus: 'unsettled',
        venueRef: 'otc-fill-leg2',
        option: {
          underlying: symId('BTC-USD.OTC'),
          strike: '90000',
          expiryMs: ms(1_798_329_600_000),
          right: 'put',
          contractMultiplier: '1',
          greeks: {
            delta: '-0.30',
            gamma: '0.0001',
            vega: '110',
            theta: '-38',
            iv: '0.65',
            source: 'provider_reported',
          },
        },
      },
    ],
  }

  it('computes confirmed-only OTC option delta when leg 2 is missing and aggregates cleanly once leg 2 confirms', () => {
    const partialSummary = computeConfirmedOtcPositionSummary(['opt-call', 'opt-put'], [leg1Receipt])
    expect(partialSummary?.confirmedLegCount).toBe(1)
    expect(partialSummary?.pendingOrMissingLegCount).toBe(1)
    expect(partialSummary?.residualExposureStatus).toBe('pending_verification')
    // buy 5 * (+0.52) = +2.6
    expect(partialSummary?.confirmedNetDelta).toBe('2.6')
    expect(partialSummary?.confirmedFeesByCurrency['USD']).toBe('40')

    const fullSummary = computeConfirmedOtcPositionSummary(
      ['opt-call', 'opt-put'],
      [leg2Receipt, leg1Receipt, leg2Receipt],
    )
    expect(fullSummary?.confirmedLegCount).toBe(2)
    expect(fullSummary?.pendingOrMissingLegCount).toBe(0)
    expect(fullSummary?.residualExposureStatus).toBe('complete')
    // buy 5*(+0.52) + sell 5*(-0.30) = 2.6 + 1.5 = 4.1
    expect(fullSummary?.confirmedNetDelta).toBe('4.1')
    expect(fullSummary?.confirmedFeesByCurrency['USD']).toBe('75')
  })

  it('property: duplicate and out-of-order receipt permutations converge to identical reconciled state', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(leg1Receipt, leg2Receipt), { minLength: 2, maxLength: 10 }),
        (stream) => {
          const bothPresent =
            stream.some((r) => r.receiptSeq === 1) && stream.some((r) => r.receiptSeq === 2)
          if (!bothPresent) return
          const res = reconcileRfqReceipts(stream)
          expect(res?.overallStatus).toBe('confirmed')
          expect(res?.totalConfirmedFeesByCurrency['USD']).toBe('75')
          expect(res?.legs).toHaveLength(2)
        },
      ),
      { numRuns: 40 },
    )
  })

  it('blocks pre-confirmation acceptance if quote expires or permissions change before confirmation', () => {
    const cap: RfqProviderCapabilities = {
      providerId: 'lp-sim',
      providerCategory: 'otc_rfq',
      accountScope: acctId('acct-opt'),
      market: 'crypto',
      supportsRfq: true,
      supportsBasket: true,
      supportsSpreadToFix: true,
      supportsOptionsOtc: true,
      acceptMode: 'manual_accept',
      settlementSupported: true,
      productSupport: {
        spot: 'supported',
        multi_leg_basket: 'supported',
        options_otc: 'supported',
        block_otc: 'supported',
        prediction_market: 'unavailable',
        loan: 'coming_soon_unsupported',
        repo: 'coming_soon_unsupported',
        forward: 'coming_soon_unsupported',
      },
      permissionVersion: 2,
      unavailableReason: null,
      declaredAtMs: ms(1_700_000_000_000),
    }
    const req: RfqRequest = {
      protocolKind: 'otc_rfq',
      requestId: reqId('rfq-gate-1'),
      accountId: acctId('acct-opt'),
      providerId: 'lp-sim',
      productKind: 'spot',
      quoteMode: 'firm_price',
      side: 'buy',
      unit: 'BTC',
      quoteCurrency: 'USD',
      requestedQty: '5',
      legs: [
        {
          legId: 'leg-1',
          instrument: symId('BTC-USD.OTC'),
          side: 'buy',
          requestedQty: '5',
          unit: 'BTC',
          quoteCurrency: 'USD',
        },
      ],
      targetLps: [lpId('lp-1')],
      createdAtMs: ms(1_700_000_000_000),
      permissionVersion: 2,
    }
    const q: RfqQuote = {
      protocolKind: 'otc_rfq',
      requestId: req.requestId,
      quoteId: quoteId('q-gate-1'),
      quoteVersion: 1,
      lpId: lpId('lp-1'),
      productKind: 'spot',
      quoteMode: 'firm_price',
      side: 'buy',
      unit: 'BTC',
      quoteCurrency: 'USD',
      fillableQty: '5',
      minQty: '1',
      netPrice: '100000',
      feeAmount: '10',
      feeCurrency: 'USD',
      legs: [
        {
          legId: 'leg-1',
          instrument: symId('BTC-USD.OTC'),
          side: 'buy',
          unit: 'BTC',
          quoteCurrency: 'USD',
          fillableQty: '5',
          minQty: '1',
          price: '100000',
          feeAmount: '10',
          feeCurrency: 'USD',
        },
      ],
      status: 'received',
      submittedAtMs: ms(1_700_000_000_100),
      receivedAtMs: ms(1_700_000_000_200),
      expiresAtMs: ms(1_700_000_010_000),
    }

    const prepared = prepareRfqAuthorization({
      actionId: 'act-1',
      capabilities: cap,
      request: req,
      quote: q,
      nowMs: ms(1_700_000_005_000),
    })
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return

    const expiredCheck = verifyPreConfirmInvariants(prepared.value, {
      capabilities: cap,
      quote: q,
      gatewayTradeLocked: false,
      riskGuardBlockedReason: null,
      nowMs: ms(1_700_000_011_000),
    })
    expect(expiredCheck.ok).toBe(false)
    if (!expiredCheck.ok) expect(expiredCheck.error.code).toBe('QUOTE_EXPIRED')

    const permCheck = verifyPreConfirmInvariants(prepared.value, {
      capabilities: { ...cap, permissionVersion: 3 },
      quote: q,
      gatewayTradeLocked: false,
      riskGuardBlockedReason: null,
      nowMs: ms(1_700_000_006_000),
    })
    expect(permCheck.ok).toBe(false)
    if (!permCheck.ok) expect(permCheck.error.code).toBe('PERMISSION_CHANGED')
  })
})
