// SPDX-License-Identifier: AGPL-3.0-only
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
} from '@katanaview/domain-primitives'
import { allocateRfqReceipt, type RfqExecutionReceipt, type RfqProviderCapabilities, type SettlementRecord } from '@katanaview/rfq-core'
import {
  buildSettlementCreditSummary,
  evaluateExtendedOtcBook,
  groupOptionChainByStrike,
  summarizePnlAttribution,
  type OptionChainQuoteRow,
} from './rfq-component-models.ts'

describe('rfq-component-models', () => {
  it('groups option chain rows into T-quote strike pairs and detects ATM strike', () => {
    const mk = (strike: number, right: 'call' | 'put', expiryDays: number): OptionChainQuoteRow => ({
      instrumentId: `BTC-${expiryDays}D-${strike}-${right[0]?.toUpperCase()}`,
      expiryDays,
      expiryMs: 1_770_000_000_000 + expiryDays * 86_400_000,
      strike,
      right,
      forward: 100_000,
      impliedVol: 0.5,
      markPriceUsd: 5000,
      markPriceCoin: 0.05,
      delta: right === 'call' ? 0.52 : -0.48,
      gamma: 0.00002,
      vega: 110,
      theta: -45,
      vanna: 0.01,
      volga: 12,
      charm: -0.002,
    })
    const rows = [
      mk(95_000, 'call', 30),
      mk(95_000, 'put', 30),
      mk(100_000, 'call', 30),
      mk(100_000, 'put', 30),
      mk(105_000, 'call', 7),
    ]
    const grouped = groupOptionChainByStrike(rows, 100_000, 30)
    expect(grouped.expiries).toEqual([7, 30])
    expect(grouped.activeExpiryDays).toBe(30)
    expect(grouped.atmStrike).toBe(100_000)
    expect(grouped.pairs).toHaveLength(2)
    expect(grouped.pairs[1]?.isAtm).toBe(true)
    expect(grouped.pairs[1]?.call?.right).toBe('call')
    expect(grouped.pairs[1]?.put?.right).toBe('put')
  })

  it('summarizes 7-Greek P&L attribution and flags unexplained residual > 10%', () => {
    const summary = summarizePnlAttribution({
      actualPnlUsd: 1000,
      deltaPnlUsd: 650,
      gammaPnlUsd: 120,
      vegaPnlUsd: 80,
      thetaPnlUsd: -40,
      vannaPnlUsd: 25,
      volgaPnlUsd: 15,
      charmPnlUsd: 0,
      explainedPnlUsd: 850,
      residualPnlUsd: 150,
    })
    expect(summary.buckets).toHaveLength(8)
    expect(summary.dominantDriver).toBe('Delta')
    expect(summary.residualSharePct).toBeCloseTo(15, 5)
    expect(summary.highResidualWarning).toBe(true)
  })

  it('aggregates counterparty credit exposures and preserves unattributed allocation residuals', () => {
    const receipt: RfqExecutionReceipt = {
      protocolKind: 'otc_rfq',
      receiptId: asReceiptId('rcpt-1'),
      idempotencyKey: 'idem-1',
      receiptSeq: 1,
      requestId: asRfqRequestId('req-1'),
      quoteId: asRfqQuoteId('q-1'),
      quoteVersion: 1,
      lpId: asLpId('lp-alpha'),
      accountId: asAccountId('acct-1'),
      receivedAtMs: asEpochMs(1_770_000_000_000),
      executedAtMs: asEpochMs(1_770_000_000_000),
      settlementStatus: 'unsettled',
      overallStatus: 'confirmed',
      legs: [
        {
          legId: 'leg-1',
          instrument: asSymbolId('BTC-USD'),
          side: 'buy',
          requestedQty: '10',
          confirmedFilledQty: '10',
          unfilledQty: '0',
          fillPrice: '100000',
          feeAmount: '100',
          feeCurrency: 'USD',
          status: 'confirmed',
          settlementStatus: 'unsettled',
          venueRef: 'v-1',
        },
      ],
    }
    const allocRes = allocateRfqReceipt(receipt, [
      {
        allocationId: asAllocationId('alloc-1'),
        accountId: asAccountId('acct-1'),
        strategyId: 'strat-macro',
        weightBps: 7000,
      },
    ])
    expect(allocRes.ok).toBe(true)
    if (!allocRes.ok) return

    const settlements: SettlementRecord[] = [
      {
        settlementId: asSettlementId('stl-1'),
        receiptId: receipt.receiptId,
        requestId: receipt.requestId,
        lpId: receipt.lpId,
        accountId: receipt.accountId,
        currency: 'USD',
        grossNotional: '1000000',
        feeAmount: '100',
        fundingAdjustment: '0',
        status: 'disputed',
        updatedAtMs: asEpochMs(1_770_000_001_000),
        custodianRef: null,
      },
    ]
    const summary = buildSettlementCreditSummary({
      settlements,
      allocations: [allocRes.value],
    })
    expect(summary.openSettlementCount).toBe(1)
    expect(summary.disputedCount).toBe(1)
    expect(summary.hasUnattributedResidual).toBe(true)
    expect(summary.totalUnattributedSlices).toBe(1)
    expect(summary.exposures[0]?.unsettledNotional).toBe('1000000')
  })

  it('evaluates extended OTC book with fail-closed capability gate, ACT/365 LTV, and prediction quotes', () => {
    const caps: RfqProviderCapabilities = {
      providerId: 'sim-otc',
      providerCategory: 'otc_rfq',
      accountScope: asAccountId('acct-1'),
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
        prediction_market: 'coming_soon_unsupported',
        loan: 'coming_soon_unsupported',
        repo: 'coming_soon_unsupported',
        forward: 'coming_soon_unsupported',
      },
      permissionVersion: 1,
      unavailableReason: null,
      declaredAtMs: asEpochMs(1_770_000_000_000),
    }
    const view = evaluateExtendedOtcBook({
      capabilities: caps,
      asOfMs: 1_770_000_000_000,
      loansAndRepos: [
        {
          protocolKind: 'otc_rfq',
          bookingId: 'loan-1',
          kind: 'loan',
          termKind: 'fixed',
          counterpartyId: 'cp-a',
          principalCurrency: 'USD',
          principalAmount: '100000',
          annualRate: '0.10',
          elapsedDays: 365,
          collateralAsset: 'BTC',
          collateralQuantity: '2',
          collateralMarkPriceUsd: '100000',
          collateralHaircut: '0.10',
          marginCallLtv: '0.75',
          liquidationLtv: '0.85',
        },
      ],
      forwards: [
        {
          protocolKind: 'otc_rfq',
          bookingId: 'fwd-1',
          instrument: 'BTC-USD-30D-FWD',
          providerId: 'sim-otc',
          pricingMode: 'points',
          spotPrice: '100000',
          forwardPoints: '500',
          daysToMaturity: 30,
          signedQuantity: '1',
          agreedForwardPrice: '100200',
        },
      ],
      predictionQuotes: [
        {
          protocolKind: 'otc_rfq',
          quoteId: 'pq-1',
          eventId: 'EVT-BTC-120K',
          marketQuestion: 'BTC > 120k by year end?',
          providerId: 'sim-otc',
          settlementCurrency: 'USD',
          yesPrice: '0.52',
          noPrice: '0.50',
          maxNotional: '50000',
          resolutionStatus: 'open',
          expiresAtMs: 1_770_000_060_000,
          resolvesAtMs: 1_775_000_000_000,
        },
      ],
    })
    expect(view.gates.loan?.allowed).toBe(false)
    expect(view.gates.loan?.status).toBe('coming_soon_unsupported')
    expect(view.loansAndRepos[0]?.valuation?.accruedInterest).toBe('10000')
    expect(view.loansAndRepos[0]?.valuation?.healthStatus).toBe('healthy')
    expect(view.forwards[0]?.valuation?.impliedForwardPrice).toBe('100500')
    expect(view.predictionQuotes[0]?.evaluation?.executable).toBe(true)
    expect(view.predictionQuotes[0]?.evaluation?.overroundBps).toBe('200')
  })
})
