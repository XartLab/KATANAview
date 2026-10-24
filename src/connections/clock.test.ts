// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { applyClockMessage, now } from './clock'

describe('各线程的现在', () => {
  afterEach(() => {
    vi.useRealTimers()
    applyClockMessage({ type: 'clock', now: Date.now() })
  })

  it('没收到主线程的时钟读数时就是自己的 Date.now()', () => {
    vi.useFakeTimers({ now: 5000 })
    expect(now()).toBe(5000)
  })

  it('收到主线程的读数后，now() 跟着主线程走（Worker 自己的时钟是另一个）', () => {
    vi.useFakeTimers({ now: 5000 })
    applyClockMessage({ type: 'clock', now: Date.UTC(2026, 9, 8, 3) })
    expect(now()).toBe(Date.UTC(2026, 9, 8, 3))
    vi.advanceTimersByTime(250)
    expect(now()).toBe(Date.UTC(2026, 9, 8, 3) + 250)
  })
})
