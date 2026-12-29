// SPDX-License-Identifier: AGPL-3.0-only
// 自动换源的规则（failover.ts）与订阅的换法（failover-subscribe.ts）：每条规则一条测试。
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  afterFail,
  afterOk,
  choose,
  COOL_MAX_MS,
  COOL_MS,
  createBasisLedger,
  createHealthBook,
  FAIL_LIMIT,
  FRESH,
  planOf,
  sameBasis,
  type SourceHealth,
} from './failover.ts'
import { subscribeWithFailover, type Sink } from './failover-subscribe.ts'

const order = ['a', 'b', 'c']
const of = (map: Record<string, SourceHealth>) => (source: string) => map[source] ?? FRESH
const failed = (times: number, now = 0) => {
  let health = FRESH
  for (let i = 0; i < times; i++) health = afterFail(health, now)
  return health
}

describe('选用', () => {
  it('都好用排第一的；连着 FAIL_LIMIT 次没取到才换，换到下一家并写明什么时候再试', () => {
    expect(choose(order, of({}), 0)).toEqual({ source: 'a', why: 'preferred', retryAt: null })
    expect(choose(order, of({ a: failed(FAIL_LIMIT - 1) }), 0).source).toBe('a')
    expect(choose(order, of({ a: failed(FAIL_LIMIT) }), 0)).toEqual({ source: 'b', why: 'switched', retryAt: COOL_MS })
  })

  it('停用着的不问；到点了又排回第一', () => {
    const health = of({ a: failed(FAIL_LIMIT) })
    expect(planOf(order, health, COOL_MS - 1)).toEqual(['b', 'c'])
    expect(planOf(order, health, COOL_MS)).toEqual(['a', 'b', 'c'])
  })

  it('全停用了照原顺序问，状态写全断', () => {
    const down = failed(FAIL_LIMIT)
    const health = of({ a: down, b: down, c: down })
    expect(planOf(order, health, 1)).toEqual(order)
    expect(choose(order, health, 1)).toEqual({ source: 'a', why: 'all_down', retryAt: COOL_MS })
    expect(choose([], health, 1).why).toBe('none')
  })
})

describe('防来回跳', () => {
  it('到点再试又没取到：一次就再停，停得翻倍，封顶 COOL_MAX_MS', () => {
    let health = failed(FAIL_LIMIT)
    const waits: number[] = []
    for (let i = 0; i < 4; i++) {
      const at = health.downUntil
      health = afterFail(afterOk(health, at), at)
      waits.push(health.downUntil - at)
    }
    expect(waits).toEqual([2 * COOL_MS, 4 * COOL_MS, COOL_MAX_MS, COOL_MAX_MS])
  })

  it('停用着的时候又没取到（全断时会问到）：不翻倍、不往后推，到点照样再试', () => {
    const health = failed(FAIL_LIMIT)
    let again = health
    for (let at = 1_000; at < COOL_MS; at += 5_000) again = afterFail(again, at)
    expect(again).toMatchObject({ trips: 1, downUntil: COOL_MS })
  })

  it('一会儿好一会儿坏的一家，一小时里停用不超过 15 次', () => {
    let health = FRESH
    let trips = 0
    for (let at = 0; at < 3_600_000; at += 5_000) {
      if (health.downUntil > at) continue
      const next = (at / 5_000) % 2 === 0 ? afterOk(health, at) : afterFail(health, at)
      if (next.downUntil > health.downUntil) trips += 1
      health = next
    }
    // 隔一次坏一次、从没连着坏满 FAIL_LIMIT 次：不停用，单次由当次的备用顶上
    expect(trips).toBe(0)
    health = failed(FAIL_LIMIT)
    for (let at = 0; at < 3_600_000; at += 5_000) {
      if (health.downUntil > at) continue
      const next = (at / 5_000) % 2 === 0 ? afterOk(health, at) : afterFail(health, at)
      if (next.trips > health.trips) trips += 1
      health = next
    }
    expect(trips).toBeLessThanOrEqual(15)
  })

  it('连着好够上一次停用的时长才忘掉旧账', () => {
    const back = afterOk(failed(FAIL_LIMIT), COOL_MS)
    expect(afterOk(back, 2 * COOL_MS - 1).trips).toBe(1)
    expect(afterOk(back, 2 * COOL_MS).trips).toBe(0)
  })
})

describe('换源前的口径核对', () => {
  const bars = (closes: number[], volume = 100) => closes.map((close, time) => ({ time, close, volume }))
  it('收盘一样、量级一样才算；复权口径不同、手与股不同都不算', () => {
    const shown = bars([10, 11, 12, 13])
    expect(sameBasis(shown, bars([10, 11, 12, 99]))).toBe(true)
    expect(sameBasis(shown, bars([9.7, 10.7, 11.7, 12.7]))).toBe(false)
    expect(sameBasis(shown, bars([10, 11, 12, 13], 1))).toBe(false)
  })
  it('最新一根还在走，不拿来比；没有重叠说不清', () => {
    expect(sameBasis(bars([10]), bars([10]))).toBeNull()
    expect(sameBasis(bars([10, 11]), [{ time: 50, close: 1, volume: 1 }])).toBeNull()
  })
  it('账本：重叠不够就再取一段来比，仍说不清就不换；同一家不用比', async () => {
    const ledger = createBasisLedger()
    ledger.keep('x|D', 'a', bars([10, 11, 12, 13, 14]))
    const latest = [{ time: 5, close: 15, volume: 100 }]
    const overlap = vi.fn(async () => bars([10, 11, 12, 13, 14]))
    expect(await ledger.admits('x|D', 'b', latest, overlap)).toBe('same')
    expect(overlap).toHaveBeenCalledWith({ start: 0, end: 4, limit: 64 })
    expect(await ledger.admits('x|D', 'b', latest, async () => bars([1, 2, 3, 4, 5]))).toBe('different')
    expect(await ledger.admits('x|D', 'b', latest, async () => [])).toBe('unknown')
    expect(await ledger.admits('x|D', 'a', latest, async () => [])).toBe('same')
  })
  it('刚上市、图上只有一根：没有走完的柱可比，照样能换', async () => {
    const ledger = createBasisLedger()
    ledger.keep('new|D', 'a', bars([10]))
    expect(await ledger.admits('new|D', 'b', bars([10.1]), async () => [])).toBe('same')
  })
})

describe('订阅换源', () => {
  function setup(
    options: {
      admit?: (source: string) => Promise<boolean>
      sources?: string[]
      book?: ReturnType<typeof createHealthBook>
    } = {},
  ) {
    let time = 0
    const timers = new Set<{ ms: number; due: number; run: () => void }>()
    const sinks = new Map<string, Sink>()
    const stops: string[] = []
    const got: string[] = []
    const status = vi.fn()
    const stop = subscribeWithFailover({
      order: () => options.sources ?? ['a', 'b'],
      book: options.book ?? createHealthBook(),
      clock: {
        now: () => time,
        every: (ms, run) => {
          const timer = { ms, due: time + ms, run }
          timers.add(timer)
          return () => void timers.delete(timer)
        },
      },
      open(source, sink) {
        sinks.set(source, sink)
        return () => void stops.push(source)
      },
      ...(options.admit ? { admit: options.admit } : {}),
      onStatus: status,
    })
    const push = (source: string, value: string) => sinks.get(source)!.data(() => got.push(value))
    const at = (next: number) => {
      time = next
      for (const timer of Array.from(timers)) {
        if (!timers.has(timer) || timer.due > time) continue
        timer.due = time + timer.ms
        timer.run()
      }
    }
    return { sinks, stops, got, status, stop, push, at }
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve))

  it('在用的断了：下一家给出数据才换过去，中间不报断开，第一份数据不丢', async () => {
    const run = setup()
    run.push('a', 'a1')
    run.sinks.get('a')!.status(false, 'down')
    expect(run.stops).toEqual([])
    run.push('b', 'b1')
    await settle()
    run.push('b', 'b2')
    run.push('a', 'late')
    expect(run.got).toEqual(['a1', 'b1', 'b2'])
    expect(run.stops).toEqual(['a'])
    expect(run.status).not.toHaveBeenCalled()
  })

  it('停用到点后悄悄试前面那家：给出数据才换回，没给就接着用现在的', async () => {
    const run = setup()
    run.sinks.get('a')!.status(false, 'down')
    run.push('b', 'b1')
    await settle()
    run.sinks.delete('a')
    run.at(COOL_MS - 1)
    expect(run.sinks.has('a')).toBe(false)
    run.at(COOL_MS + 15_000)
    run.push('b', 'b2')
    expect(run.got).toEqual(['b1', 'b2'])
    run.push('a', 'a2')
    await settle()
    expect(run.got).toEqual(['b1', 'b2', 'a2'])
    expect(run.stops).toEqual(['a', 'b'])
  })

  it('全断了才报断开，带在用那家的原因；有一家回来就报恢复', async () => {
    const run = setup()
    run.sinks.get('a')!.status(false, 'a down')
    run.sinks.get('b')!.status(false, 'b down')
    expect(run.status.mock.calls).toEqual([[false, 'a down']])
    run.at(COOL_MS)
    run.push('b', 'b1')
    await settle()
    expect(run.status.mock.calls.at(-1)).toEqual([true])
    expect(run.got).toEqual(['b1'])
  })

  it('口径对不上的不换过去，报断开', async () => {
    const run = setup({ admit: async () => false })
    run.sinks.get('a')!.status(false, 'a down')
    run.push('b', 'b1')
    await settle()
    expect(run.got).toEqual([])
    expect(run.status.mock.calls).toEqual([[false, 'a down']])
  })

  it('备用订上了一直不出声（没有这只品种）：到点放弃，接着试下一家，不会卡住', async () => {
    const run = setup({ sources: ['a', 'b', 'c'] })
    run.sinks.get('a')!.status(false, 'a down')
    run.sinks.get('b')!.status(false)
    expect(run.sinks.has('c')).toBe(false)
    run.at(10_000)
    expect(run.stops).toEqual(['b'])
    run.push('c', 'c1')
    await settle()
    expect(run.got).toEqual(['c1'])
    expect(run.status).not.toHaveBeenCalled()
  })

  it('备用都不出声：报断开，不冒充还在更新', () => {
    const run = setup()
    run.sinks.get('a')!.status(false, 'a down')
    run.at(10_000)
    expect(run.status.mock.calls).toEqual([[false, 'a down']])
  })

  it('一张图口径对不上只放弃这一次，不停用整家', async () => {
    const book = createHealthBook()
    const run = setup({ admit: async () => false, book })
    run.sinks.get('a')!.status(false, 'a down')
    run.push('b', 'b1')
    await settle()
    expect(book.of('b').downUntil).toBe(0)
  })

  it('不带原因的断开是少了几只，不换源；只有一家时断开照原样报', () => {
    const run = setup()
    run.sinks.get('a')!.status(false)
    expect(run.sinks.has('b')).toBe(false)
    expect(run.status.mock.calls).toEqual([[false]])
    const single = setup({ sources: ['a'] })
    single.sinks.get('a')!.status(false, 'down')
    expect(single.status.mock.calls).toEqual([[false, 'down']])
  })

  it('退订后两家都停，迟到的数据不推', async () => {
    const run = setup()
    run.sinks.get('a')!.status(false, 'down')
    run.stop()
    run.push('b', 'b1')
    await settle()
    expect(run.stops.sort()).toEqual(['a', 'b'])
    expect(run.got).toEqual([])
  })
})
