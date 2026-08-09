import {
  evaluateIntent,
  initialLockState,
  relock as relockTrading,
  unlock as unlockTrading,
  type OrderIntent,
  type RiskGateVerdict,
  type TradingLockState,
} from './risk-gate'

export type ExecutionSource = 'dom' | 'trade_ticket' | 'hotkey' | 'tv_terminal'

export type ExecutionAttempt = {
  sequence: number
  source: ExecutionSource
  intent: OrderIntent
  verdict: RiskGateVerdict
}

export type ExecutionGatewaySnapshot = {
  lock: TradingLockState
  sequence: number
  attempts: readonly ExecutionAttempt[]
}

export type ExecutionGateway = {
  getSnapshot: () => ExecutionGatewaySnapshot
  subscribe: (listener: () => void) => () => void
  submit: (source: ExecutionSource, intent: OrderIntent) => RiskGateVerdict
  unlock: () => TradingLockState
  relock: () => TradingLockState
}

export type ExecutionGatewayOptions = {
  auditCapacity?: number
}

const DEFAULT_AUDIT_CAPACITY = 100

function sameLock(left: TradingLockState, right: TradingLockState): boolean {
  return left.locked === right.locked && left.mode === right.mode
}

/**
 * Per-Terminal execution authority. RiskGate continues to own policy; this
 * store owns the shared lock, source identity, ordering and bounded evidence.
 */
export function createExecutionGateway(options: ExecutionGatewayOptions = {}): ExecutionGateway {
  const auditCapacity = Math.max(1, Math.floor(options.auditCapacity ?? DEFAULT_AUDIT_CAPACITY))
  const listeners = new Set<() => void>()
  let snapshot: ExecutionGatewaySnapshot = {
    lock: initialLockState(),
    sequence: 0,
    attempts: [],
  }

  const publish = (next: ExecutionGatewaySnapshot) => {
    snapshot = next
    for (const listener of listeners) listener()
  }

  const transitionLock = (transition: (lock: TradingLockState) => TradingLockState) => {
    const nextLock = transition(snapshot.lock)
    if (!sameLock(snapshot.lock, nextLock)) publish({ ...snapshot, lock: nextLock })
    return nextLock
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    submit: (source, intent) => {
      const verdict = evaluateIntent(intent, snapshot.lock)
      const sequence = snapshot.sequence + 1
      const attempt: ExecutionAttempt = { sequence, source, intent: { ...intent }, verdict }
      const attempts = [...snapshot.attempts, attempt].slice(-auditCapacity)
      publish({ ...snapshot, sequence, attempts })
      return verdict
    },
    unlock: () => transitionLock(unlockTrading),
    relock: () => transitionLock(relockTrading),
  }
}
