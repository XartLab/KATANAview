// SPDX-License-Identifier: AGPL-3.0-only
// Runtime and replay L0 trace invariant verifiers mirroring:
//   - specs/order-reports/OrderReports.tla
//   - specs/rfq-lifecycle/RfqLifecycle.tla
//   - specs/execution-gateway/ExecutionGateway.tla
//   - specs/venue-reconciliation/VenueReconciliation.tla

export interface TraceInvariantViolation {
  readonly eventIndex: number
  readonly invariant: string
  readonly detail: string
}

export interface TraceInvariantReport {
  readonly spec: 'OrderReports' | 'RfqLifecycle' | 'ExecutionGateway' | 'VenueReconciliation'
  readonly passed: boolean
  readonly checkedEvents: number
  readonly violations: readonly TraceInvariantViolation[]
}

export type OrderReportState = 'working' | 'partial' | 'filled' | 'canceled'

export interface OrderReportTraceEvent {
  readonly orderId: string
  readonly state: OrderReportState
  readonly filledQty: number
}

const ORDER_STATE_RANK: Record<OrderReportState, number> = {
  working: 0,
  partial: 1,
  filled: 2,
  canceled: 2,
}

/**
 * Verifies monotonic fill progress and order-state rank across live or replay reports
 * (specs/order-reports/OrderReports.tla: FilledNeverRegresses, StateNeverRegresses).
 */
export function verifyOrderReportTrace(
  events: readonly OrderReportTraceEvent[],
): TraceInvariantReport {
  const violations: TraceInvariantViolation[] = []
  const peaks = new Map<string, { peakFill: number; peakRank: number; terminalState: OrderReportState | null }>()

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]
    if (!ev) continue
    const rank = ORDER_STATE_RANK[ev.state]
    const prev = peaks.get(ev.orderId) ?? { peakFill: 0, peakRank: 0, terminalState: null }

    if (ev.filledQty < prev.peakFill) {
      violations.push({
        eventIndex: i,
        invariant: 'FilledNeverRegresses',
        detail: `order=${ev.orderId} filledQty=${ev.filledQty} regressed below peak=${prev.peakFill}`,
      })
    }
    if (rank < prev.peakRank) {
      violations.push({
        eventIndex: i,
        invariant: 'StateNeverRegresses',
        detail: `order=${ev.orderId} state=${ev.state} (rank ${rank}) regressed below peakRank=${prev.peakRank}`,
      })
    }
    if (prev.terminalState !== null && prev.terminalState !== ev.state) {
      violations.push({
        eventIndex: i,
        invariant: 'StateNeverRegresses',
        detail: `order=${ev.orderId} mutated terminal state ${prev.terminalState} to ${ev.state}`,
      })
    }

    peaks.set(ev.orderId, {
      peakFill: Math.max(prev.peakFill, ev.filledQty),
      peakRank: Math.max(prev.peakRank, rank),
      terminalState: rank === 2 ? (prev.terminalState ?? ev.state) : prev.terminalState,
    })
  }

  return {
    spec: 'OrderReports',
    passed: violations.length === 0,
    checkedEvents: events.length,
    violations,
  }
}

export interface RfqLifecycleTraceEvent {
  readonly requestId: string
  readonly kind: 'prepare_auth' | 'confirm_fill'
  readonly nowMs: number
  readonly quoteExpiresAtMs: number
  readonly quoteStatus: 'received' | 'expired' | 'withdrawn' | 'cancelled' | 'rejected'
  readonly permissionVersion: number
  readonly gatewayTradeLocked: boolean
}

/**
 * Verifies single-fill idempotency, TTL non-expiry, lock fail-closed, and permission-version
 * stability across RFQ authorization and execution traces (specs/rfq-lifecycle/RfqLifecycle.tla).
 */
export function verifyRfqLifecycleTrace(
  events: readonly RfqLifecycleTraceEvent[],
): TraceInvariantReport {
  const violations: TraceInvariantViolation[] = []
  const preparedPerm = new Map<string, number>()
  const fillCount = new Map<string, number>()

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]
    if (!ev) continue
    if (ev.kind === 'prepare_auth') {
      preparedPerm.set(ev.requestId, ev.permissionVersion)
      continue
    }

    const nextFills = (fillCount.get(ev.requestId) ?? 0) + 1
    fillCount.set(ev.requestId, nextFills)

    if (nextFills > 1) {
      violations.push({
        eventIndex: i,
        invariant: 'SingleFillPerRfq',
        detail: `request=${ev.requestId} recorded fill #${nextFills}`,
      })
    }
    if (ev.quoteStatus !== 'received' || ev.nowMs > ev.quoteExpiresAtMs) {
      violations.push({
        eventIndex: i,
        invariant: 'NoFillAfterExpiry',
        detail: `request=${ev.requestId} filled with status=${ev.quoteStatus} nowMs=${ev.nowMs} expMs=${ev.quoteExpiresAtMs}`,
      })
    }
    if (ev.gatewayTradeLocked) {
      violations.push({
        eventIndex: i,
        invariant: 'NoFillWhileLocked',
        detail: `request=${ev.requestId} filled while gatewayTradeLocked=true`,
      })
    }
    const snapPerm = preparedPerm.get(ev.requestId)
    if (snapPerm === undefined || snapPerm !== ev.permissionVersion) {
      violations.push({
        eventIndex: i,
        invariant: 'NoFillOnPermDrift',
        detail: `request=${ev.requestId} permissionVersion=${ev.permissionVersion} drifted from prepared=${String(snapPerm)}`,
      })
    }
  }

  return {
    spec: 'RfqLifecycle',
    passed: violations.length === 0,
    checkedEvents: events.length,
    violations,
  }
}

export type GatewayLockState = 'unlocked' | 'locked' | 'unreadable'

export interface ExecutionGatewayTraceEvent {
  readonly kind: 'order_accepted' | 'margin_mode_switched' | 'agent_order_executed'
  readonly lockState: GatewayLockState
  readonly exposure: 'increase' | 'reduce' | 'neutral'
  readonly openPositionCount: number
  readonly openOrderCount: number
  readonly humanApproved?: boolean
  readonly approvedDigest?: string | null
  readonly executedDigest?: string | null
}

/**
 * Verifies Execution Gateway safety invariants: fail-closed trade lock (locked or unreadable),
 * margin-mode immutability while positions/orders are open, and unmutated human approval for
 * Agent executions (specs/execution-gateway/ExecutionGateway.tla).
 */
export function verifyExecutionGatewayTrace(
  events: readonly ExecutionGatewayTraceEvent[],
): TraceInvariantReport {
  const violations: TraceInvariantViolation[] = []

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]
    if (!ev) continue
    if (
      (ev.kind === 'order_accepted' || ev.kind === 'agent_order_executed') &&
      ev.exposure === 'increase' &&
      ev.lockState !== 'unlocked'
    ) {
      violations.push({
        eventIndex: i,
        invariant: 'LockedOrUnreadableNeverIncreasesExposure',
        detail: `event=${ev.kind} increased exposure under lockState=${ev.lockState}`,
      })
    }
    if (ev.kind === 'margin_mode_switched' && (ev.openPositionCount > 0 || ev.openOrderCount > 0)) {
      violations.push({
        eventIndex: i,
        invariant: 'NoMarginModeSwitchWhileOpen',
        detail: `margin mode switched with openPositionCount=${ev.openPositionCount} openOrderCount=${ev.openOrderCount}`,
      })
    }
    if (ev.kind === 'agent_order_executed') {
      const digestMatch =
        ev.approvedDigest !== null &&
        ev.approvedDigest !== undefined &&
        ev.executedDigest !== null &&
        ev.executedDigest !== undefined &&
        ev.approvedDigest === ev.executedDigest
      if (!ev.humanApproved || !digestMatch) {
        violations.push({
          eventIndex: i,
          invariant: 'AgentRequiresUnmutatedApproval',
          detail: `agent order executed with humanApproved=${String(ev.humanApproved)} digestMatch=${String(digestMatch)}`,
        })
      }
    }
  }

  return {
    spec: 'ExecutionGateway',
    passed: violations.length === 0,
    checkedEvents: events.length,
    violations,
  }
}

export type VenueReconciliationEvent =
  | { readonly type: 'snapshot_loaded' }
  | { readonly type: 'infer_order_missing'; readonly orderId: string }
  | { readonly type: 'late_fill_arrived'; readonly orderId: string; readonly accepted: boolean }
  | { readonly type: 'exchange_terminal'; readonly orderId: string; readonly status: 'filled' | 'canceled' }
  | { readonly type: 'socket_confirmed'; readonly channel: string; readonly wsKey: string }
  | {
      readonly type: 'socket_closed'
      readonly channel: string
      readonly closedWsKey: string
      readonly clearedConfirmation: boolean
    }
  | { readonly type: 'drawdown_halt_triggered' }
  | { readonly type: 'service_restarted'; readonly haltLatchedAfterRestart: boolean }
  | { readonly type: 'operator_halt_reset' }

/**
 * Verifies venue account stream reconciliation and drawdown-halt persistence invariants
 * (specs/venue-reconciliation/VenueReconciliation.tla: T1, T2, C3, C1).
 */
export function verifyVenueReconciliationTrace(
  events: readonly VenueReconciliationEvent[],
): TraceInvariantReport {
  const violations: TraceInvariantViolation[] = []
  let snapshotLoaded = false
  let haltLatched = false
  const orderState = new Map<string, 'working' | 'inferred_closed' | 'exchange_terminal'>()
  const confirmedKeyByChannel = new Map<string, string>()

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]
    if (!ev) continue

    if (ev.type === 'snapshot_loaded') {
      snapshotLoaded = true
    } else if (ev.type === 'infer_order_missing') {
      if (!snapshotLoaded) {
        violations.push({
          eventIndex: i,
          invariant: 'NoPrematureCancelBeforeSnapshot',
          detail: `order=${ev.orderId} inferred missing before full venue snapshot loaded`,
        })
      }
      if (orderState.get(ev.orderId) !== 'exchange_terminal') {
        orderState.set(ev.orderId, 'inferred_closed')
      }
    } else if (ev.type === 'late_fill_arrived') {
      const current = orderState.get(ev.orderId) ?? 'working'
      if (current === 'inferred_closed' && !ev.accepted) {
        violations.push({
          eventIndex: i,
          invariant: 'LateFillReconcilesFromInferredClose',
          detail: `order=${ev.orderId} rejected late exchange fill while only locally inferred_closed`,
        })
      } else if (ev.accepted) {
        orderState.set(ev.orderId, 'exchange_terminal')
      }
    } else if (ev.type === 'exchange_terminal') {
      orderState.set(ev.orderId, 'exchange_terminal')
    } else if (ev.type === 'socket_confirmed') {
      confirmedKeyByChannel.set(ev.channel, ev.wsKey)
    } else if (ev.type === 'socket_closed') {
      const activeKey = confirmedKeyByChannel.get(ev.channel)
      if (activeKey !== undefined && activeKey !== ev.closedWsKey && ev.clearedConfirmation) {
        violations.push({
          eventIndex: i,
          invariant: 'OldSocketClosePreservesNewSocketKey',
          detail: `channel=${ev.channel} close of ${ev.closedWsKey} cleared active confirmation for ${activeKey}`,
        })
      }
      if (activeKey === ev.closedWsKey || ev.clearedConfirmation) {
        confirmedKeyByChannel.delete(ev.channel)
      }
    } else if (ev.type === 'drawdown_halt_triggered') {
      haltLatched = true
    } else if (ev.type === 'service_restarted') {
      snapshotLoaded = false
      confirmedKeyByChannel.clear()
      if (haltLatched && !ev.haltLatchedAfterRestart) {
        violations.push({
          eventIndex: i,
          invariant: 'DrawdownHaltSurvivesRestart',
          detail: 'latched drawdown halt was cleared across service restart without explicit operator reset',
        })
      }
      haltLatched = ev.haltLatchedAfterRestart
    } else if (ev.type === 'operator_halt_reset') {
      haltLatched = false
    }
  }

  return {
    spec: 'VenueReconciliation',
    passed: violations.length === 0,
    checkedEvents: events.length,
    violations,
  }
}
