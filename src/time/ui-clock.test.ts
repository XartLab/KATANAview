// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { applyClockMessage, clockMessage, now as connectionNow } from '../connections/clock'
import {
  createVirtualUiClock,
  resetUiClock,
  scheduleAnimationFrame,
  scheduleInterval,
  setUiClock,
  SYSTEM_UI_CLOCK,
  uiNow,
} from './ui-clock'

describe('统一界面时钟（src/time/ui-clock）', () => {
  afterEach(() => {
    // 先在不走的时钟上把偏差清零，再还原：拿真实时钟算，跨过一毫秒会给下一条留下 −1
    setUiClock(createVirtualUiClock(0, 16))
    applyClockMessage({ type: 'clock', now: 0 })
    resetUiClock()
    vi.useRealTimers()
  })

  it('默认委派给系统时钟，兼容 Vitest 假时钟', () => {
    vi.useFakeTimers({ now: 1_700_000_000_000 })
    expect(uiNow()).toBe(1_700_000_000_000)

    const ticks: number[] = []
    const stop = scheduleInterval(() => ticks.push(uiNow()), 1_000)
    vi.advanceTimersByTime(3_000)
    stop()
    vi.advanceTimersByTime(2_000)

    expect(ticks).toEqual([1_700_000_001_000, 1_700_000_002_000, 1_700_000_003_000])
  })

  it('虚拟时钟按确定性顺序推进间隔与动画帧，并支持取消与还原', () => {
    const virtual = createVirtualUiClock(10_000, 16)
    const restore = setUiClock(virtual)

    expect(uiNow()).toBe(10_000)
    expect(connectionNow()).toBe(10_000)
    expect(clockMessage()).toEqual({ type: 'clock', now: 10_000 })

    const events: string[] = []
    const stopFast = scheduleInterval(() => events.push(`fast@${uiNow()}`), 25)
    const stopSlow = scheduleInterval(() => events.push(`slow@${uiNow()}`), 50)
    const cancelSkippedRaf = scheduleAnimationFrame(() => events.push('cancelled-raf'))
    cancelSkippedRaf()
    scheduleAnimationFrame((ts) => {
      events.push(`raf1@${ts}`)
      scheduleAnimationFrame((ts2) => events.push(`raf2@${ts2}`))
    })

    expect(virtual.pendingIntervals()).toBe(2)
    expect(virtual.pendingAnimationFrames()).toBe(1)

    virtual.advance(50)
    expect(uiNow()).toBe(10_050)
    expect(events).toEqual(['raf1@10016', 'fast@10025', 'raf2@10032', 'fast@10050', 'slow@10050'])

    stopFast()
    stopSlow()
    expect(virtual.pendingIntervals()).toBe(0)
    virtual.advance(100)
    expect(events).toHaveLength(5)

    virtual.setTime(20_000)
    expect(uiNow()).toBe(20_000)
    scheduleAnimationFrame((ts) => events.push(`manual@${ts}`))
    virtual.flushAnimationFrames()
    expect(events.at(-1)).toBe('manual@20000')

    restore()
    restore()
    // 两次读真实时钟可能跨过一毫秒，先把系统时间定住
    const system = vi.spyOn(SYSTEM_UI_CLOCK, 'now').mockReturnValue(30_000)
    expect(uiNow()).toBe(30_000)
    system.mockRestore()
  })

  it('虚拟时钟拒绝非法参数与向回推进', () => {
    expect(() => createVirtualUiClock(Number.NaN)).toThrow(RangeError)
    expect(() => createVirtualUiClock(0, 0)).toThrow(RangeError)
    const virtual = createVirtualUiClock(100)
    expect(() => virtual.advance(-1)).toThrow(RangeError)
    expect(() => virtual.setTime(Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })

  it('跨多次小步 advance 不饿死动画帧，且空闲后定时器新注册的帧绝不倒退时间', () => {
    const virtual = createVirtualUiClock(0, 16)
    const stepped: number[] = []
    virtual.requestAnimationFrame((ts) => stepped.push(ts))

    virtual.advance(10)
    expect(stepped).toEqual([])
    virtual.advance(10)
    expect(stepped).toEqual([16])
    expect(virtual.now()).toBe(20)

    const idleThenScheduled: number[] = []
    const stop = virtual.setInterval(() => {
      virtual.requestAnimationFrame((ts) => idleThenScheduled.push(ts))
    }, 100)

    virtual.advance(120)
    stop()
    expect(idleThenScheduled).toEqual([136])
    expect(virtual.now()).toBe(140)
  })
})
