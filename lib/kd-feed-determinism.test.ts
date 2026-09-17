// kd-feed-determinism.test.ts —— 确定性 fixture 的「墙上时钟不得泄漏进输出」回归。
//
// 背景：tests/visual/orderflow-longrun.test.ts 的 soak 用例断言同一 seed 连跑两遍结果逐字段相同，
// 但它在全量跑里偶发失败、单独跑必过。根因不是共享状态没重置，而是 tape 生成器漏接虚拟时钟：
// lib/orderflow-data.ts 的 genTrades 用 `new Date()` 取真实墙上时钟给每笔成交打 HH:MM:SS，
// 经 lib/kd-feed.ts 的 tape lane 调用时没有像 genFootprintBars 那样传 fixtureNow()。
// 两次 run 之间只要跨过一个整秒（全量跑 + CPU 竞争时很容易），lastPrint.time 就不同 → toEqual 失败。
//
// 本用例把「跨秒」从概率事件变成必然事件：两次运行之间用 vi.setSystemTime 推进真实时钟 1500ms。
// 修复前必红，修复后必绿——它钉的是不变量（虚拟时钟下输出与真实时钟无关），不是症状。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  advanceFixtureClock,
  configureDeterministicFixture,
  resetFixtureState,
  subscribeLane,
  type TapeFrame,
} from './kd-feed'

const SYMBOL = 'AAPL'

function runOnce(seed: number) {
  resetFixtureState()
  configureDeterministicFixture({ seed, startMs: 1_700_000_000_000 })
  const prints: TapeFrame['prints'] = []
  const unsub = subscribeLane(SYMBOL, 'tape', (frame) => {
    prints.push(...(frame as TapeFrame).prints)
  })
  advanceFixtureClock(30)
  unsub()
  return prints
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-09-17T01:02:03.000Z'))
})

afterEach(() => {
  vi.useRealTimers()
  resetFixtureState()
})

describe('deterministic fixture clock', () => {
  it('produces identical tape prints across runs even when real time moves between them', () => {
    const first = runOnce(7)
    // 真实时钟跨过整秒边界——这正是 soak 用例在全量跑里偶发失败的触发条件
    vi.setSystemTime(new Date('2026-09-17T01:02:04.500Z'))
    const second = runOnce(7)

    expect(first.length).toBeGreaterThan(0)
    expect(second).toEqual(first)
  })

  it('stamps trade times from the virtual clock, not the wall clock', () => {
    const prints = runOnce(11)
    expect(prints.length).toBeGreaterThan(0)
    // startMs 1_700_000_000_000 = 2023-11-14T22:13:20Z；时间戳必须来自虚拟时钟，
    // 因此不能等于 beforeEach 设定的真实时钟 01:02:03（UTC）对应的本地时分秒。
    const wall = new Date('2026-09-17T01:02:03.000Z')
    const wallStamp = `${String(wall.getHours()).padStart(2, '0')}:${String(wall.getMinutes()).padStart(2, '0')}:${String(wall.getSeconds()).padStart(2, '0')}`
    expect(prints.every((p) => p.time !== wallStamp)).toBe(true)
  })
})
