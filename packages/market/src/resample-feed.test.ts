// SPDX-License-Identifier: AGPL-3.0-only
import { textOf, type Text } from './wire/message'
import { describe, expect, it } from 'vite-plus/test'
import type { Bar, BarsRequest, Datafeed } from '@katanaview/chart/datafeed'
import { parseFrame } from './frames'
import { bucketEnd, bucketRule, bucketStart, combineBars } from './resample'
import { pickBase, synthesisBase, withResample, type NativeFrames } from './resample-feed'
import { SIM_EPOCH } from './sim/minute'
import { createSimFeed, type SimClock } from './sim/sim-feed'

const MIN = 60_000
const SIM1 = 'SIM1USDT-PERP.SIM'
const NOW = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const at = (text: string) => Date.parse(`${text}Z`)
const signal = () => new AbortController().signal

/** 只暴露部分周期的数据源：请求别的周期直接报错，所以包装只要向不在清单里的周期取数就会被抓到。 */
function restrict(feed: Datafeed, frames: readonly string[]) {
  const requests: BarsRequest[] = []
  const check = (interval: string) => {
    if (!frames.includes(interval)) throw new Error(`这个数据源不原生提供 ${interval}`)
  }
  const restricted: Datafeed = {
    ...feed,
    async getBars(request) {
      check(request.interval)
      requests.push(request)
      return feed.getBars(request)
    },
    subscribeBars(request, onBar, onStatus) {
      check(request.interval)
      return feed.subscribeBars(request, onBar, onStatus)
    },
  }
  return { feed: restricted, requests }
}

/** 钉住的时钟：模拟市场对 now 之前的柱是纯函数，不需要走时间。 */
const fixedClock: SimClock = { now: () => NOW, every: () => () => {} }

/** 月、年的桶要把几十个月的分钟线算一遍（只算第一次，之后走日缓存），机器忙时超过默认的 5 秒。 */
const SIM_SLOW = 120_000

const NATIVE = ['S1', 'M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'H6', 'H8', 'H12', 'D', 'W', 'MN']

/**
 * 逐根相等：时间与开收高低必须一模一样；量只比到浮点误差——模拟市场把几百根分钟量一次加起来，
 * 包装是先加成小时再加成 3 小时，加法的结合顺序不同，末位会差一点。
 */
function expectSameBars(actual: readonly Bar[], expected: readonly Bar[]) {
  expect(actual.length).toBe(expected.length)
  actual.forEach((bar, index) => {
    const other = expected[index]
    expect({ ...bar, volume: 0, buyVolume: 0 }).toEqual({ ...other, volume: 0, buyVolume: 0 })
    expect(Math.abs(bar.volume - other.volume)).toBeLessThanOrEqual(other.volume * 1e-12)
    expect(Math.abs(bar.buyVolume! - other.buyVolume!)).toBeLessThanOrEqual(other.buyVolume! * 1e-12)
  })
}

describe('pickBase：以哪个原生周期为底', () => {
  const cases: [string, string, NativeFrames, string | null][] = [
    ['原生就有的返回自己', 'M5', NATIVE, 'M5'],
    ['7 分钟从 1 分合', 'M7', NATIVE, 'M1'],
    ['45 分钟：能整除的最大原生周期是 15 分', 'M45', NATIVE, 'M15'],
    ['90 分钟：30 分整除 90 和一天，1 小时不整除 90', 'M90', NATIVE, 'M30'],
    ['3 小时从 1 小时合（2 小时不整除 3 小时）', 'H3', NATIVE, 'H1'],
    ['5 小时：只有 1 小时整除', 'H5', NATIVE, 'H1'],
    ['3 小时没有 1 小时时从 15 分合', 'H3', ['M1', 'M15'], 'M15'],
    ['不整除一天的原生周期不当底：45 秒整除不了的 7 分钟 / 一天', 'M14', ['M7', 'M1'], 'M1'],
    ['45 秒从 1 秒合', 'S45', NATIVE, 'S1'],
    ['没有 1 秒时秒级不提供，不拿分钟凑', 'S45', ['M1', 'M5', 'D'], null],
    ['秒也能从更大的原生秒周期合', 'S45', ['S5', 'M1'], 'S5'],
    ['秒从不整除的秒周期合不了', 'S45', ['S10', 'M1'], null],
    ['5 日只从日线合', 'D5', NATIVE, 'D'],
    ['日以上不从日内合：没有日线就不提供', 'D5', ['S1', 'M1', 'H1'], null],
    ['2 周先用周线', 'W2', NATIVE, 'W'],
    ['2 周没有周线时用日线', 'W2', ['M1', 'D'], 'D'],
    ['周也不从日内合', 'W2', ['M1', 'H4'], null],
    ['6 月先用月线', 'MN6', NATIVE, 'MN'],
    ['6 月没有月线时用日线', 'MN6', ['M1', 'D', 'W'], 'D'],
    ['6 月不从周线合（周不嵌在月里）', 'MN6', ['W'], null],
    ['1 年从月线合', 'Y', NATIVE, 'MN'],
    ['多日 / 多周 / 多月的原生周期不当底', 'D6', ['D3'], null],
    ['不合法的目标', 'M0', NATIVE, null],
    ['声明里不认识的 id 忽略', 'M7', ['X9', 'M1'], 'M1'],
    ['任何周期都原生', 'M7', 'all', 'M7'],
  ]
  it.each(cases)('%s', (_name, target, native, expected) => {
    expect(pickBase(target, native)).toBe(expected)
  })
})

describe('synthesisBase：图上标「由 X 合成」用', () => {
  it('合成的给底周期；原生的、合不出来的是 null', () => {
    expect(synthesisBase('M5', ['M1'])).toBe('M1')
    expect(synthesisBase('H4', ['M1', 'H1'])).toBe('H1')
    expect(synthesisBase('M1', ['M1'])).toBeNull()
    expect(synthesisBase('D', ['M1'])).toBeNull()
  })
})

describe('withResample：历史', () => {
  const sim = createSimFeed(fixedClock)
  const END = at('2026-09-20T10:17:31')
  /** 每个周期取一段 start 与 end 都落在桶中间的窗口（start 所在的那个桶不要，end 所在的桶要整桶）。 */
  const intervals: [string, string][] = [
    ['M7', '2026-09-20T09:11:00'],
    ['M45', '2026-09-20T02:11:00'],
    ['H3', '2026-09-18T01:11:00'],
    ['D5', '2026-08-02T05:11:00'],
    ['W2', '2026-03-02T05:11:00'],
    ['MN6', '2024-03-02T05:11:00'],
    ['Y', '2024-03-02T05:11:00'],
  ]

  for (const page of [1000, 7]) {
    describe(`每页向底要 ${page} 根`, () => {
      for (const [interval, from] of intervals) {
        const ranges: { name: string; request: Partial<Omit<BarsRequest, 'symbol' | 'interval' | 'signal'>> }[] = [
          { name: '最新的 12 根', request: { limit: 12 } },
          { name: '只要 1 根', request: { limit: 1 } },
          { name: 'end 落在桶中间', request: { end: END, limit: 9 } },
          { name: 'start 与 end 都落在桶中间', request: { start: at(from), end: END, limit: 1000 } },
        ]
        for (const { name, request } of ranges) {
          it(
            `${interval}：${name}`,
            async () => {
              const { feed, requests } = restrict(createSimFeed(fixedClock), NATIVE)
              const wrapped = withResample(feed, { native: () => NATIVE, page })
              const full = { symbol: SIM1, interval, signal: signal(), limit: 1, ...request }
              const expected = await sim.getBars(full)
              const actual = await wrapped.getBars(full)
              expectSameBars(actual, expected)
              expect(actual.length).toBeGreaterThan(0)
              // 向底要的都是原生周期，不是目标周期自己。
              expect(requests.every((item) => item.interval !== interval)).toBe(true)
              if (page === 7 && actual.length > 1) expect(requests.length).toBeGreaterThan(1)
            },
            SIM_SLOW,
          )
        }
      }
    })
  }

  it('S45：从 1 秒合，逐根相等', async () => {
    const { feed } = restrict(createSimFeed(fixedClock), NATIVE)
    const wrapped = withResample(feed, { native: () => NATIVE, page: 100 })
    for (const request of [{ limit: 8 }, { end: at('2026-10-01T03:04:05'), limit: 6 }]) {
      const expected = await sim.getBars({ symbol: SIM1, interval: 'S45', signal: signal(), ...request })
      const actual = await wrapped.getBars({ symbol: SIM1, interval: 'S45', signal: signal(), ...request })
      expectSameBars(actual, expected)
      expect(actual).toHaveLength(request.limit)
    }
  })

  it('最老那一根不残缺：limit 刚好切在桶中间时继续往左取到桶开头', async () => {
    // 每页只要 3 根，7 分钟的桶一定被页切开；最老一根仍是满的 7 根分钟线。
    const { feed } = restrict(createSimFeed(fixedClock), NATIVE)
    const wrapped = withResample(feed, { native: () => NATIVE, page: 3 })
    const end = at('2026-09-20T10:17:31')
    const actual = await wrapped.getBars({ symbol: SIM1, interval: 'M7', end, limit: 4, signal: signal() })
    const minutes = await sim.getBars({
      symbol: SIM1,
      interval: 'M1',
      start: actual[0].time,
      end: actual[0].time + 7 * MIN - 1,
      limit: 100,
      signal: signal(),
    })
    expect(minutes).toHaveLength(7)
    expect(actual[0].open).toBe(minutes[0].open)
    expect(actual[0].close).toBe(minutes[6].close)
    expect(actual[3].time).toBe(bucketStart(end, bucketRule(parseFrame('M7')!)))
  })

  it('end 落在桶中间：这个桶是整桶，到桶的结束', async () => {
    const { feed } = restrict(createSimFeed(fixedClock), NATIVE)
    const wrapped = withResample(feed, { native: () => NATIVE })
    const end = at('2026-09-20T10:17:31')
    const [bar] = await wrapped.getBars({ symbol: SIM1, interval: 'H3', end, limit: 1, signal: signal() })
    expect(bar.time).toBe(at('2026-09-20T09:00:00'))
    const hours = await sim.getBars({
      symbol: SIM1,
      interval: 'H1',
      start: bar.time,
      end: bar.time + 3 * 60 * MIN - 1,
      limit: 10,
      signal: signal(),
    })
    expect(hours.map((item) => item.time)).toEqual([
      at('2026-09-20T09:00:00'),
      at('2026-09-20T10:00:00'),
      at('2026-09-20T11:00:00'),
    ])
    expect(bar.close).toBe(hours[2].close)
  })

  it('数据源没有更早的了：最老的桶是残缺的，照样吐出来', async () => {
    const { feed } = restrict(createSimFeed(fixedClock), NATIVE)
    const wrapped = withResample(feed, { native: () => NATIVE })
    // 模拟市场从 2024-01-01 起有数据；5 日的桶按 epoch 日算，包着它的那个桶从 2023-12-29 起，只有后 3 天有数据。
    const bars = await wrapped.getBars({
      symbol: SIM1,
      interval: 'D5',
      end: SIM_EPOCH + 6 * 86_400_000,
      limit: 10,
      signal: signal(),
    })
    expect(bars.map((item) => item.time)).toEqual([at('2023-12-29T00:00:00'), at('2024-01-03T00:00:00')])
    const days = await sim.getBars({
      symbol: SIM1,
      interval: 'D',
      start: SIM_EPOCH,
      end: at('2024-01-02T00:00:00'),
      limit: 10,
      signal: signal(),
    })
    expect(days).toHaveLength(2)
    const first = combineBars(at('2023-12-29T00:00:00'), days)
    expect(bars[0].open).toBe(first.open)
    expect(bars[0].close).toBe(first.close)
    expect(bars[0].high).toBe(first.high)
  })

  it('原生就有的周期直接透传，不合成', async () => {
    const { feed, requests } = restrict(createSimFeed(fixedClock), NATIVE)
    const wrapped = withResample(feed, { native: () => NATIVE })
    const request = { symbol: SIM1, interval: 'M15', limit: 5, signal: signal() }
    expect(await wrapped.getBars(request)).toEqual(await sim.getBars(request))
    expect(requests).toHaveLength(1)
    expect(requests[0]).toBe(request)
  })

  it("声明 'all'（模拟市场）：任何周期都透传，包装不多此一举", async () => {
    const { feed, requests } = restrict(createSimFeed(fixedClock), ['M7', 'S45'])
    const wrapped = withResample(feed, { native: () => 'all' })
    const request = { symbol: SIM1, interval: 'M7', limit: 5, signal: signal() }
    expectSameBars(await wrapped.getBars(request), await sim.getBars(request))
    expect(requests).toEqual([request])
  })

  it('合不出来的周期报错；limit 为 0 不取数', async () => {
    const { feed, requests } = restrict(createSimFeed(fixedClock), ['M1', 'D'])
    const wrapped = withResample(feed, { native: () => ['M1', 'D'] })
    await expect(wrapped.getBars({ symbol: SIM1, interval: 'S45', limit: 3, signal: signal() })).rejects.toThrow(
      '这个数据源没有 45 秒 周期，也合不出来；它有的周期：1m, D',
    )
    await expect(wrapped.getBars({ symbol: SIM1, interval: 'X9', limit: 3, signal: signal() })).rejects.toThrow('X9')
    expect(await wrapped.getBars({ symbol: SIM1, interval: 'M7', limit: 0, signal: signal() })).toEqual([])
    expect(requests).toHaveLength(0)
  })

  it('日以上不从日内合：只有分钟线时 5 日不提供', async () => {
    const { feed } = restrict(createSimFeed(fixedClock), ['S1', 'M1', 'H1'])
    const wrapped = withResample(feed, { native: () => ['S1', 'M1', 'H1'] })
    await expect(wrapped.getBars({ symbol: SIM1, interval: 'D5', limit: 3, signal: signal() })).rejects.toThrow(
      '这个数据源没有 5 日 周期，也合不出来；它有的周期：1s, 1m, 1h',
    )
  })

  it('signal 取消：不再向底取数', async () => {
    const { feed, requests } = restrict(createSimFeed(fixedClock), NATIVE)
    const wrapped = withResample(feed, { native: () => NATIVE, page: 5 })
    const controller = new AbortController()
    const first = wrapped.getBars({ symbol: SIM1, interval: 'M7', limit: 50, signal: controller.signal })
    controller.abort()
    await expect(first).rejects.toThrow()
    const after = requests.length
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(requests).toHaveLength(after)
    expect(after).toBeLessThanOrEqual(1)
    const already = new AbortController()
    already.abort()
    const before = requests.length
    await expect(wrapped.getBars({ symbol: SIM1, interval: 'M7', limit: 5, signal: already.signal })).rejects.toThrow()
    expect(requests).toHaveLength(before)
  })

  it('其余方法原样透传', () => {
    const { feed } = restrict(createSimFeed(fixedClock), NATIVE)
    const wrapped = withResample(feed, { native: () => NATIVE })
    expect(wrapped.getTrades).toBe(feed.getTrades)
    expect(wrapped.subscribeDepth).toBe(feed.subscribeDepth)
    expect(wrapped.getVolumeAtPrice).toBe(feed.getVolumeAtPrice)
  })
})

/** 一个能手动推更新、手动控制补数什么时候回的底数据源。 */
function scriptedBase(history: readonly Bar[]) {
  const listeners = new Set<(bar: Bar, backfill?: boolean) => void>()
  const statuses = new Set<(live: boolean, message?: string) => void>()
  const requests: BarsRequest[] = []
  let hold: (() => void)[] | null = null
  let failNext: Error | null = null
  const feed: Datafeed = {
    async getBars(request) {
      requests.push(request)
      if (hold) await new Promise<void>((resolve) => hold!.push(resolve))
      request.signal.throwIfAborted()
      if (failNext) {
        const error = failNext
        failNext = null
        throw error
      }
      const inside = history.filter(
        (bar) => bar.time >= (request.start ?? -Infinity) && bar.time <= (request.end ?? Infinity),
      )
      return inside.slice(-request.limit)
    },
    subscribeBars(_request, onBar, onStatus) {
      listeners.add(onBar)
      if (onStatus) statuses.add(onStatus)
      return () => {
        listeners.delete(onBar)
        if (onStatus) statuses.delete(onStatus)
      }
    },
  }
  return {
    feed,
    requests,
    emit: (bar: Bar, backfill?: boolean) => {
      for (const listener of listeners) listener(bar, backfill)
    },
    listeners: () => listeners.size,
    pause: () => (hold = []),
    release: () => {
      const waiting = hold ?? []
      hold = null
      for (const resolve of waiting) resolve()
    },
    failOnce: (error: Error) => (failNext = error),
  }
}

const base = (time: number, index: number, extra: Partial<Bar> = {}): Bar => ({
  time,
  open: 100 + index,
  high: 103 + index,
  low: 98 + index,
  close: 101 + index,
  volume: 1 + (index % 3),
  buyVolume: 0.5,
  ...extra,
})

/** 独立于实现的对照：桶里已有的底柱（按时间升序）手工合成一根。 */
function oracle(time: number, rows: readonly Bar[]): Bar {
  const buy = rows.every((row) => row.buyVolume !== undefined)
  return {
    time,
    open: rows[0].open,
    high: Math.max(...rows.map((row) => row.high)),
    low: Math.min(...rows.map((row) => row.low)),
    close: rows[rows.length - 1].close,
    volume: rows.reduce((sum, row) => sum + row.volume, 0),
    ...(buy ? { buyVolume: rows.reduce((sum, row) => sum + row.buyVolume!, 0) } : {}),
  }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('withResample：实时', () => {
  const DAY0 = at('2026-10-06T00:00:00')
  // 7 分钟的桶从 00:00 起：[12:01, 12:08)、[12:08, 12:15)、[12:15, 12:22)、[12:22, 12:29)。
  const minute = (hour: number, min: number) => DAY0 + (hour * 60 + min) * MIN
  const history = Array.from({ length: 40 }, (_, index) => base(minute(12, index), index))

  function run(interval: string, native: readonly string[], rows: readonly Bar[]) {
    const source = scriptedBase(rows)
    const wrapped = withResample(source.feed, { native: () => native })
    const pushed: Bar[] = []
    const backfills: (boolean | undefined)[] = []
    const statuses: [boolean, Text | undefined][] = []
    const stop = wrapped.subscribeBars(
      { symbol: SIM1, interval },
      (bar, backfill) => {
        pushed.push(bar)
        backfills.push(backfill)
      },
      (live, message) => statuses.push([live, message]),
    )
    return { source, pushed, backfills, statuses, stop }
  }

  it('先订阅、再补桶里已收线的底柱；订阅期间到的更新先排队，补完按序放出', async () => {
    const { source, pushed, backfills, stop } = run('M7', ['M1'], history)
    expect(source.listeners()).toBe(1)
    // 没有更新就不知道在哪个桶，也不取数。
    expect(source.requests).toHaveLength(0)

    source.pause()
    const live22 = base(minute(12, 22), 22, { close: 130 })
    source.emit(live22)
    // 补桶的请求：桶开头起到这根更新之前，要够装下桶里的底柱。
    expect(source.requests).toHaveLength(1)
    expect(source.requests[0]).toMatchObject({
      interval: 'M1',
      start: minute(12, 22),
      end: minute(12, 22) - 1,
      limit: 7,
    })
    const next = base(minute(12, 23), 23)
    source.emit(next, true)
    expect(pushed).toHaveLength(0)

    source.release()
    await flush()
    // 12:22 是桶的第一根，之前没有收线的；排队的两条按序放出，补来的还是标明补来的。
    expect(backfills).toEqual([undefined, true])
    expect(pushed.map((bar) => bar.time)).toEqual([minute(12, 22), minute(12, 22)])
    expect(pushed[0]).toEqual(oracle(minute(12, 22), [live22]))
    expect(pushed[1]).toEqual(oracle(minute(12, 22), [live22, next]))
    stop()
  })

  it('开收高低量与一次性合出来的相等；桶中间开始订阅时补出前面已收线的', async () => {
    const { source, pushed, stop } = run('M7', ['M1'], history)
    // 从 12:17 开始订阅（桶 [12:15, 12:22) 的中间），12:15 12:16 已收线在 history 里。
    const stream = [
      base(minute(12, 17), 17, { close: 111 }),
      base(minute(12, 17), 17, { close: 112, high: 120 }),
      base(minute(12, 18), 18),
      base(minute(12, 19), 19, { low: 50 }),
      base(minute(12, 20), 20),
      base(minute(12, 21), 21),
      base(minute(12, 22), 22),
      base(minute(12, 22), 22, { close: 140, high: 150 }),
      base(minute(12, 23), 23),
    ]
    const truth = new Map<number, Bar>()
    for (const item of history.filter((bar) => bar.time < minute(12, 17))) truth.set(item.time, item)
    const expected: Bar[] = []
    for (const [index, item] of stream.entries()) {
      source.emit(item)
      if (index === 0) await flush()
      truth.set(item.time, item)
      const bucket = bucketStart(item.time, bucketRule(parseFrame('M7')!))
      const rows = [...truth.values()].filter((bar) => bar.time >= bucket && bar.time < bucket + 7 * MIN)
      expected.push(
        oracle(
          bucket,
          rows.sort((a, b) => a.time - b.time),
        ),
      )
    }
    await flush()
    expect(pushed).toEqual(expected)
    expect(pushed[0].open).toBe(history[15].open)
    stop()
  })

  it('换桶：旧桶的最后一次更新就是定稿，新桶从新桶的底柱重新算；旧桶的迟到更新丢掉', async () => {
    const { source, pushed, stop } = run('M7', ['M1'], history)
    source.emit(base(minute(12, 20), 20))
    await flush()
    source.emit(base(minute(12, 21), 21, { close: 777 }))
    const lastOfOld = pushed[pushed.length - 1]
    expect(lastOfOld.time).toBe(minute(12, 15))
    expect(lastOfOld.close).toBe(777)
    const count = pushed.length
    source.emit(base(minute(12, 22), 22))
    expect(pushed).toHaveLength(count + 1)
    expect(pushed[count]).toEqual(oracle(minute(12, 22), [base(minute(12, 22), 22)]))
    // 旧桶的迟到更新不再推。
    source.emit(base(minute(12, 21), 21, { close: 1 }))
    expect(pushed).toHaveLength(count + 1)
    // 旧桶定稿的值与历史里一次合出来的相等。
    const [folded] = await withResample(source.feed, { native: () => ['M1'] }).getBars({
      symbol: SIM1,
      interval: 'M7',
      end: minute(12, 15),
      limit: 1,
      signal: signal(),
    })
    expect(folded.time).toBe(lastOfOld.time)
    expect(folded.open).toBe(lastOfOld.open)
    expect(folded.high).toBe(lastOfOld.high)
    stop()
  })

  it('底周期缺柱（无成交的秒）：开盘取桶里第一根存在的，不补空柱', async () => {
    const second = (n: number) => DAY0 + 3_600_000 + n * 1000
    const rows = [base(second(0), 0), base(second(1), 1)]
    const { source, pushed, stop } = run('S5', ['S1'], rows)
    // 桶 [00:00:00, 00:00:05)（相对 01:00:00）里 0、1 秒有柱，2、3 秒没成交，4 秒又来了。
    source.emit(base(second(4), 4))
    await flush()
    expect(pushed).toEqual([oracle(second(0), [rows[0], rows[1], base(second(4), 4)])])
    stop()
    // 桶的头几秒没成交：开盘取第一根存在的底柱。
    const late = run('S5', ['S1'], [])
    late.source.emit(base(second(7), 7))
    await flush()
    late.source.emit(base(second(9), 9))
    expect(late.pushed.map((bar) => [bar.time, bar.open])).toEqual([
      [second(5), base(second(7), 7).open],
      [second(5), base(second(7), 7).open],
    ])
    expect(late.pushed[1].close).toBe(base(second(9), 9).close)
    late.stop()
  })

  it('buyVolume 有一根没有就不带；之后补上也要整桶都有才带', async () => {
    const { source, pushed, stop } = run('M7', ['M1'], [])
    const noBuy: Bar = { time: minute(12, 22), open: 1, high: 2, low: 0.5, close: 1.5, volume: 4 }
    source.emit(noBuy)
    await flush()
    source.emit(base(minute(12, 23), 23))
    expect(pushed[0]).not.toHaveProperty('buyVolume')
    expect(pushed[1]).not.toHaveProperty('buyVolume')
    expect(pushed[1].volume).toBe(4 + base(minute(12, 23), 23).volume)
    stop()
  })

  it('取消订阅：停掉底的订阅，之后的更新不再推，还在途的补数也不再放出', async () => {
    const { source, pushed, stop } = run('M7', ['M1'], history)
    source.pause()
    source.emit(base(minute(12, 20), 20))
    const signalOfFill = source.requests[0].signal
    expect(signalOfFill.aborted).toBe(false)
    stop()
    expect(signalOfFill.aborted).toBe(true)
    expect(source.listeners()).toBe(0)
    source.release()
    await flush()
    expect(pushed).toHaveLength(0)
    // 订阅着的时候取消也一样。
    const second = run('M7', ['M1'], history)
    second.source.emit(base(minute(12, 20), 20))
    await flush()
    expect(second.pushed).toHaveLength(1)
    second.stop()
    second.source.emit(base(minute(12, 21), 21))
    expect(second.pushed).toHaveLength(1)
    expect(second.source.listeners()).toBe(0)
  })

  it('补数失败：报未连接并丢掉排队的，下一条更新再补一次，成功了报已连接', async () => {
    const { source, pushed, statuses, stop } = run('M7', ['M1'], history)
    source.failOnce(new Error('网络断了'))
    source.emit(base(minute(12, 20), 20))
    await flush()
    expect(pushed).toHaveLength(0)
    expect(statuses[statuses.length - 1]).toEqual([
      false,
      expect.objectContaining({ id: 'market.resample.baseFailed' }),
    ])
    expect(textOf(statuses[statuses.length - 1][1]!)).toContain('网络断了')
    source.emit(base(minute(12, 21), 21))
    await flush()
    expect(source.requests).toHaveLength(2)
    expect(statuses[statuses.length - 1]).toEqual([true, undefined])
    expect(pushed).toHaveLength(1)
    expect(pushed[0]).toEqual(
      oracle(minute(12, 15), [
        ...history.filter((bar) => bar.time >= minute(12, 15) && bar.time < minute(12, 21)),
        base(minute(12, 21), 21),
      ]),
    )
    stop()
  })

  it('原生就有的周期直接订阅；合不出来的周期报未连接、不订阅', () => {
    const native = run('M1', ['M1'], history)
    expect(native.source.listeners()).toBe(1)
    native.source.emit(history[0])
    expect(native.pushed).toEqual([history[0]])
    native.stop()
    const bad = run('S45', ['M1'], history)
    expect(bad.source.listeners()).toBe(0)
    expect(bad.statuses[0][0]).toBe(false)
    expect(textOf(bad.statuses[0][1]!)).toContain('45 秒')
    bad.stop()
  })

  it('模拟市场当对照：桶中间开始逐根喂 1 分钟线，整桶都喂过的 7 分钟桶最后一次推的与模拟市场自己算的相等', async () => {
    const simFeed = createSimFeed(fixedClock)
    const { feed } = restrict(simFeed, ['M1'])
    // 08:05 在桶 [08:03, 08:10) 中间：08:03、08:04 要靠补桶从模拟市场取。
    const start = at('2026-09-20T08:05:00')
    const minutes = await simFeed.getBars({
      symbol: SIM1,
      interval: 'M1',
      start,
      end: start + 59 * MIN,
      limit: 60,
      signal: signal(),
    })
    expect(minutes).toHaveLength(60)
    let emit: (bar: Bar) => void = () => {}
    const driven: Datafeed = {
      ...feed,
      subscribeBars: (_request, onBar) => {
        emit = onBar
        return () => {}
      },
    }
    const pushed: Bar[] = []
    const stop = withResample(driven, { native: () => ['M1'] }).subscribeBars({ symbol: SIM1, interval: 'M7' }, (bar) =>
      pushed.push(bar),
    )
    for (const item of minutes) {
      emit(item)
      await flush()
    }
    const lastPerBucket = new Map<number, Bar>()
    for (const bar of pushed) lastPerBucket.set(bar.time, bar)
    const rule = bucketRule(parseFrame('M7')!)
    const expected = (
      await simFeed.getBars({
        symbol: SIM1,
        interval: 'M7',
        start: at('2026-09-20T08:03:00'),
        end: start + 59 * MIN,
        limit: 100,
        signal: signal(),
      })
    ).filter((bar) => bucketEnd(bar.time, rule) <= start + 60 * MIN)
    expect(expected.length).toBeGreaterThan(5)
    expectSameBars(
      expected.map((bar) => lastPerBucket.get(bar.time)!),
      expected,
    )
    stop()
  })
})
