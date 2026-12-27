// SPDX-License-Identifier: AGPL-3.0-only
// External @tanstack/react-store controller for composable read-only RFQ workbench views (#2629, #2031).
// Strictly separates discrete OTC LP quotes from continuous L2 orderbooks and confirmed fills.

import { Store } from '@tanstack/react-store'
import type { EpochMs, RfqQuoteId } from '@katanaview/domain-primitives'
import {
  allocateRfqReceipt,
  analyzeRfqTca,
  compareRfqQuotes,
  computeConfirmedOtcPositionSummary,
  evaluateSpreadToFix,
  prepareRfqAuthorization,
  reconcileRfqReceipts,
  summarizeCounterpartyCredit,
  toLedgerCashflowEntries,
  type AllocationTarget,
  type ConfirmedOtcPositionSummary,
  type CounterpartyCreditExposure,
  type FixingPublication,
  type PendingAuthorizationAction,
  type ReconciledRfqBasket,
  type RfqAllocationResult,
  type RfqExecutionReceipt,
  type RfqLedgerCashflowProjection,
  type RfqProviderCapabilities,
  type RfqQuote,
  type RfqQuoteComparisonResult,
  type RfqRequest,
  type RfqTcaReport,
  type SettlementRecord,
  type SpreadToFixValuation,
} from '@katanaview/rfq-core'

export interface RfqWorkbenchViewState {
  readonly capabilities: RfqProviderCapabilities | null
  readonly activeRequest: RfqRequest | null
  readonly quotes: readonly RfqQuote[]
  readonly fixings: readonly FixingPublication[]
  readonly receipts: readonly RfqExecutionReceipt[]
  readonly settlements: readonly SettlementRecord[]
  readonly allocationTargets: readonly AllocationTarget[]
  readonly selectedQuoteId: RfqQuoteId | null
  readonly asOfMs: EpochMs
  readonly comparison: RfqQuoteComparisonResult | null
  readonly spreadToFixValuations: Readonly<Record<string, SpreadToFixValuation>>
  readonly reconciledBasket: ReconciledRfqBasket | null
  readonly confirmedOtcSummary: ConfirmedOtcPositionSummary | null
  readonly tcaReport: RfqTcaReport | null
  readonly allocations: readonly RfqAllocationResult[]
  readonly creditExposures: readonly CounterpartyCreditExposure[]
  readonly cashflowProjections: readonly RfqLedgerCashflowProjection[]
  readonly pendingAction: PendingAuthorizationAction | null
  readonly authorizationError: string | null
}

export interface RfqViewController {
  readonly store: Store<RfqWorkbenchViewState>
  setCapabilities(capabilities: RfqProviderCapabilities | null): void
  loadSnapshot(input: {
    readonly capabilities: RfqProviderCapabilities | null
    readonly request: RfqRequest | null
    readonly quotes: readonly RfqQuote[]
    readonly fixings?: readonly FixingPublication[]
    readonly receipts?: readonly RfqExecutionReceipt[]
    readonly settlements?: readonly SettlementRecord[]
    readonly allocationTargets?: readonly AllocationTarget[]
    readonly asOfMs: EpochMs
  }): void
  advanceClock(asOfMs: EpochMs): void
  selectQuoteForAuthorization(quoteId: RfqQuoteId, actionId: string): void
  clearPendingAuthorization(): void
}

function recomputeDerived(base: RfqWorkbenchViewState): RfqWorkbenchViewState {
  const comparison =
    base.activeRequest !== null ? compareRfqQuotes(base.activeRequest, base.quotes, base.asOfMs) : null

  const spreadToFixValuations: Record<string, SpreadToFixValuation> = {}
  for (const q of base.quotes) {
    if (q.quoteMode === 'spread_to_fix') {
      spreadToFixValuations[String(q.quoteId)] = evaluateSpreadToFix(q, base.fixings, base.asOfMs)
    }
  }

  const reqReceipts =
    base.activeRequest !== null
      ? base.receipts.filter((r) => r.requestId === base.activeRequest?.requestId)
      : []
  const reconciledBasket = reqReceipts.length > 0 ? reconcileRfqReceipts(reqReceipts) : null
  const expectedLegs = base.activeRequest?.legs.map((l) => l.legId) ?? []
  const confirmedOtcSummary =
    base.activeRequest?.productKind === 'options_otc' && reqReceipts.length > 0
      ? computeConfirmedOtcPositionSummary(expectedLegs, reqReceipts)
      : null

  const targetQuoteId = base.selectedQuoteId ?? comparison?.bestQuote?.quote.quoteId ?? null
  const tcaReport =
    base.activeRequest !== null && targetQuoteId !== null
      ? analyzeRfqTca({
          request: base.activeRequest,
          quotes: base.quotes,
          selectedQuoteId: targetQuoteId,
          quoteSelectionAtMs: base.activeRequest.createdAtMs,
          evaluatedAtMs: base.asOfMs,
          receipts: reqReceipts,
          fixings: base.fixings,
          settlements: base.settlements,
        })
      : null

  const allocations: RfqAllocationResult[] = []
  if (reqReceipts.length > 0 && base.allocationTargets.length > 0) {
    for (const receipt of reqReceipts) {
      const alloc = allocateRfqReceipt(receipt, base.allocationTargets)
      if (alloc.ok) allocations.push(alloc.value)
    }
  }
  const creditExposures = summarizeCounterpartyCredit(base.settlements)
  const cashflowProjections = toLedgerCashflowEntries(base.settlements)

  return {
    ...base,
    comparison,
    spreadToFixValuations,
    reconciledBasket,
    confirmedOtcSummary,
    tcaReport,
    allocations,
    creditExposures,
    cashflowProjections,
  }
}

export function createRfqViewController(initialNowMs: EpochMs): RfqViewController {
  const initialState: RfqWorkbenchViewState = {
    capabilities: null,
    activeRequest: null,
    quotes: [],
    fixings: [],
    receipts: [],
    settlements: [],
    allocationTargets: [],
    selectedQuoteId: null,
    asOfMs: initialNowMs,
    comparison: null,
    spreadToFixValuations: {},
    reconciledBasket: null,
    confirmedOtcSummary: null,
    tcaReport: null,
    allocations: [],
    creditExposures: [],
    cashflowProjections: [],
    pendingAction: null,
    authorizationError: null,
  }

  const store = new Store<RfqWorkbenchViewState>(initialState)

  return {
    store,

    setCapabilities(capabilities: RfqProviderCapabilities | null): void {
      store.setState((prev) =>
        recomputeDerived({
          ...prev,
          capabilities,
          pendingAction: null,
          authorizationError: null,
        }),
      )
    },

    loadSnapshot(input): void {
      store.setState((prev) =>
        recomputeDerived({
          ...prev,
          capabilities: input.capabilities,
          activeRequest: input.request,
          quotes: input.quotes,
          fixings: input.fixings ?? [],
          receipts: input.receipts ?? [],
          settlements: input.settlements ?? [],
          allocationTargets: input.allocationTargets ?? [],
          asOfMs: input.asOfMs,
          pendingAction: null,
          authorizationError: null,
        }),
      )
    },

    advanceClock(asOfMs: EpochMs): void {
      store.setState((prev) =>
        recomputeDerived({
          ...prev,
          asOfMs,
          pendingAction:
            prev.pendingAction !== null && Number(asOfMs) >= Number(prev.pendingAction.quoteExpiresAtMs)
              ? null
              : prev.pendingAction,
        }),
      )
    },

    selectQuoteForAuthorization(quoteId: RfqQuoteId, actionId: string): void {
      store.setState((prev) => {
        if (!prev.capabilities || !prev.activeRequest) {
          return {
            ...prev,
            pendingAction: null,
            authorizationError: 'RFQ provider capability or active request is unavailable',
          }
        }
        const quote = prev.quotes.find((q) => q.quoteId === quoteId)
        if (!quote) {
          return {
            ...prev,
            pendingAction: null,
            authorizationError: 'Selected LP quote was not found',
          }
        }
        const prepared = prepareRfqAuthorization({
          actionId,
          capabilities: prev.capabilities,
          request: prev.activeRequest,
          quote,
          nowMs: prev.asOfMs,
        })
        if (!prepared.ok) {
          return recomputeDerived({
            ...prev,
            selectedQuoteId: quoteId,
            pendingAction: null,
            authorizationError: prepared.error.message,
          })
        }
        return recomputeDerived({
          ...prev,
          selectedQuoteId: quoteId,
          pendingAction: prepared.value,
          authorizationError: null,
        })
      })
    },

    clearPendingAuthorization(): void {
      store.setState((prev) => ({
        ...prev,
        pendingAction: null,
        authorizationError: null,
      }))
    },
  }
}
