// SPDX-License-Identifier: AGPL-3.0-only
// Strict runtime Zod schemas for external RFQ provider payloads (#2629, #2038).
// Missing or unprovided external fields remain null/'unknown' rather than zero-filled.

import { z } from 'zod'
import { err, ok, tradingError, type Result, type TradingError } from '@katanaview/domain-primitives'
import type {
  FixingPublication,
  RfqExecutionReceipt,
  RfqProviderCapabilities,
  RfqQuote,
  RfqRequest,
} from './types.ts'

const nonEmptyStr = z.string().trim().min(1).max(128)
const decimalStr = z.string().trim().regex(/^[+-]?\d+(?:\.\d{1,8})?$/)
const nonNegInt = z.number().int().nonnegative()

export const rfqProductKindSchema = z.enum([
  'spot',
  'multi_leg_basket',
  'options_otc',
  'block_otc',
  'prediction_market',
  'loan',
  'repo',
  'forward',
])

export const rfqProductSupportStatusSchema = z.enum([
  'supported',
  'unavailable',
  'coming_soon_unsupported',
])

export const spreadToFixSpecSchema = z.object({
  benchmarkId: nonEmptyStr,
  benchmarkSource: nonEmptyStr,
  fixingWindowStartMs: nonNegInt,
  fixingWindowEndMs: nonNegInt,
  expectedPublishAtMs: nonNegInt,
  spreadUnit: z.literal('bps'),
  formula: z.literal('fix_times_one_plus_signed_bps'),
})

export const fixingPublicationSchema = z.object({
  benchmarkId: nonEmptyStr,
  fixingWindowStartMs: nonNegInt,
  fixingWindowEndMs: nonNegInt,
  publishedAtMs: nonNegInt,
  fixValue: decimalStr,
  revision: z.number().int().positive(),
  supersedesRevision: z.number().int().positive().optional(),
})

export const rfqProviderCapabilitiesSchema = z.object({
  providerId: nonEmptyStr,
  providerCategory: z.enum(['otc_rfq', 'otc_streaming', 'custody_settlement', 'prime_broker', 'exchange']),
  accountScope: nonEmptyStr,
  market: nonEmptyStr,
  supportsRfq: z.boolean(),
  supportsBasket: z.boolean(),
  supportsSpreadToFix: z.boolean(),
  supportsOptionsOtc: z.boolean(),
  acceptMode: z.enum(['none', 'manual_accept', 'rule_accept', 'manual_or_rule_accept']),
  settlementSupported: z.boolean(),
  productSupport: z.object({
    spot: rfqProductSupportStatusSchema,
    multi_leg_basket: rfqProductSupportStatusSchema,
    options_otc: rfqProductSupportStatusSchema,
    block_otc: rfqProductSupportStatusSchema,
    prediction_market: rfqProductSupportStatusSchema,
    loan: rfqProductSupportStatusSchema,
    repo: rfqProductSupportStatusSchema,
    forward: rfqProductSupportStatusSchema,
  }),
  permissionVersion: nonNegInt,
  unavailableReason: z.string().nullable(),
  declaredAtMs: nonNegInt,
})

const optionGreeksSchema = z.object({
  delta: decimalStr.nullable(),
  gamma: decimalStr.nullable(),
  vega: decimalStr.nullable(),
  theta: decimalStr.nullable(),
  iv: decimalStr.nullable(),
  source: z.enum(['provider_reported', 'exchange_reported', 'unknown']),
})

const optionLegDetailsSchema = z.object({
  underlying: nonEmptyStr,
  strike: decimalStr,
  expiryMs: nonNegInt,
  right: z.enum(['call', 'put']),
  contractMultiplier: decimalStr,
  greeks: optionGreeksSchema.optional(),
})

export const rfqLegSpecSchema = z.object({
  legId: nonEmptyStr,
  instrument: nonEmptyStr,
  side: z.enum(['buy', 'sell']),
  requestedQty: decimalStr,
  unit: nonEmptyStr,
  quoteCurrency: nonEmptyStr,
  option: optionLegDetailsSchema.optional(),
  spreadToFix: spreadToFixSpecSchema.optional(),
})

export const rfqRequestSchema = z.object({
  protocolKind: z.literal('otc_rfq'),
  requestId: nonEmptyStr,
  basketId: nonEmptyStr.optional(),
  accountId: nonEmptyStr,
  providerId: nonEmptyStr,
  productKind: rfqProductKindSchema,
  quoteMode: z.enum(['firm_price', 'indicative_price', 'spread_to_fix']),
  side: z.enum(['buy', 'sell']),
  unit: nonEmptyStr,
  quoteCurrency: nonEmptyStr,
  requestedQty: decimalStr,
  legs: z.array(rfqLegSpecSchema).min(1),
  targetLps: z.array(nonEmptyStr).min(1),
  createdAtMs: nonNegInt,
  strategyId: nonEmptyStr.optional(),
  intentId: nonEmptyStr.optional(),
  permissionVersion: nonNegInt,
  spreadToFix: spreadToFixSpecSchema.optional(),
})

export const rfqQuoteLegSchema = z.object({
  legId: nonEmptyStr,
  instrument: nonEmptyStr,
  side: z.enum(['buy', 'sell']),
  unit: nonEmptyStr,
  quoteCurrency: nonEmptyStr,
  fillableQty: decimalStr,
  minQty: decimalStr,
  price: decimalStr.nullable(),
  spreadBps: decimalStr.optional(),
  feeAmount: decimalStr,
  feeCurrency: nonEmptyStr,
})

export const rfqQuoteSchema = z.object({
  protocolKind: z.literal('otc_rfq'),
  requestId: nonEmptyStr,
  quoteId: nonEmptyStr,
  quoteVersion: z.number().int().positive(),
  lpId: nonEmptyStr,
  productKind: rfqProductKindSchema,
  quoteMode: z.enum(['firm_price', 'indicative_price', 'spread_to_fix']),
  side: z.enum(['buy', 'sell']),
  unit: nonEmptyStr,
  quoteCurrency: nonEmptyStr,
  fillableQty: decimalStr,
  minQty: decimalStr,
  netPrice: decimalStr.nullable(),
  signedSpreadBps: decimalStr.optional(),
  feeAmount: decimalStr,
  feeCurrency: nonEmptyStr,
  legs: z.array(rfqQuoteLegSchema).min(1),
  status: z.enum(['submitted', 'partial', 'received', 'expired', 'cancelled', 'withdrawn', 'rejected']),
  submittedAtMs: nonNegInt,
  receivedAtMs: nonNegInt,
  expiresAtMs: nonNegInt,
  spreadToFix: spreadToFixSpecSchema.optional(),
  statusReason: z.string().optional(),
})

export const rfqLegReceiptSchema = z.object({
  legId: nonEmptyStr,
  instrument: nonEmptyStr,
  side: z.enum(['buy', 'sell']),
  requestedQty: decimalStr,
  filledQty: decimalStr,
  unfilledQty: decimalStr,
  unit: nonEmptyStr,
  quoteCurrency: nonEmptyStr,
  fillPrice: decimalStr.nullable(),
  feeAmount: decimalStr,
  feeCurrency: nonEmptyStr,
  status: z.enum(['acknowledged', 'filled', 'partial', 'rejected', 'expired', 'unknown']),
  settlementStatus: z.enum([
    'unsettled',
    'instructed',
    'partially_settled',
    'settled',
    'disputed',
    'failed',
    'unknown',
  ]),
  venueRef: z.string().nullable(),
  option: optionLegDetailsSchema.optional(),
})

export const rfqExecutionReceiptSchema = z.object({
  protocolKind: z.literal('otc_rfq'),
  receiptId: nonEmptyStr,
  idempotencyKey: nonEmptyStr,
  receiptSeq: nonNegInt,
  requestId: nonEmptyStr,
  quoteId: nonEmptyStr,
  quoteVersion: z.number().int().positive(),
  lpId: nonEmptyStr,
  accountId: nonEmptyStr,
  basketId: nonEmptyStr.optional(),
  strategyId: nonEmptyStr.optional(),
  receivedAtMs: nonNegInt,
  executedAtMs: nonNegInt.nullable(),
  settlementStatus: z.enum([
    'unsettled',
    'instructed',
    'partially_settled',
    'settled',
    'disputed',
    'failed',
    'unknown',
  ]),
  overallStatus: z.enum(['confirmed', 'partial', 'rejected', 'expired', 'pending_verification']),
  legs: z.array(rfqLegReceiptSchema).min(1),
})

export function parseProviderCapabilities(input: unknown): Result<RfqProviderCapabilities, TradingError> {
  const parsed = rfqProviderCapabilitiesSchema.safeParse(input)
  if (!parsed.success) {
    return err(tradingError('SCHEMA_MISMATCH', parsed.error.message, 'capabilities'))
  }
  return ok(parsed.data as RfqProviderCapabilities)
}

export function parseRfqRequest(input: unknown): Result<RfqRequest, TradingError> {
  const parsed = rfqRequestSchema.safeParse(input)
  if (!parsed.success) {
    return err(tradingError('SCHEMA_MISMATCH', parsed.error.message, 'rfqRequest'))
  }
  return ok(parsed.data as RfqRequest)
}

export function parseRfqQuote(input: unknown): Result<RfqQuote, TradingError> {
  const parsed = rfqQuoteSchema.safeParse(input)
  if (!parsed.success) {
    return err(tradingError('SCHEMA_MISMATCH', parsed.error.message, 'rfqQuote'))
  }
  return ok(parsed.data as RfqQuote)
}

export function parseRfqExecutionReceipt(input: unknown): Result<RfqExecutionReceipt, TradingError> {
  const parsed = rfqExecutionReceiptSchema.safeParse(input)
  if (!parsed.success) {
    return err(tradingError('SCHEMA_MISMATCH', parsed.error.message, 'rfqExecutionReceipt'))
  }
  return ok(parsed.data as RfqExecutionReceipt)
}

export function parseFixingPublication(input: unknown): Result<FixingPublication, TradingError> {
  const parsed = fixingPublicationSchema.safeParse(input)
  if (!parsed.success) {
    return err(tradingError('SCHEMA_MISMATCH', parsed.error.message, 'fixingPublication'))
  }
  return ok(parsed.data as FixingPublication)
}
