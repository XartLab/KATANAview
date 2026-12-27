// SPDX-License-Identifier: AGPL-3.0-only
// Read-only OTC Forward pricing and OTC Loan/Repo accrual & LTV tracking (#2043, #2039, #2031).
// Talos RFQ Platform marks Loans, Repos, and Forwards as (coming soon); live venues remain fail-closed
// until explicitly enabled in RfqProviderCapabilities. Strictly non-custodial: zero automatic transfers.

import {
  DECIMAL8_SCALE,
  err,
  ok,
  tradingError,
  type Result,
  type ScaledDecimal8,
  type TradingError,
} from '@katanaview/domain-primitives'
import { z } from 'zod'
import {
  addDecimal,
  compareDecimal,
  divDecimal,
  divRoundHalfEven,
  formatDecimal,
  mulDecimal,
  parseDecimal,
  subDecimal,
} from './decimal-math.ts'
import type { RfqProductKind, RfqProductSupportStatus, RfqProviderCapabilities } from './types.ts'

const decimalStr = z.string().trim().regex(/^[+-]?\d+(?:\.\d{1,8})?$/)
const ZERO = 0n as ScaledDecimal8
const ONE = DECIMAL8_SCALE as ScaledDecimal8

export type OtcForwardPricingMode = 'points' | 'carry_rates'

export interface OtcForwardBooking {
  readonly protocolKind: 'otc_rfq'
  readonly bookingId: string
  readonly instrument: string
  readonly providerId: string
  readonly pricingMode: OtcForwardPricingMode
  readonly spotPrice: string
  readonly forwardPoints?: string
  readonly quoteAnnualRate?: string
  readonly baseAnnualRate?: string
  readonly daysToMaturity: number
  readonly signedQuantity: string
  readonly agreedForwardPrice?: string
}

export const otcForwardBookingSchema = z.object({
  protocolKind: z.literal('otc_rfq'),
  bookingId: z.string().min(1),
  instrument: z.string().min(1),
  providerId: z.string().min(1),
  pricingMode: z.enum(['points', 'carry_rates']),
  spotPrice: decimalStr,
  forwardPoints: decimalStr.optional(),
  quoteAnnualRate: decimalStr.optional(),
  baseAnnualRate: decimalStr.optional(),
  daysToMaturity: z.number().int().positive(),
  signedQuantity: decimalStr,
  agreedForwardPrice: decimalStr.optional(),
})

export interface OtcForwardValuation {
  readonly bookingId: string
  readonly impliedForwardPrice: string
  readonly basis: string
  readonly annualizedCarryBps: string
  readonly markToMarketUsd: string | null
}

export type OtcCreditKind = 'loan' | 'repo'
export type OtcTermKind = 'fixed' | 'open'
export type OtcCollateralHealth = 'healthy' | 'margin_call' | 'liquidation_breach' | 'uncollateralized'

export interface OtcLoanOrRepoBooking {
  readonly protocolKind: 'otc_rfq'
  readonly bookingId: string
  readonly kind: OtcCreditKind
  readonly termKind: OtcTermKind
  readonly counterpartyId: string
  readonly principalCurrency: string
  readonly principalAmount: string
  readonly annualRate: string
  readonly elapsedDays: number
  readonly collateralAsset?: string
  readonly collateralQuantity?: string
  readonly collateralMarkPriceUsd?: string
  readonly collateralHaircut?: string
  readonly marginCallLtv?: string
  readonly liquidationLtv?: string
}

export const otcLoanOrRepoBookingSchema = z.object({
  protocolKind: z.literal('otc_rfq'),
  bookingId: z.string().min(1),
  kind: z.enum(['loan', 'repo']),
  termKind: z.enum(['fixed', 'open']),
  counterpartyId: z.string().min(1),
  principalCurrency: z.string().min(1),
  principalAmount: decimalStr,
  annualRate: decimalStr,
  elapsedDays: z.number().int().min(0),
  collateralAsset: z.string().min(1).optional(),
  collateralQuantity: decimalStr.optional(),
  collateralMarkPriceUsd: decimalStr.optional(),
  collateralHaircut: decimalStr.optional(),
  marginCallLtv: decimalStr.optional(),
  liquidationLtv: decimalStr.optional(),
})

export interface OtcLoanOrRepoValuation {
  readonly bookingId: string
  readonly kind: OtcCreditKind
  readonly custodialAction: 'read_only_no_transfer'
  readonly dayCountBasis: 'ACT/365'
  readonly accruedInterest: string
  readonly totalObligation: string
  readonly effectiveCollateralUsd: string | null
  readonly currentLtv: string | null
  readonly marginCallBuffer: string | null
  readonly liquidationBuffer: string | null
  readonly healthStatus: OtcCollateralHealth
}

export interface ExtendedAssetGateDecision {
  readonly allowed: boolean
  readonly product: RfqProductKind
  readonly status: RfqProductSupportStatus
  readonly reason: string
}

export function evaluateExtendedAssetRfqGate(
  capabilities: RfqProviderCapabilities,
  product: RfqProductKind,
): ExtendedAssetGateDecision {
  const status: RfqProductSupportStatus = capabilities.productSupport[product] ?? 'unavailable'
  if (status === 'supported') {
    return { allowed: true, product, status, reason: 'explicitly_supported' }
  }
  return {
    allowed: false,
    product,
    status,
    reason:
      status === 'coming_soon_unsupported'
        ? `Provider ${capabilities.providerId} marks ${product} as coming_soon_unsupported`
        : `Provider ${capabilities.providerId} marks ${product} as unavailable`,
  }
}

export function priceOtcForward(booking: OtcForwardBooking): Result<OtcForwardValuation, TradingError> {
  const spotR = parseDecimal(booking.spotPrice, 'spotPrice')
  if (!spotR.ok) return spotR
  if (compareDecimal(spotR.value, ZERO) <= 0) {
    return err(tradingError('INVALID_PRICE', 'Spot price must be positive', 'spotPrice'))
  }
  if (!Number.isInteger(booking.daysToMaturity) || booking.daysToMaturity <= 0) {
    return err(tradingError('INVALID_TIMESTAMP', 'daysToMaturity must be a positive integer', 'daysToMaturity'))
  }

  const daysBig = BigInt(booking.daysToMaturity)
  let forward: ScaledDecimal8

  if (booking.pricingMode === 'points') {
    const ptsR = parseDecimal(booking.forwardPoints ?? '0', 'forwardPoints')
    if (!ptsR.ok) return ptsR
    forward = addDecimal(spotR.value, ptsR.value)
  } else {
    const qRateR = parseDecimal(booking.quoteAnnualRate ?? '0', 'quoteAnnualRate')
    if (!qRateR.ok) return qRateR
    const bRateR = parseDecimal(booking.baseAnnualRate ?? '0', 'baseAnnualRate')
    if (!bRateR.ok) return bRateR
    // F = S * (365 + qRate * days) / (365 + bRate * days) in exact scaled arithmetic
    const numFactor = 365n * DECIMAL8_SCALE + (qRateR.value as bigint) * daysBig
    const denFactor = 365n * DECIMAL8_SCALE + (bRateR.value as bigint) * daysBig
    if (denFactor <= 0n) {
      return err(tradingError('INVALID_PRICE', 'Base carry denominator must be positive', 'baseAnnualRate'))
    }
    forward = divRoundHalfEven((spotR.value as bigint) * numFactor, denFactor) as ScaledDecimal8
  }

  const basis = subDecimal(forward, spotR.value)
  // annualizedCarryBps = ((basis / spot) * (365 / days)) * 10000
  const carryNum = (basis as bigint) * 365n * 10_000n * DECIMAL8_SCALE
  const carryDen = (spotR.value as bigint) * daysBig
  const annualizedCarryBps = divRoundHalfEven(carryNum, carryDen) as ScaledDecimal8

  let markToMarketUsd: string | null = null
  if (booking.agreedForwardPrice !== undefined) {
    const agreedR = parseDecimal(booking.agreedForwardPrice, 'agreedForwardPrice')
    if (!agreedR.ok) return agreedR
    const qtyR = parseDecimal(booking.signedQuantity, 'signedQuantity')
    if (!qtyR.ok) return qtyR
    const diff = subDecimal(forward, agreedR.value)
    markToMarketUsd = formatDecimal(mulDecimal(qtyR.value, diff))
  }

  return ok({
    bookingId: booking.bookingId,
    impliedForwardPrice: formatDecimal(forward),
    basis: formatDecimal(basis),
    annualizedCarryBps: formatDecimal(annualizedCarryBps),
    markToMarketUsd,
  })
}

export function evaluateOtcLoanOrRepo(booking: OtcLoanOrRepoBooking): Result<OtcLoanOrRepoValuation, TradingError> {
  const principalR = parseDecimal(booking.principalAmount, 'principalAmount')
  if (!principalR.ok) return principalR
  const rateR = parseDecimal(booking.annualRate, 'annualRate')
  if (!rateR.ok) return rateR

  if (compareDecimal(principalR.value, ZERO) <= 0) {
    return err(tradingError('INVALID_QTY', 'Principal must be positive', 'principalAmount'))
  }
  if (compareDecimal(rateR.value, ZERO) < 0) {
    return err(tradingError('INVALID_PRICE', 'Annual rate must be non-negative', 'annualRate'))
  }

  // Exact ACT/365 accrued interest: principal * annualRate * elapsedDays / 365
  const accruedNum = (principalR.value as bigint) * (rateR.value as bigint) * BigInt(booking.elapsedDays)
  const accruedInterest = divRoundHalfEven(accruedNum, 365n * DECIMAL8_SCALE) as ScaledDecimal8
  const totalObligation = addDecimal(principalR.value, accruedInterest)

  if (booking.collateralQuantity === undefined || booking.collateralMarkPriceUsd === undefined) {
    return ok({
      bookingId: booking.bookingId,
      kind: booking.kind,
      custodialAction: 'read_only_no_transfer',
      dayCountBasis: 'ACT/365',
      accruedInterest: formatDecimal(accruedInterest),
      totalObligation: formatDecimal(totalObligation),
      effectiveCollateralUsd: null,
      currentLtv: null,
      marginCallBuffer: null,
      liquidationBuffer: null,
      healthStatus: 'uncollateralized',
    })
  }

  const colQtyR = parseDecimal(booking.collateralQuantity, 'collateralQuantity')
  if (!colQtyR.ok) return colQtyR
  const colPxR = parseDecimal(booking.collateralMarkPriceUsd, 'collateralMarkPriceUsd')
  if (!colPxR.ok) return colPxR
  const haircutR = parseDecimal(booking.collateralHaircut ?? '0', 'collateralHaircut')
  if (!haircutR.ok) return haircutR

  if (compareDecimal(haircutR.value, ZERO) < 0 || compareDecimal(haircutR.value, ONE) >= 0) {
    return err(tradingError('INVALID_PRICE', 'Collateral haircut must lie in [0, 1)', 'collateralHaircut'))
  }

  const grossCol = mulDecimal(colQtyR.value, colPxR.value)
  const effectiveCol = mulDecimal(grossCol, subDecimal(ONE, haircutR.value))
  const ltvR = divDecimal(totalObligation, effectiveCol, 'currentLtv')
  if (!ltvR.ok) return ltvR

  const mcLtvR = parseDecimal(booking.marginCallLtv ?? '0.8', 'marginCallLtv')
  if (!mcLtvR.ok) return mcLtvR
  const liqLtvR = parseDecimal(booking.liquidationLtv ?? '0.9', 'liquidationLtv')
  if (!liqLtvR.ok) return liqLtvR

  const marginCallBuffer = subDecimal(mcLtvR.value, ltvR.value)
  const liquidationBuffer = subDecimal(liqLtvR.value, ltvR.value)

  let healthStatus: OtcCollateralHealth = 'healthy'
  if (compareDecimal(ltvR.value, liqLtvR.value) >= 0) {
    healthStatus = 'liquidation_breach'
  } else if (compareDecimal(ltvR.value, mcLtvR.value) >= 0) {
    healthStatus = 'margin_call'
  }

  return ok({
    bookingId: booking.bookingId,
    kind: booking.kind,
    custodialAction: 'read_only_no_transfer',
    dayCountBasis: 'ACT/365',
    accruedInterest: formatDecimal(accruedInterest),
    totalObligation: formatDecimal(totalObligation),
    effectiveCollateralUsd: formatDecimal(effectiveCol),
    currentLtv: formatDecimal(ltvR.value),
    marginCallBuffer: formatDecimal(marginCallBuffer),
    liquidationBuffer: formatDecimal(liquidationBuffer),
    healthStatus,
  })
}
