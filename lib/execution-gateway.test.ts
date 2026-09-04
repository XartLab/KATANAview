import { describe, expect, it, vi } from 'vitest'
import { createExecutionGateway } from './execution-gateway'

describe('Execution Gateway', () => {
  it('owns one observable lock state and applies explicit unlock/relock transitions', () => {
    const gateway = createExecutionGateway()
    const listener = vi.fn()
    const unsubscribe = gateway.subscribe(listener)

    expect(gateway.getSnapshot().lock).toEqual({ locked: true, mode: 'PAPER' })
    gateway.unlock()
    expect(gateway.getSnapshot().lock).toEqual({ locked: false, mode: 'PAPER' })
    gateway.relock()
    expect(gateway.getSnapshot().lock).toEqual({ locked: true, mode: 'PAPER' })
    expect(listener).toHaveBeenCalledTimes(2)

    unsubscribe()
  })


  it('previews risk without adding an audit record and exposes lock/audit views', () => {
    const gateway = createExecutionGateway()
    const intent = { kind: 'market' as const, symbol: 'AAPL', side: 'buy' as const, qty: 1 }

    expect(gateway.preview('trade_ticket', intent).decision).toBe('REJECTED')
    expect(gateway.getLockState()).toEqual({ locked: true, mode: 'PAPER' })
    expect(gateway.getAuditRecords()).toHaveLength(0)
  })
  it('fails closed for P0 both while locked and unlocked', () => {
    const gateway = createExecutionGateway()

    expect(gateway.submit('dom', { kind: 'market', symbol: 'AAPL', side: 'buy', qty: 1 }).decision)
      .toBe('REJECTED')
    gateway.unlock()
    expect(gateway.submit('trade_ticket', { kind: 'limit', symbol: 'AAPL', side: 'sell', qty: 1, price: 250 }).decision)
      .toBe('REJECTED')
  })

  it('records attempts in a source-tagged monotonic audit', () => {
    const gateway = createExecutionGateway()

    gateway.submit('dom', { kind: 'market', symbol: 'AAPL', side: 'buy', qty: 1 })
    gateway.submit('hotkey', { kind: 'cancelAll', symbol: 'AAPL' })

    expect(gateway.getSnapshot().attempts.map(({ sequence, source, intent }) => ({
      sequence,
      source,
      kind: intent.kind,
    }))).toEqual([
      { sequence: 1, source: 'dom', kind: 'market' },
      { sequence: 2, source: 'hotkey', kind: 'cancelAll' },
    ])
  })

  it('bounds audit retention without resetting the monotonic sequence', () => {
    const gateway = createExecutionGateway({ auditCapacity: 2 })

    gateway.submit('dom', { kind: 'market', symbol: 'AAPL' })
    gateway.submit('trade_ticket', { kind: 'market', symbol: 'MSFT' })
    gateway.submit('tv_terminal', { kind: 'market', symbol: 'NVDA' })

    expect(gateway.getSnapshot().sequence).toBe(3)
    expect(gateway.getSnapshot().attempts.map((attempt) => attempt.sequence)).toEqual([2, 3])
  })
  it('admits only validated server paper intents as simulation and records complete audit metadata', () => {
    const gateway = createExecutionGateway({ paperMaxQty: 10, paperMaxNotional: 1_000 })
    const metadata = {
      mode: 'PAPER' as const,
      clientOrderId: 'client-1',
      idempotencyKey: 'idem-1',
      actorId: 'operator-1',
      requestId: 'request-1',
    }
    const intent = { kind: 'limit' as const, symbol: 'AAPL', side: 'buy' as const, qty: 2, price: 100 }

    expect(gateway.submitPaper('server_api', intent, metadata).decision).toBe('REJECTED')
    gateway.unlock()
    expect(gateway.submitPaper('dom', intent, metadata).decision).toBe('REJECTED')
    expect(gateway.submitPaper('server_api', intent, metadata)).toMatchObject({
      decision: 'ADMITTED_FOR_SIMULATION',
      wasConfirmed: false,
    })
    expect(gateway.getAuditRecords()[0]).toMatchObject({ metadata, verdict: { decision: 'ADMITTED_FOR_SIMULATION' } })
  })

  it('rejects malformed paper metadata, intent, confirmation-sensitive actions, and limits', () => {
    const gateway = createExecutionGateway({ paperMaxQty: 1, paperMaxNotional: 10 })
    gateway.unlock()
    const metadata = { mode: 'PAPER' as const, clientOrderId: 'c', idempotencyKey: 'i', actorId: 'a', requestId: 'r' }

    expect(gateway.submitPaper('server_api', { kind: 'market', symbol: 'AAPL', side: 'buy', qty: 2 }, metadata).decision).toBe('REJECTED')
    expect(gateway.submitPaper('server_api', { kind: 'limit', symbol: 'AAPL', side: 'buy', qty: 1, price: 11 }, metadata).decision).toBe('REJECTED')
    expect(gateway.submitPaper('server_api', { kind: 'flatten', symbol: 'AAPL', confirmToken: 'confirm-flatten-AAPL' }, metadata).decision).toBe('REJECTED')
    expect(gateway.submitPaper('server_api', { kind: 'market', symbol: 'AAPL', side: 'buy', qty: 1 }, { ...metadata, requestId: '' }).decision).toBe('REJECTED')
  })
})
