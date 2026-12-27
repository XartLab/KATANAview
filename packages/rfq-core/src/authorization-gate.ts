// SPDX-License-Identifier: AGPL-3.0-only
// Fail-closed RFQ acceptance authorization gate (#2629, #2445, #2031).
// Selecting a quote ONLY produces a PendingAuthorizationAction; pre-confirmation
// invariants re-verify provider capability, permissionVersion, TTL expiry, and lock state.

import {
  err,
  ok,
  tradingError,
  type EpochMs,
  type Result,
  type TradingError,
} from '@katanaview/domain-primitives'
import type {
  PendingAuthorizationAction,
  RfqProviderCapabilities,
  RfqQuote,
  RfqRequest,
} from './types.ts'

export interface PrepareRfqAuthorizationInput {
  readonly actionId: string
  readonly capabilities: RfqProviderCapabilities
  readonly request: RfqRequest
  readonly quote: RfqQuote
  readonly nowMs: EpochMs
}

export interface LiveAuthorizationState {
  readonly capabilities: RfqProviderCapabilities
  readonly quote: RfqQuote
  readonly gatewayTradeLocked: boolean
  readonly riskGuardBlockedReason: string | null
  readonly nowMs: EpochMs
}

function checkCapabilityAllowsRequest(
  capabilities: RfqProviderCapabilities,
  request: RfqRequest,
): TradingError | null {
  if (!capabilities.supportsRfq) {
    return tradingError(
      'RFQ_UNAVAILABLE',
      capabilities.unavailableReason ?? 'Provider does not support RFQ',
      'capabilities.supportsRfq',
    )
  }
  if (capabilities.acceptMode === 'none') {
    return tradingError(
      'RFQ_UNAVAILABLE',
      'Provider does not expose an authorized RFQ quote acceptance endpoint',
      'capabilities.acceptMode',
    )
  }
  if (capabilities.accountScope !== request.accountId) {
    return tradingError(
      'PERMISSION_CHANGED',
      'Provider capability account scope does not match request accountId',
      'accountId',
    )
  }
  if (capabilities.productSupport[request.productKind] !== 'supported') {
    return tradingError(
      'RFQ_UNAVAILABLE',
      `Product kind ${request.productKind} is ${capabilities.productSupport[request.productKind]}`,
      'productKind',
    )
  }
  if (request.productKind === 'multi_leg_basket' && !capabilities.supportsBasket) {
    return tradingError('RFQ_UNAVAILABLE', 'Provider does not support multi-leg basket RFQ', 'supportsBasket')
  }
  if (request.quoteMode === 'spread_to_fix' && !capabilities.supportsSpreadToFix) {
    return tradingError('RFQ_UNAVAILABLE', 'Provider does not support Spread-to-Fix quoting', 'supportsSpreadToFix')
  }
  return null
}

/**
 * Converts an eligible quote selection into a PendingAuthorizationAction.
 * Never executes or commits fills directly.
 */
export function prepareRfqAuthorization(
  input: PrepareRfqAuthorizationInput,
): Result<PendingAuthorizationAction, TradingError> {
  const capErr = checkCapabilityAllowsRequest(input.capabilities, input.request)
  if (capErr) return err(capErr)

  if (input.capabilities.permissionVersion !== input.request.permissionVersion) {
    return err(
      tradingError(
        'PERMISSION_CHANGED',
        'Account permission version changed since RFQ request creation',
        'permissionVersion',
      ),
    )
  }
  if (input.quote.requestId !== input.request.requestId) {
    return err(tradingError('QUOTE_NOT_COMPARABLE', 'Quote requestId does not match request', 'quoteId'))
  }
  if (input.quote.status !== 'received') {
    return err(tradingError('QUOTE_NOT_COMPARABLE', `Quote status is ${input.quote.status}`, 'status'))
  }
  if (Number(input.nowMs) >= Number(input.quote.expiresAtMs)) {
    return err(tradingError('QUOTE_EXPIRED', 'LP quote has already expired prior to authorization', 'expiresAtMs'))
  }

  return ok({
    actionId: input.actionId,
    actionKind: 'rfq_accept_quote',
    requestId: input.request.requestId,
    quoteId: input.quote.quoteId,
    quoteVersion: input.quote.quoteVersion,
    lpId: input.quote.lpId,
    accountId: input.request.accountId,
    providerId: input.capabilities.providerId,
    permissionVersion: input.capabilities.permissionVersion,
    quoteExpiresAtMs: input.quote.expiresAtMs,
    requestedQty: input.request.requestedQty,
    createdAtMs: input.nowMs,
    requiresGatewayLockCheck: true,
    requiresRiskGuardCheck: true,
    ...(input.request.basketId !== undefined ? { basketId: input.request.basketId } : {}),
  })
}

/**
 * Re-verifies all fail-closed invariants right before sending an accept instruction.
 * If expiry, permissionVersion, trade lock, or risk guard changed, refuses without retry.
 */
export function verifyPreConfirmInvariants(
  action: PendingAuthorizationAction,
  live: LiveAuthorizationState,
): Result<PendingAuthorizationAction, TradingError> {
  if (live.gatewayTradeLocked) {
    return err(tradingError('RISK_REJECTED', 'Global execution gateway trade lock is engaged', 'tradeLock'))
  }
  if (live.riskGuardBlockedReason !== null) {
    return err(tradingError('RISK_REJECTED', live.riskGuardBlockedReason, 'riskGuard'))
  }
  if (!live.capabilities.supportsRfq || live.capabilities.acceptMode === 'none') {
    return err(tradingError('RFQ_UNAVAILABLE', 'Provider RFQ accept capability revoked', 'capabilities'))
  }
  if (live.capabilities.permissionVersion !== action.permissionVersion) {
    return err(
      tradingError(
        'PERMISSION_CHANGED',
        'Account permissions changed before confirmation; do not accept or resubmit',
        'permissionVersion',
      ),
    )
  }
  if (
    live.quote.quoteId !== action.quoteId ||
    live.quote.quoteVersion !== action.quoteVersion ||
    live.quote.lpId !== action.lpId
  ) {
    return err(tradingError('STALE_SEQUENCE', 'Live quote identity or version drifted', 'quoteVersion'))
  }
  if (live.quote.status !== 'received') {
    return err(tradingError('QUOTE_NOT_COMPARABLE', `Quote is no longer active (${live.quote.status})`, 'status'))
  }
  if (Number(live.nowMs) >= Number(action.quoteExpiresAtMs) || Number(live.nowMs) >= Number(live.quote.expiresAtMs)) {
    return err(tradingError('QUOTE_EXPIRED', 'Quote expired before confirmation; aborting without retry', 'expiresAtMs'))
  }
  return ok(action)
}
