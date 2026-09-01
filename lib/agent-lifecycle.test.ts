import { describe, expect, it, vi } from 'vitest'
import { runWithLifecycleRecovery } from './agent-lifecycle'

describe('agent lifecycle recovery', () => {
  it('retries transient failures within the bounded attempt budget', async () => {
    const operation = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('timeout'), { cause_kind: 'timeout' }))
      .mockResolvedValue('ok')

    await expect(runWithLifecycleRecovery(operation)).resolves.toEqual({ value: 'ok', attempts: 2 })
    expect(operation).toHaveBeenCalledTimes(2)
  })

  it('fails immediately for non-transient errors', async () => {
    const operation = vi.fn().mockRejectedValue(new Error('invalid request'))

    await expect(runWithLifecycleRecovery(operation)).rejects.toThrow('invalid request')
    expect(operation).toHaveBeenCalledTimes(1)
  })

  it('honors a caller retry policy and attempt cap', async () => {
    const operation = vi.fn().mockRejectedValue(new Error('provider unavailable'))
    const shouldRetry = vi.fn(() => true)

    await expect(runWithLifecycleRecovery(operation, { maxAttempts: 3, shouldRetry })).rejects.toThrow('provider unavailable')
    expect(operation).toHaveBeenCalledTimes(3)
    expect(shouldRetry).toHaveBeenCalledTimes(2)
  })
})
