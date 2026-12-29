// SPDX-License-Identifier: AGPL-3.0-only
// 限频器纯计算的测试（#3002）。金样例 rate-bucket.vectors.json 由 packages/service/scripts/rate_bucket_reference.py 照 TSP 的 _Bucket 算术跑出
// （shy3130/tick-stock-panel@2fcd397，backend/app/tickflow/scheduler.py）；那边按秒、这边按毫秒，浮点的先后次序不同，所以按 1e-6 毫秒比。

import { describe, expect, it } from 'vite-plus/test'
import { createProvider } from './http.ts'
import vectors from './rate-bucket.vectors.json' with { type: 'json' }
import {
  acquireAll,
  consume,
  drain,
  etaOf,
  fullBucket,
  inWindow,
  readyAt,
  refill,
  rpmOfGapMs,
  snapshotOf,
  type MeterState,
} from './rate-meter.ts'

const S = 1000

describe('令牌桶对上 TSP 的 _Bucket（金样例）', () => {
  for (const scenario of vectors.calls) {
    it(`${scenario.name}：每一次 consume 回的等待与之后桶里剩几个`, () => {
      let bucket = fullBucket(scenario.capacity, scenario.perMinute, scenario.start * S)
      for (const step of scenario.steps) {
        const result = consume(bucket, step.at * S, step.n)
        bucket = result.bucket
        expect(result.waitMs).toBeCloseTo(step.wait * S, 6)
        expect(bucket.tokens).toBeCloseTo(step.tokens, 9)
      }
    })
  }
  for (const scenario of vectors.acquire) {
    it(`${scenario.name}：照 acquire 一个接一个排，每个拿到的时刻`, () => {
      const { granted } = acquireAll(
        fullBucket(scenario.capacity, scenario.perMinute, scenario.start * S),
        scenario.granted.map((item) => item.arrival * S),
      )
      expect(granted.map((item) => item.at)).toHaveLength(scenario.granted.length)
      scenario.granted.forEach((expected, index) => {
        expect(granted[index].at).toBeCloseTo(expected.granted * S, 6)
        expect(granted[index].tokens).toBeCloseTo(expected.tokens, 9)
      })
    })
  }
  it('不预扣：拿不到时桶里不扣，同一刻再问回的等待一样', () => {
    const empty = { ...fullBucket(6, 6, 0), tokens: 0 }
    const first = consume(empty, 0)
    const second = consume(first.bucket, 0)
    expect(first.waitMs).toBe(10_000)
    expect(second.waitMs).toBe(10_000)
    expect(second.bucket.tokens).toBe(0)
  })
  it('浮点下差一丁点的那一下不会原地打转（acquire 能排完）', () => {
    const { granted } = acquireAll(fullBucket(1, 50, 0), [0, 0, 0, 0, 0])
    expect(granted.at(-1)!.at).toBeCloseTo(4800, 6)
  })
})

describe('请求口用到的几样', () => {
  it('补令牌：不超过容量；时钟往回走不补；不限的桶经过 0 毫秒不出 NaN', () => {
    const bucket = { ...fullBucket(1, 400, 0), tokens: 0 }
    expect(refill(bucket, 75).tokens).toBeCloseTo(0.5, 12)
    expect(refill(bucket, 10_000).tokens).toBe(1)
    expect(refill({ ...bucket, at: 100 }, 50).tokens).toBe(0)
    expect(refill({ ...fullBucket(1, Infinity, 5), tokens: 0 }, 5).tokens).toBe(0)
    expect(consume(fullBucket(1, Infinity, 0), 0).waitMs).toBe(0)
  })
  it('readyAt：清空的桶在一个间隔之后够一个；够了是 -Infinity', () => {
    expect(readyAt(drain(fullBucket(1, 50, 0), 1000))).toBeCloseTo(2200, 9)
    expect(readyAt(fullBucket(1, 50, 0))).toBe(-Infinity)
  })
  it('滑动窗口照 _allow：差满 60 秒的出窗', () => {
    expect(inWindow([0, 1000, 59_999, 60_000], 60_000)).toEqual([1000, 59_999, 60_000])
    expect(inWindow([0, 1000], 61_000)).toEqual([])
  })
  it('rpmOfGapMs 同「重新检测」：向下取整，间隔 0 不限', () => {
    expect(rpmOfGapMs(150)).toBe(400)
    expect(rpmOfGapMs(1200)).toBe(50)
    expect(rpmOfGapMs(7)).toBe(8571)
    expect(rpmOfGapMs(0)).toBeNull()
  })
})

const meter = (patch: Partial<MeterState> = {}): MeterState => ({
  bucket: fullBucket(1, 50, 0),
  rpm: 50,
  jitterMs: 0,
  waiting: [],
  inflight: 0,
  releaseAt: null,
  sent: [],
  limited: [],
  rejected: [],
  cooling: null,
  ...patch,
})

describe('快照', () => {
  it('空闲：没有排队、等待 0、额度全在', () => {
    const snap = snapshotOf(meter(), 5000)
    expect(snap).toEqual({
      rpm: 50,
      burst: 1,
      tokens: 1,
      queued: 0,
      inflight: 0,
      oldestWaitMs: null,
      etaMs: 0,
      cooling: null,
      minute: { sent: 0, limited: 0, rejected: 0, remaining: 50 },
    })
  })
  it('排着 3 个、一个在发：最早一个已等多久、最后一个约还要多久（每个间隔 1.2 秒，加抖动均值）', () => {
    const state = meter({
      bucket: drain(fullBucket(1, 50, 0), 10_000),
      jitterMs: 400,
      waiting: [9_000, 9_500, 9_800],
      inflight: 1,
      sent: [1_000, 5_000, 10_000],
      limited: [5_000, 10_000],
    })
    const snap = snapshotOf(state, 10_500)
    expect(snap.queued).toBe(3)
    expect(snap.inflight).toBe(1)
    expect(snap.oldestWaitMs).toBe(1500)
    // 正在发的那个按现在回来：之后每个隔 1.2 秒加 0.2 秒抖动均值，三个是 4.2 秒
    expect(snap.etaMs).toBe(4200)
    expect(snap.minute).toEqual({ sent: 3, limited: 2, rejected: 0, remaining: 47 })
    // 上一个 10_000 回来，过了 500 毫秒补了 500 / 1200 个
    expect(snap.tokens).toBe(0.417)
  })
  it('没有正在发的：第一个只等到上一个回来后满一个间隔', () => {
    const state = meter({ bucket: drain(fullBucket(1, 50, 0), 10_000), waiting: [10_100, 10_200] })
    // 第一个等到 11_200，第二个再隔 1.2 秒：12_400 - 10_500
    expect(etaOf(state, 10_500, 2)).toBeCloseTo(1900, 9)
    expect(snapshotOf(state, 10_500).etaMs).toBe(1900)
  })
  it('冷却中：剩几秒、原因；过了冷却期不再报；一分钟前的计数出窗', () => {
    const cooling = { until: 70_000, cause: 'rate_limited' as const, reason: '上游回了 429', failures: 3 }
    const state = meter({ cooling, sent: [5_000, 20_000], rejected: [9_000, 31_000] })
    expect(snapshotOf(state, 30_000.4).cooling).toEqual({
      remainingMs: 40_000,
      cause: 'rate_limited',
      reason: '上游回了 429',
      failures: 3,
    })
    expect(snapshotOf(state, 70_000).cooling).toBeNull()
    expect(snapshotOf(state, 70_000).minute).toEqual({ sent: 1, limited: 0, rejected: 1, remaining: 49 })
  })
  it('不限的请求口：rpm 与额度是 null', () => {
    expect(snapshotOf(meter({ rpm: null, bucket: fullBucket(1, Infinity, 0) }), 1).minute.remaining).toBeNull()
  })
})

describe('队首已经抽好抖动（#3003 审查）', () => {
  it('均值走完了、实际还在等：预计等待按抽到的放行时刻算', async () => {
    let at = 0
    let release = () => {}
    const slept: number[] = []
    const provider = createProvider({
      name: 'x',
      gapMs: 1000,
      jitterMs: 400,
      random: () => 0.75,
      now: () => at,
      sleep: (ms) =>
        new Promise<void>((resolve) => {
          slept.push(ms)
          release = resolve
        }),
      fetch: () => Promise.resolve(new Response('{}')),
    })
    const get = () => provider.request('http://x.invalid/', () => null)
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
    const first = get()
    await settle()
    release()
    await first
    const second = get()
    const third = get()
    await settle()
    expect(slept.at(-1)).toBe(1300)
    at = 1000
    // 队首还差 300 毫秒；后一个再加一个间隔与抖动均值。
    expect(provider.rate()).toMatchObject({ queued: 2, etaMs: 300 + 1200 })
    at = 1300
    release()
    await second
    await settle()
    release()
    await third
    expect(provider.rate()).toMatchObject({ queued: 0, etaMs: 0 })
  })
})
