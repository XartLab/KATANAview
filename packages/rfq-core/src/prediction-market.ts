// SPDX-License-Identifier: AGPL-3.0-only
// Binary prediction-market RFQ contract valuation and settlement accounting (Talos RFQ Platform, #2043, #2031).
// Strictly distinct from continuous crypto/equity spot orderbooks. Pure bigint 10^8 decimal math.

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
  formatDecimal,
  mulDecimal,
  parseDecimal,
  subDecimal,
} from './decimal-math.ts'

const decimalStr = z.string().trim().regex(/^[+-]?\d+(?:\.\d{1,8})?$/)

export type PredictionOutcomeSide = 'yes' | 'no'
export type PredictionResolutionStatus =
  | 'open'
  | 'pending_resolution'
  | 'resolved_yes'
  | 'resolved_no'
  | 'voided'

export interface PredictionEventQuote {
  readonly protocolKind: 'otc_rfq'
  readonly quoteId: string
  readonly eventId: string
  readonly marketQuestion: string
  readonly providerId: string
  readonly settlementCurrency: string
  readonly yesPrice: string
  readonly noPrice: string
  readonly maxNotional: string
  readonly resolutionStatus: PredictionResolutionStatus
  readonly expiresAtMs: number
  readonly resolvesAtMs: number
}

export const predictionEventQuoteSchema = z.object({
  protocolKind: z.literal('otc_rfq'),
  quoteId: z.string().min(1),
  eventId: z.string().min(1),
  marketQuestion: z.string().min(1),
  providerId: z.string().min(1),
  settlementCurrency: z.string().min(1),
  yesPrice: decimalStr,
  noPrice: decimalStr,
  maxNotional: decimalStr,
  resolutionStatus: z.enum(['open', 'pending_resolution', 'resolved_yes', 'resolved_no', 'voided']),
  expiresAtMs: z.number().int().positive(),
  resolvesAtMs: z.number().int().positive(),
})

export interface PredictionQuoteEvaluation {
  readonly quoteId: string
  readonly eventId: string
  readonly impliedProbabilitySum: string
  readonly overroundBps: string
  readonly fairYesProbability: string
  readonly fairNoProbability: string
  readonly executable: boolean
  readonly blockReason: 'expired' | 'not_open' | 'none'
}

export interface PredictionPositionInput {
  readonly eventId: string
  readonly outcomeSide: PredictionOutcomeSide
  readonly shares: string
  readonly entryPrice: string
  readonly resolutionStatus: PredictionResolutionStatus
}

export interface PredictionSettlementValuation {
  readonly eventId: string
  readonly outcomeSide: PredictionOutcomeSide
  readonly costBasisUsd: string
  readonly maxLossUsd: string
  readonly maxPayoutUsd: string
  readonly maxProfitUsd: string
  readonly settlementState: 'unresolved' | 'settled' | 'voided_refund'
  readonly realizedPayoutUsd: string | null
  readonly realizedPnlUsd: string | null
}

const ONE = DECIMAL8_SCALE as ScaledDecimal8
const ZERO = 0n as ScaledDecimal8
const BPS_SCALE = (10_000n * DECIMAL8_SCALE) as ScaledDecimal8

export function evaluatePredictionQuote(
  quote: PredictionEventQuote,
  asOfMs: number,
): Result<PredictionQuoteEvaluation, TradingError> {
  const yesR = parseDecimal(quote.yesPrice, 'yesPrice')
  if (!yesR.ok) return yesR
  const noR = parseDecimal(quote.noPrice, 'noPrice')
  if (!noR.ok) return noR

  if (
    compareDecimal(yesR.value, ZERO) < 0 ||
    compareDecimal(yesR.value, ONE) > 0 ||
    compareDecimal(noR.value, ZERO) < 0 ||
    compareDecimal(noR.value, ONE) > 0
  ) {
    return err(tradingError('INVALID_PRICE', 'Prediction contract prices must lie in [0, 1]', 'yesPrice'))
  }

  const sum = addDecimal(yesR.value, noR.value)
  if (compareDecimal(sum, ZERO) <= 0) {
    return err(tradingError('INVALID_PRICE', 'Implied probability sum must be positive', 'yesPrice'))
  }

  const overround = subDecimal(sum, ONE)
  const overroundBps = mulDecimal(overround, BPS_SCALE)
  const fairYesR = divDecimal(yesR.value, sum, 'fairYesProbability')
  if (!fairYesR.ok) return fairYesR
  const fairNoR = divDecimal(noR.value, sum, 'fairNoProbability')
  if (!fairNoR.ok) return fairNoR

  let blockReason: 'expired' | 'not_open' | 'none' = 'none'
  if (quote.resolutionStatus !== 'open') {
    blockReason = 'not_open'
  } else if (asOfMs >= quote.expiresAtMs) {
    blockReason = 'expired'
  }

  return ok({
    quoteId: quote.quoteId,
    eventId: quote.eventId,
    impliedProbabilitySum: formatDecimal(sum),
    overroundBps: formatDecimal(overroundBps),
    fairYesProbability: formatDecimal(fairYesR.value),
    fairNoProbability: formatDecimal(fairNoR.value),
    executable: blockReason === 'none',
    blockReason,
  })
}

export function settlePredictionPosition(
  input: PredictionPositionInput,
): Result<PredictionSettlementValuation, TradingError> {
  const sharesR = parseDecimal(input.shares, 'shares')
  if (!sharesR.ok) return sharesR
  const entryR = parseDecimal(input.entryPrice, 'entryPrice')
  if (!entryR.ok) return entryR

  if (compareDecimal(sharesR.value, ZERO) <= 0) {
    return err(tradingError('INVALID_QTY', 'Prediction shares must be positive', 'shares'))
  }
  if (compareDecimal(entryR.value, ZERO) < 0 || compareDecimal(entryR.value, ONE) > 0) {
    return err(tradingError('INVALID_PRICE', 'Entry price must lie in [0, 1]', 'entryPrice'))
  }

  const costBasis = mulDecimal(sharesR.value, entryR.value)
  const maxPayout = sharesR.value
  const maxProfit = subDecimal(maxPayout, costBasis)

  if (input.resolutionStatus === 'open' || input.resolutionStatus === 'pending_resolution') {
    return ok({
      eventId: input.eventId,
      outcomeSide: input.outcomeSide,
      costBasisUsd: formatDecimal(costBasis),
      maxLossUsd: formatDecimal(costBasis),
      maxPayoutUsd: formatDecimal(maxPayout),
      maxProfitUsd: formatDecimal(maxProfit),
      settlementState: 'unresolved',
      realizedPayoutUsd: null,
      realizedPnlUsd: null,
    })
  }

  if (input.resolutionStatus === 'voided') {
    return ok({
      eventId: input.eventId,
      outcomeSide: input.outcomeSide,
      costBasisUsd: formatDecimal(costBasis),
      maxLossUsd: formatDecimal(costBasis),
      maxPayoutUsd: formatDecimal(maxPayout),
      maxProfitUsd: formatDecimal(maxProfit),
      settlementState: 'voided_refund',
      realizedPayoutUsd: formatDecimal(costBasis),
      realizedPnlUsd: formatDecimal(ZERO),
    })
  }

  const won =
    (input.outcomeSide === 'yes' && input.resolutionStatus === 'resolved_yes') ||
    (input.outcomeSide === 'no' && input.resolutionStatus === 'resolved_no')
  const payout = won ? maxPayout : ZERO
  const pnl = subDecimal(payout, costBasis)

  return ok({
    eventId: input.eventId,
    outcomeSide: input.outcomeSide,
    costBasisUsd: formatDecimal(costBasis),
    maxLossUsd: formatDecimal(costBasis),
    maxPayoutUsd: formatDecimal(maxPayout),
    maxProfitUsd: formatDecimal(maxProfit),
    settlementState: 'settled',
    realizedPayoutUsd: formatDecimal(payout),
    realizedPnlUsd: formatDecimal(pnl),
  })
}
