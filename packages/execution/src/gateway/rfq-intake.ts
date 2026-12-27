// SPDX-License-Identifier: AGPL-3.0-only
// Single-entrance RFQ authorization, pre-trade mandate enforcement & idempotent receipt intake (#2629, #2445, #2043, #2041, #2626).
// Wired exclusively inside packages/execution/src/gateway.ts so all trade-lock, risk-guard,
// and ledger-write invariants from single-entrance.test.ts remain 100% intact.

import { err, tradingError, type EpochMs, type Result, type TradingError } from '@katanaview/domain-primitives'
import {
  evaluatePreTradeMandateWhatIf,
  reconcileRfqReceipts,
  verifyPreConfirmInvariants,
  type MandateRule,
  type MandateWhatIfResult,
  type PendingAuthorizationAction,
  type PreTradeAccountSnapshot,
  type PreTradeOrderDraft,
  type ReconciledRfqBasket,
  type RfqExecutionReceipt,
  type RfqProviderCapabilities,
  type RfqQuote,
} from '@katanaview/rfq-core'

export interface GatewayRfqIntakeDeps {
  readonly isTradeLocked: () => boolean
  readonly checkAccountRisk: (accountId: string) => string | null
  readonly nowMs: () => EpochMs
}

export interface GatewayRfqController {
  verifyAcceptAction(
    action: PendingAuthorizationAction,
    capabilities: RfqProviderCapabilities,
    liveQuote: RfqQuote,
  ): Result<PendingAuthorizationAction, TradingError>
  evaluateMandateWhatIf(
    draft: PreTradeOrderDraft,
    snapshot: PreTradeAccountSnapshot,
    rules: readonly MandateRule[],
  ): MandateWhatIfResult
  verifyAcceptActionWithMandate(
    action: PendingAuthorizationAction,
    capabilities: RfqProviderCapabilities,
    liveQuote: RfqQuote,
    draft: PreTradeOrderDraft,
    snapshot: PreTradeAccountSnapshot,
    rules: readonly MandateRule[],
  ): Result<{ readonly action: PendingAuthorizationAction; readonly mandate: MandateWhatIfResult }, TradingError>
  ingestReceipt(receipt: RfqExecutionReceipt): ReconciledRfqBasket | null
  getBasketState(requestId: string): ReconciledRfqBasket | null
  listPendingVerifications(): readonly ReconciledRfqBasket[]
}

export function createGatewayRfqIntake(deps: GatewayRfqIntakeDeps): GatewayRfqController {
  const receiptsByRequest = new Map<string, RfqExecutionReceipt[]>()

  return {
    verifyAcceptAction(
      action: PendingAuthorizationAction,
      capabilities: RfqProviderCapabilities,
      liveQuote: RfqQuote,
    ): Result<PendingAuthorizationAction, TradingError> {
      return verifyPreConfirmInvariants(action, {
        capabilities,
        quote: liveQuote,
        gatewayTradeLocked: deps.isTradeLocked(),
        riskGuardBlockedReason: deps.checkAccountRisk(String(action.accountId)),
        nowMs: deps.nowMs(),
      })
    },

    evaluateMandateWhatIf(
      draft: PreTradeOrderDraft,
      snapshot: PreTradeAccountSnapshot,
      rules: readonly MandateRule[],
    ): MandateWhatIfResult {
      return evaluatePreTradeMandateWhatIf(draft, snapshot, rules, Number(deps.nowMs()))
    },

    verifyAcceptActionWithMandate(
      action: PendingAuthorizationAction,
      capabilities: RfqProviderCapabilities,
      liveQuote: RfqQuote,
      draft: PreTradeOrderDraft,
      snapshot: PreTradeAccountSnapshot,
      rules: readonly MandateRule[],
    ): Result<{ readonly action: PendingAuthorizationAction; readonly mandate: MandateWhatIfResult }, TradingError> {
      const pre = verifyPreConfirmInvariants(action, {
        capabilities,
        quote: liveQuote,
        gatewayTradeLocked: deps.isTradeLocked(),
        riskGuardBlockedReason: deps.checkAccountRisk(String(action.accountId)),
        nowMs: deps.nowMs(),
      })
      if (!pre.ok) return pre

      const mandate = evaluatePreTradeMandateWhatIf(draft, snapshot, rules, Number(deps.nowMs()))
      if (!mandate.canExecute) {
        return err(
          tradingError(
            'RISK_REJECTED',
            `Server-side mandate gate rejected draft ${draft.draftId}: ${mandate.overallStatus} (${mandate.staleReason})`,
            'mandate',
          ),
        )
      }
      return { ok: true, value: { action: pre.value, mandate } }
    },

    ingestReceipt(receipt: RfqExecutionReceipt): ReconciledRfqBasket | null {
      const key = String(receipt.requestId)
      const list = receiptsByRequest.get(key) ?? []
      list.push(receipt)
      receiptsByRequest.set(key, list)
      return reconcileRfqReceipts(list)
    },

    getBasketState(requestId: string): ReconciledRfqBasket | null {
      const list = receiptsByRequest.get(requestId)
      if (!list || list.length === 0) return null
      return reconcileRfqReceipts(list)
    },

    listPendingVerifications(): readonly ReconciledRfqBasket[] {
      const pending: ReconciledRfqBasket[] = []
      for (const list of receiptsByRequest.values()) {
        const state = reconcileRfqReceipts(list)
        if (state && state.hasUnverifiedLegs) {
          pending.push(state)
        }
      }
      return pending
    },
  }
}
