// SPDX-License-Identifier: AGPL-3.0-only
// Thin backward-compatible facade over decomposed ledger action modules under ./actions/.
// Preserves all 22 public exports verbatim with zero behavioral changes.

export {
  MAX_REVIEW_NOTE,
  MAX_ROWS,
  MAX_TAG_NAME,
  type AccountSnapshotInput,
  type AccountSnapshotPatch,
  type ActionContext,
  type CashflowInput,
  type InstrumentInput,
  type IntentInput,
  type IntentPatch,
  type LedgerAction,
  type LedgerResult,
  type OrderInput,
  type OrderPatch,
  type ReconcileRunInput,
  type ReconcileRunPatch,
  type StrategyVersionInput,
  type StrategyVersionPatch,
  type TradeInput,
} from './actions/types.ts'
export { bitSnapshotFrom } from './actions/account-meta.ts'
export { runConsistency } from './actions/provenance-reconcile.ts'
export { applyLedgerAction } from './actions/dispatch.ts'
