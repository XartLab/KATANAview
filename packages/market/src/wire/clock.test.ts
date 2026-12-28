// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { REPLAY_TICK_MS, createReplayRegistry, replayTime } from './clock.ts'
import type { ReplayClockParams } from './protocol.ts'
import { manualClock, START } from './test-support.ts'

const params = (over: Partial<ReplayClockParams> = {}): ReplayClockParams => ({
  session: 1,
  rev: 1,
  step: 60_000,
  speed: 2,
  playing: true,
  wall: 1_000_000,
  time: 500_000,
  ...over,
})

describe('回放时刻', () => {
  it('放着时每 1/speed 秒走一步；暂停停在原处；追上现在就停在现在', () => {
    expect(replayTime(params(), 1_000_000)).toBe(500_000)
    // 2 倍速：1 秒两步，每步 60 秒。
    expect(replayTime(params(), 1_001_000)).toBe(500_000 + 2 * 60_000)
    expect(replayTime(params(), 1_000_999)).toBe(500_000 + 60_000)
    expect(replayTime(params({ playing: false }), 1_050_000)).toBe(500_000)
    expect(replayTime(params({ time: 999_000 }), 1_010_000)).toBe(1_010_000)
  })
})

describe('回放段登记', () => {
  it('rev 不比已有的大就忽略；时钟读的总是最新参数', () => {
    const base = manualClock(START)
    const registry = createReplayRegistry(base)
    expect(registry.clockFor(1)).toBeNull()
    expect(registry.set(params({ wall: START, time: START - 1000, playing: false }))).toBe(true)
    const clock = registry.clockFor(1)!
    expect(clock.now()).toBe(START - 1000)
    expect(registry.set(params({ rev: 1, time: 0 }))).toBe(false)
    expect(registry.set(params({ rev: 2, wall: START, time: START - 5000, playing: false }))).toBe(true)
    // 同一个时钟对象读到新参数。
    expect(registry.clockFor(1)).toBe(clock)
    expect(clock.now()).toBe(START - 5000)
    registry.end(1)
    expect(registry.clockFor(1)).toBeNull()
  })

  it('收下新参数时这一段登记着的定时马上跑一遍（订阅不等下一次定时）；被忽略的参数、取消了的定时、别的段不跑', () => {
    const base = manualClock(START)
    const registry = createReplayRegistry(base)
    registry.set(params({ session: 1 }))
    registry.set(params({ session: 2 }))
    const ran: string[] = []
    registry.clockFor(1)!.every(250, () => ran.push('1a'))
    const stop = registry.clockFor(1)!.every(250, () => ran.push('1b'))
    registry.clockFor(2)!.every(250, () => ran.push('2'))
    registry.set(params({ session: 1, rev: 2 }))
    expect(ran).toEqual(['1a', '1b'])
    ran.length = 0
    registry.set(params({ session: 1, rev: 2 }))
    expect(ran).toEqual([])
    stop()
    registry.set(params({ session: 1, rev: 3 }))
    expect(ran).toEqual(['1a'])
  })

  it('结束了的那一段又回来（页面从前进后退缓存里恢复，rev 没变）：还是同一个时钟，拿着它的订阅接着走', () => {
    const base = manualClock(START)
    const registry = createReplayRegistry(base)
    registry.set(params({ wall: START, time: START - 5000, playing: false }))
    const clock = registry.clockFor(1)!
    let ticks = 0
    clock.every(100, () => (ticks += 1))
    registry.end(1)
    expect(registry.clockFor(1)).toBeNull()
    expect(registry.set(params({ wall: START, time: START - 5000, playing: false }))).toBe(true)
    expect(registry.clockFor(1)).toBe(clock)
    registry.set(params({ rev: 2, wall: START, time: START - 1000, playing: false }))
    expect(clock.now()).toBe(START - 1000)
    expect(ticks).toBe(2)
  })

  it('定时最勤 100ms（一步一步走时 K 线要及时跟上）；最多留 keep 段，丢最久没用的', () => {
    const base = manualClock(START)
    const registry = createReplayRegistry(base, 2)
    const seen: number[] = []
    const spy = { ...base, every: (ms: number, tick: () => void) => (seen.push(ms), base.every(ms, tick)) }
    const spied = createReplayRegistry(spy)
    spied.set(params())
    spied.clockFor(1)!.every(250, () => {})
    spied.clockFor(1)!.every(50, () => {})
    expect(seen).toEqual([REPLAY_TICK_MS, 50])

    registry.set(params({ session: 1 }))
    registry.set(params({ session: 2 }))
    registry.clockFor(1)
    registry.set(params({ session: 3 }))
    expect(registry.clockFor(2)).toBeNull()
    expect(registry.clockFor(1)).not.toBeNull()
    expect(registry.clockFor(3)).not.toBeNull()
  })
})
