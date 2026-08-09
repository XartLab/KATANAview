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
})
