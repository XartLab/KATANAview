import {
  evaluateIntent,
  initialLockState,
  relock as relockTrading,
  unlock as unlockTrading,
  type OrderIntent,
  type RiskGateVerdict,
  type TradingLockState,
} from './risk-gate'

export type ExecutionSource = 'dom' | 'trade_ticket' | 'hotkey' | 'tv_terminal' | 'server_api'

export type ExecutionAuditMetadata = {
  mode: 'PAPER' | 'LIVE'
  clientOrderId: string
  idempotencyKey: string
  actorId: string
  requestId: string
}

export type PaperExecutionAdmission = {
  decision: 'ADMITTED_FOR_SIMULATION' | 'REJECTED'
  reason: string
  wasConfirmed: boolean
  sequence?: number
}


export type ExecutionAttempt = {
  sequence: number
  source: ExecutionSource
  intent: OrderIntent
  verdict: RiskGateVerdict | PaperExecutionAdmission
  metadata?: ExecutionAuditMetadata
}

export type ExecutionGatewaySnapshot = {
  lock: TradingLockState
  sequence: number
  attempts: readonly ExecutionAttempt[]
}

export type ExecutionGateway = {
  getSnapshot: () => ExecutionGatewaySnapshot
  getLockState: () => TradingLockState
  getAuditRecords: () => readonly ExecutionAttempt[]
  subscribe: (listener: () => void) => () => void
  preview: (source: ExecutionSource, intent: OrderIntent) => RiskGateVerdict
  submit: (source: ExecutionSource, intent: OrderIntent) => RiskGateVerdict
  /**
   * Server-only paper admission. This is intentionally separate from submit(),
   * whose P0 RiskGate behavior remains fail-closed for legacy UI intents.
   */
  submitPaper: (
    source: ExecutionSource,
    intent: OrderIntent,
    metadata: ExecutionAuditMetadata,
  ) => PaperExecutionAdmission
  unlock: () => TradingLockState
  relock: () => TradingLockState
}

export type ExecutionGatewayOptions = {
  auditCapacity?: number
  paperMaxQty?: number
  paperMaxNotional?: number
}

const DEFAULT_AUDIT_CAPACITY = 100
const DEFAULT_PAPER_MAX_QTY = 100_000
const DEFAULT_PAPER_MAX_NOTIONAL = 1_000_000
const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/
const SAFE_SYMBOL = /^[A-Za-z0-9._:/-]{1,64}$/

function validAuditMetadata(metadata: ExecutionAuditMetadata): boolean {
  return Boolean(metadata)
    && metadata.mode === 'PAPER'
    && typeof metadata.clientOrderId === 'string'
    && typeof metadata.idempotencyKey === 'string'
    && typeof metadata.actorId === 'string'
    && typeof metadata.requestId === 'string'
    && SAFE_ID.test(metadata.clientOrderId)
    && SAFE_ID.test(metadata.idempotencyKey)
    && metadata.actorId.trim().length > 0
    && metadata.requestId.trim().length > 0
}

function validPaperIntent(intent: OrderIntent, maxQty: number, maxNotional: number): boolean {
  if (!intent || (intent.kind !== 'market' && intent.kind !== 'limit')) return false
  if (!SAFE_SYMBOL.test(intent.symbol) || (intent.side !== 'buy' && intent.side !== 'sell')) return false
  if (typeof intent.qty !== 'number' || !Number.isFinite(intent.qty) || intent.qty <= 0 || intent.qty > maxQty) return false
  if (intent.kind === 'limit') {
    if (typeof intent.price !== 'number' || !Number.isFinite(intent.price) || intent.price <= 0) return false
    if (intent.qty * intent.price > maxNotional) return false
  } else if (intent.price !== undefined) return false
  return true
}


function sameLock(left: TradingLockState, right: TradingLockState): boolean {
  return left.locked === right.locked && left.mode === right.mode
}

/**
 * Per-Terminal execution authority. RiskGate continues to own policy; this
 * store owns the shared lock, source identity, ordering and bounded evidence.
 */
export function createExecutionGateway(options: ExecutionGatewayOptions = {}): ExecutionGateway {
  const auditCapacity = Math.max(1, Math.floor(options.auditCapacity ?? DEFAULT_AUDIT_CAPACITY))
  const paperMaxQty = options.paperMaxQty ?? DEFAULT_PAPER_MAX_QTY
  const paperMaxNotional = options.paperMaxNotional ?? DEFAULT_PAPER_MAX_NOTIONAL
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
    getLockState: () => snapshot.lock,
    getAuditRecords: () => snapshot.attempts,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    preview: (_source, intent) => evaluateIntent(intent, snapshot.lock),
    submit: (source, intent) => {
      const verdict = evaluateIntent(intent, snapshot.lock)
      const sequence = snapshot.sequence + 1
      const attempt: ExecutionAttempt = { sequence, source, intent: { ...intent }, verdict }
      const attempts = [...snapshot.attempts, attempt].slice(-auditCapacity)
      publish({ ...snapshot, sequence, attempts })
      return verdict
    },
    submitPaper: (source, intent, metadata) => {
      if (source !== 'server_api') {
        return { decision: 'REJECTED', reason: 'paper admission is server-only', wasConfirmed: false }
      }
      if (!validAuditMetadata(metadata)) {
        return { decision: 'REJECTED', reason: 'paper admission requires complete audit metadata', wasConfirmed: false }
      }
      if (!validPaperIntent(intent, paperMaxQty, paperMaxNotional)) {
        return { decision: 'REJECTED', reason: 'paper intent schema or limits rejected', wasConfirmed: false }
      }
      if (snapshot.lock.mode !== 'PAPER') {
        return { decision: 'REJECTED', reason: 'Paper execution requires the PAPER account', wasConfirmed: false }
      }
      if (snapshot.lock.locked) {
        return { decision: 'REJECTED', reason: '交易锁定：paper dry-run was not admitted', wasConfirmed: false }
      }
      const sequence = snapshot.sequence + 1
      const admission: PaperExecutionAdmission = {
        decision: 'ADMITTED_FOR_SIMULATION',
        reason: 'Paper intent admitted for simulation by Execution Gateway; no order was sent',
        wasConfirmed: false,
        sequence,
      }
      const attempt: ExecutionAttempt = {
        sequence,
        source,
        intent: { ...intent },
        verdict: admission,
        metadata: { ...metadata, mode: 'PAPER' },
      }
      const attempts = [...snapshot.attempts, attempt].slice(-auditCapacity)
      publish({ ...snapshot, sequence, attempts })
      return admission
    },
    unlock: () => transitionLock(unlockTrading),
    relock: () => transitionLock(relockTrading),
  }
}
