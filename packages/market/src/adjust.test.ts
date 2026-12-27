// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import type { Bar, BarsRequest, Datafeed } from '@katanaview/chart/datafeed'
import { adjustBars, exRightsRatio, factorAt, stampReference, withAdjustment, type AdjustFactor } from './adjust'
import { textOf, type Text } from './wire/message'
import { dayReference } from './sim/ashare'
import { isTradingDay } from './rules'
import { SIM_EX_RIGHTS_DATE, SIM_FUND_SPLIT_DATE, SIM_INSTRUMENTS, simBars, simFactors } from './sim/sim-market'

// 比例复权（#460）。金样例是手算的一只股票，两次除权除息（数是为了好算挑的，不是哪只真股票）：
// - 2025-06-16 除权除息「10 送 3 派 5」：每股送 0.3 股、派现 0.5 元，除权前一天（06-13）收盘 20.00。
//   除权参考价 =（20.00 − 0.50）÷（1 + 0.3）= 15.00，比例 = 20.00 ÷ 15.00 = 4/3。
// - 2025-09-15 除权「10 转 10」：每股转增 1 股，除权前一天（09-12）收盘 18.00。参考价 = 18.00 ÷ 2 = 9.00，比例 = 2。
// 后复权因子（新浪 hfq 的口径，连乘）：06-16 之前 1，06-16 起 4/3，09-15 起 4/3 × 2 = 8/3。
// 前复权 = 不复权 × 因子 ÷ 最新因子（8/3）：06-13 那根 × 3/8 = 0.375，06-16 到 09-12 × 1/2，09-15 起不变。
//   06-13 收盘 20.00 → 7.50，正好等于 06-16 参考价 15.00 的前复权（15.00 × 1/2）：复权后在除权日接得上，这就是比例口径的意思。
// 后复权 = 不复权 × 因子：06-13 不变，06-16 收盘 15.50 × 4/3 = 20.6667，09-15 收盘 9.30 × 8/3 = 24.80。
// 等差口径（逐次减每股分红）会把 06-13 写成 20.00 − 0.50 = 19.50 而不管送股，比例口径不这样算，#460 明确不用它。

const DAY = 86_400_000
const day = (date: string) => Date.parse(`${date}T00:00:00Z`)
const signal = () => new AbortController().signal

const bar = (date: string, open: number, high: number, low: number, close: number): Bar => ({
  time: day(date),
  open,
  high,
  low,
  close,
  volume: 1000,
})

const RAW: Bar[] = [
  bar('2025-06-13', 19.6, 20.4, 19.2, 20.0),
  bar('2025-06-16', 15.2, 15.6, 14.8, 15.5),
  bar('2025-09-12', 17.8, 18.3, 17.5, 18.0),
  bar('2025-09-15', 9.1, 9.4, 8.9, 9.3),
]
const FACTORS: AdjustFactor[] = [
  { time: day('1900-01-01'), factor: 1 },
  { time: day('2025-06-16'), factor: 4 / 3 },
  { time: day('2025-09-15'), factor: 8 / 3 },
]

/** 开高低收四个数，比到 4 位小数。 */
const ohlc = (bars: readonly Bar[]) => bars.map((item) => [item.open, item.high, item.low, item.close])
function expectPrices(bars: readonly Bar[], expected: number[][]) {
  const got = ohlc(bars)
  expect(got).toHaveLength(expected.length)
  got.forEach((row, index) => row.forEach((value, column) => expect(value).toBeCloseTo(expected[index][column], 4)))
}

describe('比例复权的算法（手算金样例）', () => {
  it('除权比例 = 前收 ÷ 除权参考价（交易所口径）：10 送 3 派 5 是 4/3，10 转 10 是 2，配股也按同一个式子', () => {
    expect(exRightsRatio({ prevClose: 20, cash: 0.5, bonus: 0.3 })).toBeCloseTo(4 / 3, 12)
    expect(exRightsRatio({ prevClose: 18, bonus: 1 })).toBe(2)
    // 10 配 3、配股价 8 元，前收 12：参考价 =（12 + 8 × 0.3）÷ 1.3 = 11.0769，比例 = 1.0833。
    expect(exRightsRatio({ prevClose: 12, rights: 0.3, rightsPrice: 8 })).toBeCloseTo(12 / (14.4 / 1.3), 12)
  })

  it('每一刻的因子：最早一项之前是 1，生效日当天起用新因子', () => {
    expect(factorAt(FACTORS, day('1899-12-31'))).toBe(1)
    expect(factorAt(FACTORS, day('2025-06-13'))).toBe(1)
    expect(factorAt(FACTORS, day('2025-06-16'))).toBe(4 / 3)
    // 除权日盘中的分钟柱（北京 09:30 = UTC 01:30）也用新因子。
    expect(factorAt(FACTORS, day('2025-06-16') + 90 * 60_000)).toBe(4 / 3)
    expect(factorAt(FACTORS, day('2026-01-05'))).toBe(8 / 3)
    expect(factorAt([], day('2026-01-05'))).toBe(1)
  })

  it('前复权：最新一根是真实价，更早的按比例往下调，在除权日接得上', () => {
    const forward = adjustBars(RAW, FACTORS, 'forward')
    expectPrices(forward, [
      [7.35, 7.65, 7.2, 7.5],
      [7.6, 7.8, 7.4, 7.75],
      [8.9, 9.15, 8.75, 9.0],
      [9.1, 9.4, 8.9, 9.3],
    ])
    // 06-13 的前复权收盘 = 06-16 参考价 15.00 的前复权；09-12 的 = 09-15 参考价 9.00。
    expect(forward[0].close).toBeCloseTo(15 * 0.5, 10)
    expect(forward[2].close).toBeCloseTo(9, 10)
    // 量不调。
    expect(forward.map((item) => item.volume)).toEqual(RAW.map((item) => item.volume))
  })

  it('后复权：最早一根是真实价，之后的按比例往上调', () => {
    expectPrices(adjustBars(RAW, FACTORS, 'backward'), [
      [19.6, 20.4, 19.2, 20.0],
      [20.2667, 20.8, 19.7333, 20.6667],
      [23.7333, 24.4, 23.3333, 24.0],
      [24.2667, 25.0667, 23.7333, 24.8],
    ])
  })

  it('不复权和没有因子的品种原样返回', () => {
    expect(adjustBars(RAW, FACTORS, 'none')).toEqual(RAW)
    expect(adjustBars(RAW, [], 'forward')).toEqual(RAW)
  })
})

/** 一个只认不复权请求的数据源：日线是 RAW 的同一种柱，周线是「整周不复权」的柱（拿它乘因子就是错的）。 */
function rawFeed(daily: readonly Bar[]) {
  const requests: BarsRequest[] = []
  const subscriptions: { symbol: string; interval: string; adjust?: string }[] = []
  let push: ((item: Bar, backfill?: boolean) => void) | null = null
  const feed: Datafeed = {
    async getBars(request) {
      requests.push(request)
      const inRange = daily.filter(
        (item) =>
          (request.start === undefined || item.time >= request.start) &&
          (request.end === undefined || item.time <= request.end),
      )
      if (request.interval === 'D') return inRange.slice(-request.limit)
      throw new Error(`假数据源只有日线：${request.interval}`)
    },
    subscribeBars(request, onBar) {
      subscriptions.push(request)
      push = onBar
      return () => {
        push = null
      }
    },
  }
  return { feed, requests, subscriptions, push: (item: Bar, backfill?: boolean) => push?.(item, backfill) }
}

describe('stampReference：一字板的参考昨收（往日，由复权因子算出）', () => {
  const halving: AdjustFactor[] = [{ time: day('2025-06-18'), factor: 2 }]
  const at = (iso: string, close: number): Bar => ({
    time: Date.parse(iso),
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
  })
  const normal = (iso: string, close: number): Bar => ({ ...at(iso, close), high: close + 1, low: close - 1 })

  it('前收 20、除权参考价 10、一字涨停 11：参考昨收是 10', () => {
    const bars = [normal('2025-06-17T00:00:00Z', 20), at('2025-06-18T00:00:00Z', 11)]
    expect(stampReference(bars, halving)[1].referenceClose).toBe(10)
  })

  it('没有除权的日子：参考昨收就是前一个交易日的收盘；只写一字板，别的柱原样', () => {
    const bars = [
      normal('2025-06-19T00:00:00Z', 10.6),
      at('2025-06-20T00:00:00Z', 11.66),
      normal('2025-06-23T00:00:00Z', 11),
    ]
    const out = stampReference(bars, halving)
    expect(out[1].referenceClose).toBe(10.6)
    expect(out[0]).toBe(bars[0])
    expect(out[2]).toBe(bars[2])
  })

  it('日内：除权日每一根一字都带前一个交易日收盘 ÷ 比例；前一天不在这批里的不写', () => {
    const bars = [normal('2025-06-17T07:00:00Z', 21), at('2025-06-18T01:31:00Z', 11), at('2025-06-18T01:32:00Z', 11)]
    expect(stampReference(bars, halving).map((item) => item.referenceClose)).toEqual([undefined, 10.5, 10.5])
    expect(stampReference(bars.slice(1), halving).map((item) => item.referenceClose)).toEqual([undefined, undefined])
  })

  it('已经带着参考昨收的（今天的，来自行情报价）不动；没有因子：原样', () => {
    const quoted = { ...at('2025-06-18T00:00:00Z', 11), referenceClose: 10 }
    expect(stampReference([normal('2025-06-17T00:00:00Z', 20), quoted], halving)[1]).toBe(quoted)
    const bars = [normal('2025-06-17T00:00:00Z', 20), at('2025-06-18T00:00:00Z', 11)]
    expect(stampReference(bars, [])).toEqual(bars)
  })
})

const WEEK_PLAIN: Bar[] = [
  { time: day('2025-06-16'), open: 20, high: 21, low: 19, close: 20.5, volume: 1 },
  { time: day('2025-06-17'), open: 20.5, high: 22, low: 20, close: 21, volume: 1 },
]

describe('不复权的柱：参考昨收在后台补，不挡行情', () => {
  const EX = [
    { time: day('2025-06-17'), open: 20, high: 21, low: 19, close: 20, volume: 1 },
    { time: day('2025-06-18'), open: 11, high: 11, low: 11, close: 11, volume: 1 },
  ] satisfies Bar[]
  const halving: AdjustFactor[] = [{ time: day('2025-06-18'), factor: 2 }]
  const deferred = <T>() => {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((done, fail) => ((resolve = done), (reject = fail)))
    return { promise, resolve, reject }
  }
  const setup = (factors: (symbol: string) => Promise<readonly AdjustFactor[]>) => {
    const raw = rawFeed(EX)
    const calls: string[] = []
    const adjusted = withAdjustment(raw.feed, {
      factors: (symbol) => (calls.push(symbol), factors(symbol)),
    })
    const ask = (symbol = 'X', adjust?: 'none' | 'forward') =>
      adjusted.getBars({ symbol, interval: 'D', ...(adjust ? { adjust } : {}), limit: 10, signal: signal() })
    return { adjusted, calls, ask }
  }

  it('因子还没到（慢 200 毫秒）：行情先出来、没有参考价（中性色）；因子到了通知重取，再取就带上', async () => {
    const wait = deferred<readonly AdjustFactor[]>()
    const { adjusted, calls, ask } = setup(() => wait.promise)
    const reset = vi.fn()
    const stop = adjusted.subscribeBars({ symbol: 'X', interval: 'D' }, () => {}, undefined, reset)
    const first = await ask()
    expect(first.map((item) => item.referenceClose)).toEqual([undefined, undefined])
    expect(reset).not.toHaveBeenCalled()
    wait.resolve(halving)
    await vi.waitFor(() => expect(reset).toHaveBeenCalledTimes(1))
    expect((await ask())[1].referenceClose).toBe(10)
    expect(calls).toEqual(['X'])
    stop()
  })

  it('断网、被限流（429）：行情照常给、没有参考价，不抛；一分钟内不再问，同一只票只问一次', async () => {
    const { ask, calls } = setup(async () => {
      throw new Error('HTTP 429')
    })
    for (let round = 0; round < 3; round++) expect((await ask())[1].referenceClose).toBeUndefined()
    await Promise.resolve()
    expect(calls).toEqual(['X'])
  })

  it('两只同时：一只的因子一直不回，不挡另一只', async () => {
    const stuck = deferred<readonly AdjustFactor[]>()
    const { ask, calls } = setup((symbol) => (symbol === 'A' ? stuck.promise : Promise.resolve(halving)))
    expect((await ask('A')).length).toBe(2)
    await ask('B')
    await vi.waitFor(async () => expect((await ask('B'))[1].referenceClose).toBe(10))
    expect(calls.filter((symbol) => symbol === 'A')).toEqual(['A'])
  })

  it('前复权取过的因子直接用：之后不复权的请求不再问', async () => {
    const { ask, calls } = setup(async () => halving)
    await ask('X', 'forward')
    expect((await ask())[1].referenceClose).toBe(10)
    expect(calls).toEqual(['X'])
  })

  it('这一批里没有一字板：不为参考价去问因子', async () => {
    const raw = rawFeed(WEEK_PLAIN)
    const calls: string[] = []
    const adjusted = withAdjustment(raw.feed, { factors: async (symbol) => (calls.push(symbol), halving) })
    await adjusted.getBars({ symbol: 'X', interval: 'D', limit: 10, signal: signal() })
    expect(calls).toEqual([])
  })
})

describe('withAdjustment：在数据源外面套上复权', () => {
  // 一周五根日线，周三（2025-06-18）除权，比例 2：周一、周二的不复权价是周三之后的两倍。
  const WEEK = [
    bar('2025-06-16', 20, 21, 19.5, 20.5),
    bar('2025-06-17', 20.5, 22, 20, 21),
    bar('2025-06-18', 10.4, 10.8, 10.2, 10.6),
    bar('2025-06-19', 10.6, 10.9, 10.3, 10.5),
    bar('2025-06-20', 10.5, 11, 10.4, 10.8),
  ]
  const halving: AdjustFactor[] = [{ time: day('2025-06-18'), factor: 2 }]

  it('不复权的请求原样透传；复权的请求里面的数据源只看到不复权的（不带 adjust）', async () => {
    const raw = rawFeed(WEEK)
    const adjusted = withAdjustment(raw.feed, { factors: async () => halving })
    expect(await adjusted.getBars({ symbol: 'X', interval: 'D', limit: 10, signal: signal() })).toEqual(WEEK)
    expect(await adjusted.getBars({ symbol: 'X', interval: 'D', adjust: 'none', limit: 10, signal: signal() })).toEqual(
      WEEK,
    )
    const forward = await adjusted.getBars({
      symbol: 'X',
      interval: 'D',
      adjust: 'forward',
      limit: 10,
      signal: signal(),
    })
    expect(forward.map((item) => item.close)).toEqual([10.25, 10.5, 10.6, 10.5, 10.8])
    expect(raw.requests.every((request) => request.adjust === undefined)).toBe(true)
  })

  it('周线：除权日落在周中间时，从复权好的日线合，不拿整周的柱乘一个因子', async () => {
    const raw = rawFeed(WEEK)
    const adjusted = withAdjustment(raw.feed, { factors: async () => halving })
    const [week] = await adjusted.getBars({ symbol: 'X', interval: 'W', adjust: 'forward', limit: 1, signal: signal() })
    // 周一开盘 20 前复权是 10；最高是周二的 22 前复权 11 和周五的 11 一样高；最低是周一的 19.5 前复权 9.75。
    expect(week).toMatchObject({ time: day('2025-06-16'), open: 10, high: 11, low: 9.75, close: 10.8 })
    expect(raw.requests.map((request) => request.interval)).toEqual(['D'])
    const [backward] = await adjusted.getBars({
      symbol: 'X',
      interval: 'W',
      adjust: 'backward',
      limit: 1,
      signal: signal(),
    })
    expect(backward).toMatchObject({ open: 20, high: 22, low: 19.5, close: 21.6 })
  })

  it('实时：因子到了才推，推的是复权好的；取不到因子报未连接，不推没复权的柱冒充', async () => {
    const raw = rawFeed(WEEK)
    let resolveFactors: (factors: AdjustFactor[]) => void = () => {}
    const adjusted = withAdjustment(raw.feed, {
      factors: () => new Promise<AdjustFactor[]>((resolve) => (resolveFactors = resolve)),
    })
    const got: Bar[] = []
    const backfills: unknown[] = []
    const stop = adjusted.subscribeBars({ symbol: 'X', interval: 'D', adjust: 'backward' }, (item, backfill) => {
      got.push(item)
      backfills.push(backfill)
    })
    expect(raw.subscriptions).toEqual([{ symbol: 'X', interval: 'D' }])
    raw.push(WEEK[4], true)
    expect(got).toEqual([])
    resolveFactors(halving)
    await Promise.resolve()
    await Promise.resolve()
    expect(got.map((item) => item.close)).toEqual([21.6])
    raw.push({ ...WEEK[4], close: 11 })
    expect(got.map((item) => item.close)).toEqual([21.6, 22])
    // 补来的那根经过复权还是标明补来的。
    expect(backfills).toEqual([true, undefined])
    stop()

    const failing = withAdjustment(rawFeed(WEEK).feed, { factors: async () => Promise.reject(new Error('上游拒绝')) })
    const statuses: [boolean, Text | undefined][] = []
    failing.subscribeBars(
      { symbol: 'X', interval: 'D', adjust: 'forward' },
      (item) => got.push(item),
      (live, message) => statuses.push([live, message]),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(statuses).toEqual([
      [
        false,
        { id: 'market.adjust.factorsFailed', message: '复权因子没取到：{reason}', values: { reason: '上游拒绝' } },
      ],
    ])
    expect(textOf(statuses[0][1]!)).toBe('复权因子没取到：上游拒绝')
  })

  it('取因子失败时 getBars 报错，不回不复权的柱', async () => {
    const adjusted = withAdjustment(rawFeed(WEEK).feed, { factors: async () => Promise.reject(new Error('限频')) })
    await expect(
      adjusted.getBars({ symbol: 'X', interval: 'D', adjust: 'forward', limit: 5, signal: signal() }),
    ).rejects.toThrow('限频')
  })
})

describe('模拟 A 股的除权事件（模拟深主板）', () => {
  const instrument = SIM_INSTRUMENTS.find((item) => item.code === '004998')!
  const exDay = day(SIM_EX_RIGHTS_DATE)
  const now = day('2026-10-08') + 7 * 3_600_000

  it('除权日是交易日；只有它有因子，因子 = 除权前一天的不复权收盘 ÷ 除权参考价', () => {
    expect(isTradingDay(SIM_EX_RIGHTS_DATE, 'cn')).toBe(true)
    const factors = simFactors(instrument.ref)
    expect(factors).toHaveLength(1)
    expect(factors[0].time).toBe(exDay)
    const reference = dayReference(instrument, exDay)!.prevClose
    let before = exDay - DAY
    while (!dayReference(instrument, before)) before -= DAY
    const close = dayReference(instrument, before)!.close
    // 10 送 3 派 5：参考价 =（前收 − 0.5）÷ 1.3（取到分）。
    expect(reference).toBeCloseTo((close - 0.5) / 1.3, 2)
    expect(factors[0].factor).toBe(close / reference)
    expect(factors[0].factor).toBeGreaterThan(1.3)
    const withEvents = SIM_INSTRUMENTS.filter((item) => item.sim.exRights).map((item) => item.code)
    expect(withEvents).toEqual(['004998', '589990'])
    for (const other of SIM_INSTRUMENTS.filter((item) => !item.sim.exRights)) expect(simFactors(other.ref)).toEqual([])
  })

  it('模拟 ETF：1 拆 2 派 0.02，参考价按 0.001 取整，因子略大于 2；前复权后拆分前后接得上', () => {
    const fund = SIM_INSTRUMENTS.find((item) => item.code === '589990')!
    const splitDay = day(SIM_FUND_SPLIT_DATE)
    const [factor] = simFactors(fund.ref)
    expect(factor.time).toBe(splitDay)
    const reference = dayReference(fund, splitDay)!.prevClose
    expect(Number(reference.toFixed(3))).toBe(reference)
    expect(factor.factor).toBeGreaterThan(2)
    expect(factor.factor).toBeLessThan(2.1)
    const raw = simBars(fund, 'D', { start: splitDay - 5 * DAY, end: splitDay + 5 * DAY, limit: 20, now })
    const forward = adjustBars(raw, [factor], 'forward')
    const last = raw.findLastIndex((item) => item.time < splitDay)
    // 不复权在拆分日跳下一半；前复权后前一天收盘与拆分日开盘差不到 10%（涨跌停幅度）。
    expect(raw[last + 1].open / raw[last].close).toBeLessThan(0.6)
    expect(Math.abs(forward[last + 1].open / forward[last].close - 1)).toBeLessThan(0.1)
  })

  it('不复权的日线在除权日跳下来；前复权后除权日之前的按比例变了，之后的不变', () => {
    const raw = simBars(instrument, 'D', { start: exDay - 10 * DAY, end: exDay + 10 * DAY, limit: 100, now })
    const [{ factor }] = simFactors(instrument.ref)
    const forward = adjustBars(raw, simFactors(instrument.ref), 'forward')
    const before = raw.filter((item) => item.time < exDay)
    const after = raw.filter((item) => item.time >= exDay)
    expect(before.length).toBeGreaterThan(3)
    expect(after.length).toBeGreaterThan(3)
    // 不复权价在除权日跳了一截（比例大于 1.3，比一天的涨跌停 10% 大得多）。
    expect(before.at(-1)!.close / after[0].open).toBeGreaterThan(1.2)
    forward.forEach((item, index) => {
      const expected = item.time < exDay ? raw[index].close / factor : raw[index].close
      expect(item.close).toBeCloseTo(expected, 10)
    })
    // 前复权后在除权日接得上：除权前一天的前复权收盘就是除权参考价。
    expect(forward[before.length - 1].close).toBeCloseTo(dayReference(instrument, exDay)!.prevClose, 10)
  })
})
