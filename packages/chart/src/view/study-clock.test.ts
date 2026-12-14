// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createStudyClock } from './study-clock'

// 分钟指标的定时器（#2715 评审 P2）：有分钟指标时对齐到图表时钟的下一个整分触发、之后每分钟一次；没有不排；拆图清掉。
// 时钟注入、假定时器：起点 10:07:30（UTC 的某天），下一个整分在 30 秒后。

const START = Date.parse('2026-12-04T10:07:30Z')

describe('createStudyClock', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(START)
  })
  afterEach(() => vi.useRealTimers())

  it('有分钟指标：30 秒后（整分）触发一次，之后每 60 秒一次', () => {
    const tick = vi.fn()
    const clock = createStudyClock({ now: () => Date.now(), active: () => true, tick })
    clock.sync()
    vi.advanceTimersByTime(29_999)
    expect(tick).toHaveBeenCalledTimes(0)
    vi.advanceTimersByTime(1)
    expect(tick).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60_000 * 3)
    expect(tick).toHaveBeenCalledTimes(4)
    clock.dispose()
  })

  it('没有分钟指标不排；拆图后不再触发；重复 sync 不叠定时器', () => {
    const tick = vi.fn()
    let active = false
    const clock = createStudyClock({ now: () => Date.now(), active: () => active, tick })
    clock.sync()
    vi.advanceTimersByTime(120_000)
    expect(tick).not.toHaveBeenCalled()
    active = true
    clock.sync()
    clock.sync()
    vi.advanceTimersByTime(60_000)
    expect(tick).toHaveBeenCalledTimes(1)
    clock.dispose()
    vi.advanceTimersByTime(600_000)
    expect(tick).toHaveBeenCalledTimes(1)
  })

  it('按注入的时钟对齐（回放时刻），不按墙上时间', () => {
    const tick = vi.fn()
    const replay = Date.parse('2026-06-01T13:59:50Z')
    const clock = createStudyClock({ now: () => replay, active: () => true, tick })
    clock.sync()
    vi.advanceTimersByTime(10_000)
    expect(tick).toHaveBeenCalledTimes(1)
    clock.dispose()
  })
})
