// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vite-plus/test'
import { createRateGate } from './flood'

describe('createRateGate', () => {
  it('窗口里超过上限的那一条返回 true，窗口滑过去就恢复', () => {
    let now = 0
    const gate = createRateGate(3, 1000, () => now)
    expect([gate(), gate(), gate()]).toEqual([false, false, false])
    expect(gate()).toBe(true)
    now = 1500
    expect(gate()).toBe(false)
  })
})
