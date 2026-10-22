// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { backoffDelay } from './backoff.ts'

describe('重连退避', () => {
  const options = { baseMs: 1000, maxMs: 30_000 }

  it('指数增长，到上限为止', () => {
    const full = (attempt: number) => backoffDelay(attempt, { ...options, random: () => 1 })
    expect([0, 1, 2, 3, 4, 5].map(full)).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000])
    expect(full(20)).toBe(30_000)
  })

  it('抖动：随机数 0 时是一半，1 时是全部，不会掉到零附近', () => {
    expect(backoffDelay(2, { ...options, random: () => 0 })).toBe(2000)
    expect(backoffDelay(2, { ...options, random: () => 1 })).toBe(4000)
    for (let attempt = 0; attempt < 10; attempt += 1) expect(backoffDelay(attempt, options)).toBeGreaterThanOrEqual(500)
  })
})
