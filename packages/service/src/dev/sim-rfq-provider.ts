// SPDX-License-Identifier: AGPL-3.0-only
// Offline deterministic Simulated LP RFQ Provider conformance harness (#2038, #2629, #2043, #2445).
// Strictly isolated under packages/service/src/dev/ so production bundles never include simulated LP quotes.

import {
  asEpochMs,
  asReceiptId,
  unwrapOr,
  type AccountId,
  type EpochMs,
  type ReceiptId,
} from '@katanaview/domain-primitives'
import {
  buildReceiptIdempotencyKey,
  type PendingAuthorizationAction,
  type RfqExecutionReceipt,
  type RfqLegReceipt,
  type RfqProviderAdapter,
  type RfqProviderCapabilities,
  type RfqQuote,
  type RfqRequest,
} from '@katanaview/rfq-core'

export interface SimRfqScenarioConfig {
  readonly providerId: string
  readonly capabilities: RfqProviderCapabilities
  readonly quotesByRequestId: Readonly<Record<string, readonly RfqQuote[]>>
  readonly legOutcomesByQuoteId?: Readonly<Record<string, Readonly<Record<string, RfqLegReceipt['status']>>>>
  readonly nowMs: () => EpochMs
}

export function createSimulatedRfqProvider(config: SimRfqScenarioConfig): RfqProviderAdapter {
  let seqCounter = 0

  return {
    providerId: config.providerId,

    async getCapabilities(accountId: AccountId): Promise<RfqProviderCapabilities> {
      if (config.capabilities.accountScope !== accountId) {
        return {
          ...config.capabilities,
          accountScope: accountId,
          supportsRfq: false,
          acceptMode: 'none',
          unavailableReason: 'Account is not authorized for simulated LP RFQ provider',
        }
      }
      return config.capabilities
    },

    async submitRfq(request: RfqRequest): Promise<readonly RfqQuote[]> {
      if (!config.capabilities.supportsRfq) {
        return []
      }
      return config.quotesByRequestId[String(request.requestId)] ?? []
    },

    async acceptQuote(action: PendingAuthorizationAction): Promise<RfqExecutionReceipt> {
      seqCounter += 1
      const now = config.nowMs()
      const quotes = config.quotesByRequestId[String(action.requestId)] ?? []
      const matched = quotes.find(
        (q) => q.quoteId === action.quoteId && q.quoteVersion === action.quoteVersion,
      )
      const outcomeMap = config.legOutcomesByQuoteId?.[String(action.quoteId)] ?? {}
      const legs: RfqLegReceipt[] = (matched?.legs ?? []).map((qLeg) => {
        const status: RfqLegReceipt['status'] = outcomeMap[qLeg.legId] ?? 'filled'
        const isFilled = status === 'filled'
        return {
          legId: qLeg.legId,
          instrument: qLeg.instrument,
          side: qLeg.side,
          requestedQty: qLeg.fillableQty,
          filledQty: isFilled ? qLeg.fillableQty : '0',
          unfilledQty: isFilled ? '0' : qLeg.fillableQty,
          unit: qLeg.unit,
          quoteCurrency: qLeg.quoteCurrency,
          fillPrice: isFilled ? qLeg.price : null,
          feeAmount: isFilled ? qLeg.feeAmount : '0',
          feeCurrency: qLeg.feeCurrency,
          status,
          settlementStatus: isFilled ? 'unsettled' : 'unknown',
          venueRef: isFilled ? `sim-fill-${seqCounter}-${qLeg.legId}` : null,
        }
      })

      const allFilled = legs.length > 0 && legs.every((l) => l.status === 'filled')
      const anyFilled = legs.some((l) => l.status === 'filled' || l.status === 'partial')
      const hasUnknown = legs.some((l) => l.status === 'unknown' || l.status === 'acknowledged')
      const overallStatus: RfqExecutionReceipt['overallStatus'] = allFilled
        ? 'confirmed'
        : anyFilled
          ? 'partial'
          : hasUnknown
            ? 'pending_verification'
            : 'rejected'

      const rid = unwrapOr(
        asReceiptId(`sim-rcpt-${seqCounter}`),
        `sim-rcpt-${seqCounter}` as ReceiptId,
      )
      return {
        protocolKind: 'otc_rfq',
        receiptId: rid,
        idempotencyKey: buildReceiptIdempotencyKey(
          action.requestId,
          action.quoteId,
          action.quoteVersion,
          seqCounter,
        ),
        receiptSeq: seqCounter,
        requestId: action.requestId,
        quoteId: action.quoteId,
        quoteVersion: action.quoteVersion,
        lpId: action.lpId,
        accountId: action.accountId,
        ...(action.basketId !== undefined ? { basketId: action.basketId } : {}),
        receivedAtMs: now,
        executedAtMs: anyFilled ? now : null,
        settlementStatus: anyFilled ? 'unsettled' : 'unknown',
        overallStatus,
        legs,
      }
    },
  }
}

export function createUnavailableCapabilities(
  providerId: string,
  accountScope: AccountId,
  reason: string,
  declaredAtMs: number,
): RfqProviderCapabilities {
  return {
    providerId,
    providerCategory: 'exchange',
    accountScope,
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
    unavailableReason: reason,
    declaredAtMs: unwrapOr(asEpochMs(declaredAtMs), declaredAtMs as EpochMs),
  }
}
