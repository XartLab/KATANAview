// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  asAccountId,
  asBasketId,
  asEpochMs,
  asLpId,
  asRfqQuoteId,
  asRfqRequestId,
  asSymbolId,
  unwrapOr,
  type AccountId,
  type BasketId,
  type EpochMs,
  type LpId,
  type RfqQuoteId,
  type RfqRequestId,
  type SymbolId,
} from '@katanaview/domain-primitives'
import {
  compareRfqQuotes,
  prepareRfqAuthorization,
  reconcileRfqReceipts,
  type RfqProviderCapabilities,
  type RfqQuote,
  type RfqRequest,
} from '@katanaview/rfq-core'
import { createSimulatedRfqProvider, createUnavailableCapabilities } from './sim-rfq-provider.ts'

const reqId = (v: string): RfqRequestId => unwrapOr(asRfqRequestId(v), v as RfqRequestId)
const quoteId = (v: string): RfqQuoteId => unwrapOr(asRfqQuoteId(v), v as RfqQuoteId)
const lpId = (v: string): LpId => unwrapOr(asLpId(v), v as LpId)
const acctId = (v: string): AccountId => unwrapOr(asAccountId(v), v as AccountId)
const symId = (v: string): SymbolId => unwrapOr(asSymbolId(v), v as SymbolId)
const bskId = (v: string): BasketId => unwrapOr(asBasketId(v), v as BasketId)
const ms = (v: number): EpochMs => unwrapOr(asEpochMs(v), v as EpochMs)

describe('SimulatedRfqProvider conformance harness (#2038, #2445)', () => {
  it('reproduces two-leg basket partial confirmation when leg 1 fills and leg 2 expires', async () => {
    const cap: RfqProviderCapabilities = {
      providerId: 'sim-lp-router',
      providerCategory: 'otc_rfq',
      accountScope: acctId('acct-sim-1'),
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
      permissionVersion: 1,
      unavailableReason: null,
      declaredAtMs: ms(1_700_000_000_000),
    }

    const req: RfqRequest = {
      protocolKind: 'otc_rfq',
      requestId: reqId('rfq-bsk-2445'),
      basketId: bskId('bsk-2445'),
      accountId: acctId('acct-sim-1'),
      providerId: 'sim-lp-router',
      productKind: 'multi_leg_basket',
      quoteMode: 'firm_price',
      side: 'buy',
      unit: 'UNIT',
      quoteCurrency: 'USD',
      requestedQty: '10',
      legs: [
        {
          legId: 'leg-btc',
          instrument: symId('BTC-USD.OTC'),
          side: 'buy',
          requestedQty: '2',
          unit: 'BTC',
          quoteCurrency: 'USD',
        },
        {
          legId: 'leg-eth',
          instrument: symId('ETH-USD.OTC'),
          side: 'buy',
          requestedQty: '8',
          unit: 'ETH',
          quoteCurrency: 'USD',
        },
      ],
      targetLps: [lpId('lp-1')],
      createdAtMs: ms(1_700_000_000_000),
      permissionVersion: 1,
    }

    const quote: RfqQuote = {
      protocolKind: 'otc_rfq',
      requestId: req.requestId,
      quoteId: quoteId('q-bsk-1'),
      quoteVersion: 1,
      lpId: lpId('lp-1'),
      productKind: 'multi_leg_basket',
      quoteMode: 'firm_price',
      side: 'buy',
      unit: 'UNIT',
      quoteCurrency: 'USD',
      fillableQty: '10',
      minQty: '1',
      netPrice: '220000',
      feeAmount: '25',
      feeCurrency: 'USD',
      legs: [
        {
          legId: 'leg-btc',
          instrument: symId('BTC-USD.OTC'),
          side: 'buy',
          unit: 'BTC',
          quoteCurrency: 'USD',
          fillableQty: '2',
          minQty: '1',
          price: '100000',
          feeAmount: '15',
          feeCurrency: 'USD',
        },
        {
          legId: 'leg-eth',
          instrument: symId('ETH-USD.OTC'),
          side: 'buy',
          unit: 'ETH',
          quoteCurrency: 'USD',
          fillableQty: '8',
          minQty: '1',
          price: '2500',
          feeAmount: '10',
          feeCurrency: 'USD',
        },
      ],
      status: 'received',
      submittedAtMs: ms(1_700_000_000_100),
      receivedAtMs: ms(1_700_000_000_200),
      expiresAtMs: ms(1_700_000_020_000),
    }

    const provider = createSimulatedRfqProvider({
      providerId: 'sim-lp-router',
      capabilities: cap,
      quotesByRequestId: { [String(req.requestId)]: [quote] },
      legOutcomesByQuoteId: {
        [String(quote.quoteId)]: { 'leg-btc': 'filled', 'leg-eth': 'expired' },
      },
      nowMs: () => ms(1_700_000_005_000),
    })

    const liveCaps = await provider.getCapabilities(acctId('acct-sim-1'))
    const quotes = await provider.submitRfq!(req)
    const cmp = compareRfqQuotes(req, quotes, ms(1_700_000_005_000))
    expect(cmp.bestQuote?.quote.quoteId).toBe(quote.quoteId)

    const auth = prepareRfqAuthorization({
      actionId: 'act-bsk-1',
      capabilities: liveCaps,
      request: req,
      quote: cmp.bestQuote!.quote,
      nowMs: ms(1_700_000_005_000),
    })
    expect(auth.ok).toBe(true)
    if (!auth.ok) return

    const receipt = await provider.acceptQuote!(auth.value)
    const reconciled = reconcileRfqReceipts([receipt, receipt])
    expect(reconciled?.overallStatus).toBe('partial')
    expect(reconciled?.duplicateCount).toBe(1)
    expect(reconciled?.totalConfirmedFeesByCurrency['USD']).toBe('15')
  })

  it('returns explicit unavailable capabilities when no LP RFQ backend is enabled', async () => {
    const unavailable = createUnavailableCapabilities(
      'okx-exchange-only',
      acctId('acct-live-1'),
      'Exchange venue does not expose institutional multi-LP RFQ',
      1_700_000_000_000,
    )
    const provider = createSimulatedRfqProvider({
      providerId: 'okx-exchange-only',
      capabilities: unavailable,
      quotesByRequestId: {},
      nowMs: () => ms(1_700_000_001_000),
    })
    const caps = await provider.getCapabilities(acctId('acct-live-1'))
    expect(caps.supportsRfq).toBe(false)
    expect(caps.acceptMode).toBe('none')
    expect(caps.productSupport.loan).toBe('coming_soon_unsupported')
  })
})
