// SPDX-License-Identifier: AGPL-3.0-only
// Strict institutional OTC RFQ domain types aligned with KATANAview #2629, #2043, #2445,
// #2627, #2031, #2316, #1992, #2025, #2030, #2038 and Talos RFQ Platform specifications.
// Hard invariant: RfqRequest, RfqQuote, RfqDecision, and RfqExecutionReceipt are disjoint.

import type {
  AccountId,
  AllocationId,
  BasketId,
  BenchmarkId,
  EpochMs,
  LpId,
  ReceiptId,
  RfqQuoteId,
  RfqRequestId,
  SettlementId,
  SymbolId,
} from '@katanaview/domain-primitives'

export type RfqProtocolKind = 'otc_rfq' | 'exchange_multileg'

export type RfqProviderCategory =
  | 'otc_rfq'
  | 'otc_streaming'
  | 'custody_settlement'
  | 'prime_broker'
  | 'exchange'

export type RfqProductKind =
  | 'spot'
  | 'multi_leg_basket'
  | 'options_otc'
  | 'block_otc'
  | 'prediction_market'
  | 'loan'
  | 'repo'
  | 'forward'

export type RfqProductSupportStatus = 'supported' | 'unavailable' | 'coming_soon_unsupported'

export type RfqSide = 'buy' | 'sell'

export type RfqQuoteMode = 'firm_price' | 'indicative_price' | 'spread_to_fix'

export type RfqQuoteStatus =
  | 'submitted'
  | 'partial'
  | 'received'
  | 'expired'
  | 'cancelled'
  | 'withdrawn'
  | 'rejected'

export type RfqLegReceiptStatus =
  | 'acknowledged'
  | 'filled'
  | 'partial'
  | 'rejected'
  | 'expired'
  | 'unknown'

export type RfqSettlementStatus =
  | 'unsettled'
  | 'instructed'
  | 'partially_settled'
  | 'settled'
  | 'disputed'
  | 'failed'
  | 'unknown'

export type OptionRight = 'call' | 'put'

export interface OptionGreeksSnapshot {
  readonly delta: string | null
  readonly gamma: string | null
  readonly vega: string | null
  readonly theta: string | null
  readonly iv: string | null
  readonly source: 'provider_reported' | 'exchange_reported' | 'unknown'
}

export interface OptionLegDetails {
  readonly underlying: SymbolId
  readonly strike: string
  readonly expiryMs: EpochMs
  readonly right: OptionRight
  readonly contractMultiplier: string
  readonly greeks?: OptionGreeksSnapshot
}

export interface SpreadToFixSpec {
  readonly benchmarkId: BenchmarkId
  readonly benchmarkSource: string
  readonly fixingWindowStartMs: EpochMs
  readonly fixingWindowEndMs: EpochMs
  readonly expectedPublishAtMs: EpochMs
  readonly spreadUnit: 'bps'
  readonly formula: 'fix_times_one_plus_signed_bps'
}

export interface FixingPublication {
  readonly benchmarkId: BenchmarkId
  readonly fixingWindowStartMs: EpochMs
  readonly fixingWindowEndMs: EpochMs
  readonly publishedAtMs: EpochMs
  readonly fixValue: string
  readonly revision: number
  readonly supersedesRevision?: number
}

export interface RfqProviderCapabilities {
  readonly providerId: string
  readonly providerCategory: RfqProviderCategory
  readonly accountScope: AccountId
  readonly market: string
  readonly supportsRfq: boolean
  readonly supportsBasket: boolean
  readonly supportsSpreadToFix: boolean
  readonly supportsOptionsOtc: boolean
  readonly acceptMode: 'none' | 'manual_accept' | 'rule_accept' | 'manual_or_rule_accept'
  readonly settlementSupported: boolean
  readonly productSupport: Readonly<Record<RfqProductKind, RfqProductSupportStatus>>
  readonly permissionVersion: number
  readonly unavailableReason: string | null
  readonly declaredAtMs: EpochMs
}

export interface RfqLegSpec {
  readonly legId: string
  readonly instrument: SymbolId
  readonly side: RfqSide
  readonly requestedQty: string
  readonly unit: string
  readonly quoteCurrency: string
  readonly option?: OptionLegDetails
  readonly spreadToFix?: SpreadToFixSpec
}

export interface RfqRequest {
  readonly protocolKind: 'otc_rfq'
  readonly requestId: RfqRequestId
  readonly basketId?: BasketId
  readonly accountId: AccountId
  readonly providerId: string
  readonly productKind: RfqProductKind
  readonly quoteMode: RfqQuoteMode
  readonly side: RfqSide
  readonly unit: string
  readonly quoteCurrency: string
  readonly requestedQty: string
  readonly legs: readonly RfqLegSpec[]
  readonly targetLps: readonly LpId[]
  readonly createdAtMs: EpochMs
  readonly strategyId?: string
  readonly intentId?: string
  readonly permissionVersion: number
  readonly spreadToFix?: SpreadToFixSpec
}

export interface RfqQuoteLeg {
  readonly legId: string
  readonly instrument: SymbolId
  readonly side: RfqSide
  readonly unit: string
  readonly quoteCurrency: string
  readonly fillableQty: string
  readonly minQty: string
  /** Null when quoteMode is spread_to_fix prior to fixing publication. */
  readonly price: string | null
  /** Signed spread in bps for spread_to_fix quotes. */
  readonly spreadBps?: string
  readonly feeAmount: string
  readonly feeCurrency: string
}

export interface RfqQuote {
  readonly protocolKind: 'otc_rfq'
  readonly requestId: RfqRequestId
  readonly quoteId: RfqQuoteId
  readonly quoteVersion: number
  readonly lpId: LpId
  readonly productKind: RfqProductKind
  readonly quoteMode: RfqQuoteMode
  readonly side: RfqSide
  readonly unit: string
  readonly quoteCurrency: string
  readonly fillableQty: string
  readonly minQty: string
  /** Firm net unit price (null for spread_to_fix before fixing publication). */
  readonly netPrice: string | null
  /** Signed spread in bps when quoteMode is spread_to_fix. */
  readonly signedSpreadBps?: string
  readonly feeAmount: string
  readonly feeCurrency: string
  readonly legs: readonly RfqQuoteLeg[]
  readonly status: RfqQuoteStatus
  readonly submittedAtMs: EpochMs
  readonly receivedAtMs: EpochMs
  readonly expiresAtMs: EpochMs
  readonly spreadToFix?: SpreadToFixSpec
  readonly statusReason?: string
}

export interface RfqDecision {
  readonly decisionId: string
  readonly requestId: RfqRequestId
  readonly selectedQuoteId: RfqQuoteId | null
  readonly selectedQuoteVersion: number | null
  readonly selectedLpId: LpId | null
  readonly decisionMode: 'manual' | 'rule' | 'rejected_all'
  readonly ruleVersion: string
  readonly permissionVersion: number
  readonly decidedAtMs: EpochMs
  readonly rationale: string
  readonly rejectedQuotes: readonly {
    readonly quoteId: RfqQuoteId
    readonly lpId: LpId
    readonly reasons: readonly string[]
  }[]
}

export interface PendingAuthorizationAction {
  readonly actionId: string
  readonly actionKind: 'rfq_accept_quote'
  readonly requestId: RfqRequestId
  readonly quoteId: RfqQuoteId
  readonly quoteVersion: number
  readonly lpId: LpId
  readonly accountId: AccountId
  readonly providerId: string
  readonly permissionVersion: number
  readonly quoteExpiresAtMs: EpochMs
  readonly requestedQty: string
  readonly createdAtMs: EpochMs
  readonly requiresGatewayLockCheck: true
  readonly requiresRiskGuardCheck: true
  readonly basketId?: BasketId
}

export interface RfqLegReceipt {
  readonly legId: string
  readonly instrument: SymbolId
  readonly side: RfqSide
  readonly requestedQty: string
  readonly filledQty: string
  readonly unfilledQty: string
  readonly unit: string
  readonly quoteCurrency: string
  /** Null when leg is rejected/expired/unknown or fixing unpublished. */
  readonly fillPrice: string | null
  readonly feeAmount: string
  readonly feeCurrency: string
  readonly status: RfqLegReceiptStatus
  readonly settlementStatus: RfqSettlementStatus
  readonly venueRef: string | null
  readonly option?: OptionLegDetails
}

export interface RfqExecutionReceipt {
  readonly protocolKind: 'otc_rfq'
  readonly receiptId: ReceiptId
  readonly idempotencyKey: string
  readonly receiptSeq: number
  readonly requestId: RfqRequestId
  readonly quoteId: RfqQuoteId
  readonly quoteVersion: number
  readonly lpId: LpId
  readonly accountId: AccountId
  readonly basketId?: BasketId
  readonly strategyId?: string
  readonly receivedAtMs: EpochMs
  readonly executedAtMs: EpochMs | null
  readonly settlementStatus: RfqSettlementStatus
  readonly overallStatus: 'confirmed' | 'partial' | 'rejected' | 'expired' | 'pending_verification'
  readonly legs: readonly RfqLegReceipt[]
}

export interface RfqProviderAdapter {
  readonly providerId: string
  getCapabilities(accountId: AccountId): Promise<RfqProviderCapabilities>
  submitRfq?(request: RfqRequest): Promise<readonly RfqQuote[]>
  acceptQuote?(action: PendingAuthorizationAction): Promise<RfqExecutionReceipt>
}

export interface AllocationTarget {
  readonly allocationId: AllocationId
  readonly accountId: AccountId
  readonly strategyId: string
  readonly weightBps: number
}

export interface SettlementRecord {
  readonly settlementId: SettlementId
  readonly receiptId: ReceiptId
  readonly requestId: RfqRequestId
  readonly lpId: LpId
  readonly accountId: AccountId
  readonly currency: string
  readonly grossNotional: string
  readonly feeAmount: string
  readonly fundingAdjustment: string
  readonly status: RfqSettlementStatus
  readonly updatedAtMs: EpochMs
  readonly custodianRef: string | null
}
