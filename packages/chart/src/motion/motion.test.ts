// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  approach,
  chase,
  easeOutCubic,
  Fader,
  Fling,
  frameDt,
  Momentum,
  MOTION,
  Tween,
  VelocityTracker,
} from './motion'

describe('动效基本件', () => {
  it('指数逼近：一个时间常数走完约 63%，帧率不同走得一样远', () => {
    expect(approach(0, 100, 20, 1 / 20)).toBeCloseTo(100 * (1 - Math.exp(-1)))
    let a = 0
    let b = 0
    for (let k = 0; k < 6; k++) a = approach(a, 100, 20, 1 / 60)
    for (let k = 0; k < 12; k++) b = approach(b, 100, 20, 1 / 120)
    expect(a).toBeCloseTo(b)
  })

  it('一帧最多按 50ms 算', () => {
    expect(frameDt(16)).toBeCloseTo(0.016)
    expect(frameDt(2000)).toBeCloseTo(0.05)
  })

  it('甩动：速度太慢不甩，太快封顶；总滑行距离 = 速度 / 摩擦，跟帧率无关', () => {
    const fling = new Fling()
    expect(fling.start(10)).toBe(false)
    expect(fling.start(-9000)).toBe(true)
    expect(fling.velocity).toBe(-MOTION.maxFlingVelocity)
    const glide = (fps: number) => {
      const item = new Fling()
      item.start(1200)
      let total = 0
      for (let k = 0; k < 600 && item.active; k++) total += item.step(1 / fps)
      return total
    }
    expect(glide(60)).toBeCloseTo(glide(144), 0)
    expect(glide(60)).toBeLessThan(1200 / MOTION.panFriction)
    expect(glide(60)).toBeGreaterThan(1200 / MOTION.panFriction - 3)
  })

  it('拖动速度取松手前 100ms，停顿后松手不算甩', () => {
    const tracker = new VelocityTracker()
    for (let t = 0; t <= 200; t += 10) tracker.add(t * 2, t)
    expect(tracker.velocity(205)).toBeCloseTo(2000)
    expect(tracker.velocity(300)).toBe(0)
  })

  it('补间：ease-out，到点停', () => {
    const tween = new Tween(0, 10, 100, 200)
    expect(tween.value(100)).toBe(0)
    expect(tween.value(200)).toBeCloseTo(10 * easeOutCubic(0.5))
    expect(tween.done(300)).toBe(true)
    expect(tween.value(400)).toBe(10)
  })

  it('刻度淡入淡出：新的从 0 到 1，消失的从当前值淡到 0 再移除', () => {
    const fader = new Fader<number>(100)
    fader.sync([['a', 1]], 0, true)
    expect(fader.entries(0)).toEqual([{ key: 'a', value: 1, alpha: 1 }])
    fader.sync([['b', 2]], 0)
    expect(fader.entries(50).map((item) => [item.key, item.alpha])).toEqual([
      ['a', 0.5],
      ['b', 0.5],
    ])
    expect(fader.active(50)).toBe(true)
    expect(fader.entries(150).map((item) => item.key)).toEqual(['b'])
    expect(fader.active(150)).toBe(false)
  })

  it('刻度一出现就到位（第一次显示、换品种）时不算在淡：不为它续逐帧重画', () => {
    const fader = new Fader<number>(100)
    fader.sync([['a', 1]], 0, true)
    expect(fader.active(0)).toBe(false)
    expect(fader.active(50)).toBe(false)
    // 之后新出现的那个照常淡入，淡完停；先到位的那个全程不动。
    fader.sync(
      [
        ['a', 1],
        ['b', 2],
      ],
      10,
    )
    expect(fader.active(60)).toBe(true)
    expect(fader.active(110)).toBe(false)
  })

  it('逐帧追赶按 60 帧折算：两帧 8ms 等于一帧 16.67ms', () => {
    expect(chase(0, 1, 0.18, 16.67)).toBeCloseTo(0.18)
    expect(chase(chase(0, 1, 0.18, 8.335), 1, 0.18, 8.335)).toBeCloseTo(0.18)
  })

  it('动量箭头：跳动不到可见范围 1% 不亮；超过就亮对应方向，800ms 后收起；反向起势先清零', () => {
    const m = new Momentum()
    let now = 0
    const run = (price: number, ms: number) => {
      let active = false
      for (let t = 0; t < ms; t += 16) {
        now += 16
        active = m.step(price, 100, now, 16)
      }
      return active
    }
    expect(run(1000, 100)).toBe(false)
    expect(run(1000.5, 100)).toBe(false)
    expect(run(1002, 300)).toBe(true)
    expect(m.direction).toBe(1)
    expect(m.up).toBeGreaterThan(0.95)
    expect(m.down).toBe(0)
    run(1002, 600)
    expect(m.direction).toBe(0)
    expect(run(1002, 1500)).toBe(false)
    run(1004, 100)
    run(1001, 50)
    expect(m.direction).toBe(-1)
    expect(m.up).toBe(0)
    expect(m.down).toBeGreaterThan(0)
    expect(MOTION.momentum.holdMs).toBe(800)
  })
})
