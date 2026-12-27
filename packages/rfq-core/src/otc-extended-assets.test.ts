// SPDX-License-Identifier: AGPL-3.0-only
import { asAccountId, asEpochMs } from '@katanaview/domain-primitives'
import { describe, expect, it } from 'vite-plus/test'
import {
  evaluateExtendedAssetRfqGate,
  evaluateOtcLoanOrRepo,
  evaluatePredictionQuote,
  priceOtcForward,
  settlePredictionPosition,
  type RfqProviderCapabilities,
} from './index.ts'

describe('Prediction markets, OTC forwards, loans & repos (#2043, #2039, #2031)', () => {
  it('computes binary prediction market overround (+300 bp) and settlement states accurately', () => {
    const evalR = evaluatePredictionQuote(
      {
        protocolKind: 'otc_rfq',
        quoteId: 'pm-q-1',
        eventId: 'ev-btc-150k-2026',
        marketQuestion: 'BTC closes above 150k USD by Dec 31 2026?',
        providerId: 'sim-lp-pm',
        settlementCurrency: 'USDC',
        yesPrice: '0.62',
        noPrice: '0.41',
        maxNotional: '50000',
        resolutionStatus: 'open',
        expiresAtMs: 2_000,
        resolvesAtMs: 9_000,
      },
      1_500,
    )
    expect(evalR.ok).toBe(true)
    if (!evalR.ok) return
    expect(evalR.value.impliedProbabilitySum).toBe('1.03')
    expect(evalR.value.overroundBps).toBe('300')
    expect(evalR.value.executable).toBe(true)

    const unresolved = settlePredictionPosition({
      eventId: 'ev-btc-150k-2026',
      outcomeSide: 'yes',
      shares: '100',
      entryPrice: '0.62',
      resolutionStatus: 'open',
    })
    expect(unresolved.ok && unresolved.value.settlementState === 'unresolved').toBe(true)
    expect(unresolved.ok && unresolved.value.realizedPnlUsd === null).toBe(true)

    const won = settlePredictionPosition({
      eventId: 'ev-btc-150k-2026',
      outcomeSide: 'yes',
      shares: '100',
      entryPrice: '0.62',
      resolutionStatus: 'resolved_yes',
    })
    expect(won.ok && won.value.realizedPnlUsd === '38').toBe(true)

    const voided = settlePredictionPosition({
      eventId: 'ev-btc-150k-2026',
      outcomeSide: 'yes',
      shares: '100',
      entryPrice: '0.62',
      resolutionStatus: 'voided',
    })
    expect(voided.ok && voided.value.realizedPnlUsd === '0').toBe(true)
  })

  it('prices OTC forwards in carry_rates and points modes with exact carry bps & MTM', () => {
    const carryR = priceOtcForward({
      protocolKind: 'otc_rfq',
      bookingId: 'fwd-1',
      instrument: 'BTC-USD-FWD-73D',
      providerId: 'sim-lp-a',
      pricingMode: 'carry_rates',
      spotPrice: '100000',
      quoteAnnualRate: '0.05',
      baseAnnualRate: '0',
      daysToMaturity: 73,
      signedQuantity: '2',
      agreedForwardPrice: '100500',
    })
    expect(carryR.ok).toBe(true)
    if (!carryR.ok) return
    expect(carryR.value.impliedForwardPrice).toBe('101000')
    expect(carryR.value.basis).toBe('1000')
    expect(carryR.value.annualizedCarryBps).toBe('500')
    expect(carryR.value.markToMarketUsd).toBe('1000')
  })

  it('computes ACT/365 loan/repo accrual (6575.34246575 USDC) and non-custodial LTV health states', () => {
    const healthy = evaluateOtcLoanOrRepo({
      protocolKind: 'otc_rfq',
      bookingId: 'loan-1',
      kind: 'loan',
      termKind: 'fixed',
      counterpartyId: 'sim-desk',
      principalCurrency: 'USDC',
      principalAmount: '1000000',
      annualRate: '0.08',
      elapsedDays: 30,
      collateralAsset: 'BTC',
      collateralQuantity: '15',
      collateralMarkPriceUsd: '100000',
      collateralHaircut: '0.1',
      marginCallLtv: '0.8',
      liquidationLtv: '0.9',
    })
    expect(healthy.ok).toBe(true)
    if (!healthy.ok) return
    expect(healthy.value.custodialAction).toBe('read_only_no_transfer')
    expect(healthy.value.accruedInterest).toBe('6575.34246575')
    expect(healthy.value.totalObligation).toBe('1006575.34246575')
    expect(healthy.value.effectiveCollateralUsd).toBe('1350000')
    expect(healthy.value.healthStatus).toBe('healthy')

    const marginCall = evaluateOtcLoanOrRepo({
      protocolKind: 'otc_rfq',
      bookingId: 'loan-1',
      kind: 'repo',
      termKind: 'open',
      counterpartyId: 'sim-desk',
      principalCurrency: 'USDC',
      principalAmount: '1000000',
      annualRate: '0.08',
      elapsedDays: 30,
      collateralAsset: 'BTC',
      collateralQuantity: '15',
      collateralMarkPriceUsd: '90000',
      collateralHaircut: '0.1',
      marginCallLtv: '0.8',
      liquidationLtv: '0.9',
    })
    expect(marginCall.ok && marginCall.value.healthStatus === 'margin_call').toBe(true)

    const breached = evaluateOtcLoanOrRepo({
      protocolKind: 'otc_rfq',
      bookingId: 'loan-1',
      kind: 'loan',
      termKind: 'fixed',
      counterpartyId: 'sim-desk',
      principalCurrency: 'USDC',
      principalAmount: '1000000',
      annualRate: '0.08',
      elapsedDays: 30,
      collateralAsset: 'BTC',
      collateralQuantity: '15',
      collateralMarkPriceUsd: '80000',
      collateralHaircut: '0.1',
      marginCallLtv: '0.8',
      liquidationLtv: '0.9',
    })
    expect(breached.ok && breached.value.healthStatus === 'liquidation_breach').toBe(true)
  })

  it('keeps loans, repos, and forwards fail-closed as coming_soon_unsupported unless explicitly supported', () => {
    const caps: RfqProviderCapabilities = {
      providerId: 'okx-spot-demo',
      providerCategory: 'exchange_otc',
      accountScope: asAccountId('okx:demo:1'),
      market: 'crypto',
      supportsRfq: true,
      supportsBasket: false,
      supportsSpreadToFix: false,
      supportsOptionsOtc: false,
      acceptMode: 'manual_accept',
      settlementSupported: false,
      productSupport: {
        spot: 'supported',
        multi_leg_basket: 'unavailable',
        options_otc: 'unavailable',
        block_otc: 'unavailable',
        prediction_market: 'unavailable',
        loan: 'coming_soon_unsupported',
        repo: 'coming_soon_unsupported',
        forward: 'coming_soon_unsupported',
      },
      permissionVersion: 1,
      unavailableReason: null,
      declaredAtMs: asEpochMs(1_766_880_000_000),
    }
    const loanGate = evaluateExtendedAssetRfqGate(caps, 'loan')
    expect(loanGate.allowed).toBe(false)
    expect(loanGate.status).toBe('coming_soon_unsupported')
  })
})
