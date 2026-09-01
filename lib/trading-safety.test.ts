import { describe, expect, it } from 'vitest'
import { createConfirmationStateMachine } from './trading-safety'

describe('confirmation state machine', () => {
  it('binds one-use confirmation to actor and mode', () => {
    let now = 1_000
    const machine = createConfirmationStateMachine(() => now)
    const token = machine.issue('operator', 'live', 100)
    expect(machine.consume(token.tokenId, 'other', 'live')).toBe(false)
    expect(machine.consume(token.tokenId, 'operator', 'paper')).toBe(false)
    expect(machine.consume(token.tokenId, 'operator', 'live')).toBe(true)
    expect(machine.consume(token.tokenId, 'operator', 'live')).toBe(false)
    now += 101
    const expired = machine.issue('operator', 'live', 100)
    now += 100
    expect(machine.consume(expired.tokenId, 'operator', 'live')).toBe(false)
  })

  it('revokes all outstanding confirmations', () => {
    const machine = createConfirmationStateMachine(() => 1_000)
    const token = machine.issue('operator', 'live')
    machine.revokeAll()
    expect(machine.consume(token.tokenId, 'operator', 'live')).toBe(false)
  })
})
