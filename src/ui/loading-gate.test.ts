// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { LOADING_DELAY_MS, skeletonWidths, startLoadingGate } from './loading-gate'

// 骨架的延迟与揭示规则（#1221）：500ms 内到了不出骨架；超过才出；出过骨架的才揭示（stop() 为真），没出过的内容直接出现。

describe('startLoadingGate', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('500ms 内到了：不出骨架，也不揭示', () => {
    const show = vi.fn()
    const gate = startLoadingGate(LOADING_DELAY_MS, show)
    vi.advanceTimersByTime(LOADING_DELAY_MS - 1)
    expect(show).not.toHaveBeenCalled()
    expect(gate.stop()).toBe(false)
    vi.advanceTimersByTime(10_000)
    expect(show).not.toHaveBeenCalled()
  })

  it('超过 500ms 还没到：出骨架，内容到了才揭示', () => {
    const show = vi.fn()
    const gate = startLoadingGate(LOADING_DELAY_MS, show)
    vi.advanceTimersByTime(LOADING_DELAY_MS - 1)
    expect(show).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(show).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(3000)
    expect(gate.stop()).toBe(true)
    expect(show).toHaveBeenCalledTimes(1)
  })

  it('默认延迟是 500ms', () => {
    expect(LOADING_DELAY_MS).toBe(500)
  })
})

describe('skeletonWidths', () => {
  it('默认三行 40% / 100% / 70%', () => {
    expect(skeletonWidths(3)).toEqual([40, 100, 70])
  })
  it('lines 可改：首行 40%、末行 70%、中间满宽；一行取 70%；越界夹到 1–12', () => {
    expect(skeletonWidths(2)).toEqual([40, 70])
    expect(skeletonWidths(5)).toEqual([40, 100, 100, 100, 70])
    expect(skeletonWidths(1)).toEqual([70])
    expect(skeletonWidths(0)).toEqual([70])
    expect(skeletonWidths(99)).toHaveLength(12)
  })
})
