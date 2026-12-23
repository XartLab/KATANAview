// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_PER_MINUTE, fullBucket, isPerMinute, retune, take, UNLIMITED, type BucketState } from './rate-limit.ts'

// 令牌桶纯函数（#3049）：突发、回填、时间倒退、改上限立即生效、上限 0 = 不限；再加 fast-check 的性质：
// 任意一段时间里放行的次数不超过「桶容量 + 这段时间回填的量」，拒绝时给的 Retry-After 到点一定放行、早一秒一定还不放行。

const T0 = Date.UTC(2026, 11, 24, 1, 30)

/** 在同一时刻连打 n 次，回最后一次的裁决与状态。 */
function burst(n: number, state: BucketState | null, now: number, perMinute = DEFAULT_PER_MINUTE) {
  let verdict = take(state, now, perMinute)
  for (let i = 1; i < n; i++) verdict = take(verdict.state, now, perMinute)
  return verdict
}

describe('令牌桶', () => {
  it('突发：同一毫秒里放行满 120 次，第 121 次拒绝，Retry-After 1 秒（每 500 毫秒回一次，向上取整）', () => {
    const at120 = burst(120, null, T0)
    expect(at120).toMatchObject({ allowed: true, remaining: 0, retryAfterSec: 0 })
    const at121 = take(at120.state, T0, DEFAULT_PER_MINUTE)
    expect(at121).toMatchObject({ allowed: false, remaining: 0, retryAfterSec: 1 })
    // 回满要整整一分钟
    expect(at121.fullAt).toBe(T0 + 60_000)
    // 拒绝不扣额度：拒绝前后状态一样
    expect(at121.state).toEqual(at120.state)
  })

  it('回填：用光后过 500 毫秒正好回一次；过 499 毫秒还不够', () => {
    const empty = burst(120, null, T0).state
    expect(take(empty, T0 + 499, DEFAULT_PER_MINUTE).allowed).toBe(false)
    expect(take(empty, T0 + 500, DEFAULT_PER_MINUTE)).toMatchObject({ allowed: true, remaining: 0 })
    // 过一分钟回满，满了不再多攒
    expect(take(empty, T0 + 10 * 60_000, DEFAULT_PER_MINUTE)).toMatchObject({ allowed: true, remaining: 119 })
  })

  it('每分钟 1 次：用掉后 Retry-After 是 60 秒；剩余与回满时刻跟着算', () => {
    const first = take(null, T0, 1)
    expect(first).toMatchObject({ allowed: true, remaining: 0, fullAt: T0 + 60_000 })
    const second = take(first.state, T0 + 1_500, 1)
    expect(second).toMatchObject({ allowed: false, retryAfterSec: 59 })
  })

  it('时间倒退：不回填、不把结算时刻往回挪；时钟回到原处之后照常', () => {
    const empty = burst(120, null, T0).state
    const back = take(empty, T0 - 3_600_000, DEFAULT_PER_MINUTE)
    expect(back.allowed).toBe(false)
    expect(back.state.at).toBe(T0)
    expect(back.retryAfterSec).toBe(1)
    // 倒退之后再往前走 500 毫秒（相对原来的结算时刻）就回一次，倒退没有让它多等，也没有白送
    expect(take(back.state, T0 + 500, DEFAULT_PER_MINUTE).allowed).toBe(true)
    // 从满桶倒退：不会因为负的经过时间被扣
    expect(take(fullBucket(T0, 120), T0 - 1, 120).remaining).toBe(119)
  })

  it('改上限立即生效：已用掉的照旧，调高马上多出额度，调低马上收紧', () => {
    const used100 = burst(100, null, T0).state // 120 里用了 100，剩 20
    expect(take(used100, T0, 200)).toMatchObject({ allowed: true, remaining: 99 }) // 200 - 100 - 1
    expect(take(used100, T0, 110)).toMatchObject({ allowed: true, remaining: 9 }) // 110 - 100 - 1
    // 调到比已用的还低：没有余量，拒绝；Retry-After 按新上限的回填速度算（60 次 / 分钟 = 每秒 1 次）
    expect(take(used100, T0, 60)).toMatchObject({ allowed: false, remaining: 0, retryAfterSec: 1 })
  })

  it('改上限前的那段时间按旧上限回填（#3050 审查）：用掉 100、30 秒后改成 200，剩 160；改的那一刻结算过，之后按新上限回填', () => {
    const used100 = burst(100, null, T0).state
    // 直接按新上限 take：经过的 30 秒先按旧的 120 / 分钟回 60 次（剩 80，已用 40），新容量 200 - 40 = 160，用掉 1
    expect(take(used100, T0 + 30_000, 200)).toMatchObject({ allowed: true, remaining: 159 })
    // 改的那一刻 retune，再过 30 秒才来请求：后 30 秒按 200 / 分钟回 100 次，到顶 200
    const retuned = retune(used100, T0 + 30_000, 200)!
    expect(retuned.units / 60_000).toBe(160)
    expect(take(retuned, T0 + 60_000, 200)).toMatchObject({ remaining: 199 })
    expect(retune(null, T0, 10)).toBeNull()
  })

  it('上限 0 = 不限：一直放行，剩余是 Infinity；从不限改回有限，从满桶开始', () => {
    const free = burst(10_000, null, T0, UNLIMITED)
    expect(free).toMatchObject({ allowed: true, remaining: Infinity, retryAfterSec: 0 })
    expect(take(free.state, T0, 5)).toMatchObject({ allowed: true, remaining: 4 })
  })

  it('isPerMinute：0 到 10000 的整数', () => {
    expect([0, 1, 120, 10_000].every(isPerMinute)).toBe(true)
    expect([-1, 1.5, 10_001, '120', Number.NaN, null].some(isPerMinute)).toBe(false)
  })
})

describe('令牌桶的性质（fast-check）', () => {
  const steps = fc.array(
    fc.record({ dt: fc.integer({ min: -5_000, max: 5_000 }), n: fc.integer({ min: 1, max: 30 }) }),
    {
      maxLength: 60,
    },
  )

  it('任意时间序列（含倒退）里，放行次数 ≤ 容量 + 从第一次调用到时钟最远处回填的次数；剩余从不为负、不超过容量', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 600 }), steps, (perMinute, plan) => {
        let state: BucketState | null = null
        let now = T0
        let start: number | null = null
        let furthest = -Infinity
        let allowed = 0
        for (const { dt, n } of plan) {
          now += dt
          // 桶在第一次调用时才建（满的），所以回填从第一次调用的时刻算起
          start ??= now
          furthest = Math.max(furthest, now)
          for (let i = 0; i < n; i++) {
            const verdict = take(state, now, perMinute)
            state = verdict.state
            if (verdict.allowed) allowed++
            expect(verdict.remaining).toBeGreaterThanOrEqual(0)
            expect(verdict.remaining).toBeLessThanOrEqual(perMinute)
          }
        }
        if (start === null) return
        expect(allowed).toBeLessThanOrEqual(perMinute + Math.floor(((furthest - start) * perMinute) / 60_000))
      }),
    )
  })

  it('拒绝时：等满 Retry-After 一定放行；只等 Retry-After 减 1 秒，若 Retry-After > 1 一定还不放行', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 600 }), fc.integer({ min: 0, max: 120_000 }), (perMinute, offset) => {
        const empty = burst(perMinute, null, T0, perMinute).state
        const now = T0 + (offset % 60_000)
        const verdict = take(empty, now, perMinute)
        if (verdict.allowed) return
        expect(take(verdict.state, now + verdict.retryAfterSec * 1000, perMinute).allowed).toBe(true)
        if (verdict.retryAfterSec > 1)
          expect(take(verdict.state, now + (verdict.retryAfterSec - 1) * 1000, perMinute).allowed).toBe(false)
      }),
    )
  })
})
