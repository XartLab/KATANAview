// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import { withHistoryReplay, type ReplayClock } from '@katanaview/market/history-replay'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { ashareReplayBars, barEnd } from './replay.ts'

// A 股回放的 K 线截取（#2396）。用一份手写的「交易所历史」：每个周期存哪些柱由用例定，取数按公开接口的样子
// （end 之前最近的 limit 根）；分钟线有限的情形（最近几百根）靠只存一部分来造。

const MIN = 60_000
const HOUR = 60 * MIN
const SYMBOL = '600519.XSHG'
const day = (date: string) => Date.parse(`${date}T00:00:00Z`)
/** 北京时间 → 毫秒（UTC+8，没有夏令时）。 */
const at = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)
const signal = () => new AbortController().signal

const bar = (time: number, price: number, volume = 10): Bar => ({
  time,
  open: price,
  high: price + 0.5,
  low: price - 0.5,
  close: price + 0.25,
  volume,
})

/** 一天里的分钟柱（北京时间 09:30–11:30、13:00–15:00，每 minutes 一根），价格随序号涨。 */
function sessionBars(date: string, minutes: number, base = 100): Bar[] {
  const open = day(date) + 1.5 * HOUR
  const spans: [number, number][] = [
    [open, open + 120 * MIN],
    [open + 210 * MIN, open + 330 * MIN],
  ]
  return spans.flatMap(([from, to]) =>
    Array.from({ length: (to - from) / (minutes * MIN) }, (_, index) =>
      bar(from + index * minutes * MIN, base + (from - open) / MIN / 10 + index * minutes * 0.01),
    ),
  )
}

type History = Partial<Record<string, Bar[]>>

function fakeFeed(history: History) {
  const calls: BarsRequest[] = []
  const feed: ServedFeed = {
    getBars: async (request) => {
      calls.push(request)
      const all = history[request.interval] ?? []
      const found = all.filter(
        (item) => item.time >= (request.start ?? -Infinity) && item.time <= (request.end ?? Infinity),
      )
      return found.slice(-(request.limit ?? found.length))
    },
    subscribeBars: () => () => {},
  }
  return { feed, calls }
}

const DAYS = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'] // 周一到周四
const dailyBars = (dates: string[]) => dates.map((date, index) => bar(day(date), 100 + index, 1000))

async function bars(
  history: History,
  interval: string,
  time: number,
  extra: Partial<BarsRequest> = {},
  make = ashareReplayBars({ wall: () => at('2026-11-27', '12:00') }),
) {
  const { feed, calls } = fakeFeed(history)
  const out = await make({
    feed,
    at: time,
    request: { symbol: SYMBOL, interval, end: time, limit: 100, signal: signal(), ...extra },
  })
  return { out, calls }
}

describe('barEnd：柱什么时候收盘', () => {
  it('日柱 15:00 收，周柱到周五 15:00，月柱到下个月 1 号，分钟柱开盘加周期', () => {
    expect(barEnd('D', day('2026-11-26'))).toBe(at('2026-11-26', '15:00'))
    expect(barEnd('W', day('2026-11-23'))).toBe(at('2026-11-27', '15:00'))
    expect(barEnd('MN', day('2026-11-01'))).toBe(day('2026-12-01'))
    expect(barEnd('H1', at('2026-11-26', '10:30'))).toBe(at('2026-11-26', '11:30'))
    expect(barEnd('M5', at('2026-11-26', '09:30'))).toBe(at('2026-11-26', '09:35'))
    expect(barEnd('S1', 0)).toBeNull()
  })
})

describe('ashareReplayBars：日线', () => {
  const history = { D: dailyBars(DAYS), M1: sessionBars('2026-11-26', 1) }

  it('回放到盘中：前几天的日柱照原样，当天那根只由回放时刻之前收盘的分钟柱合成（不含 10:30 以后）', async () => {
    const { out } = await bars(history, 'D', at('2026-11-26', '10:30'))
    expect(out.map((item) => item.time)).toEqual(DAYS.map(day))
    const today = out[3]
    const parts = history.M1.filter((item) => item.time < at('2026-11-26', '10:30'))
    expect(parts).toHaveLength(60)
    expect(today.open).toBe(parts[0].open)
    expect(today.close).toBe(parts[59].close)
    expect(today.high).toBe(Math.max(...parts.map((item) => item.high)))
    expect(today.volume).toBe(600)
    // 与整根日柱不同：整根是收盘后才知道的
    expect(today.volume).not.toBe(history.D[3].volume)
  })

  it('开盘那一刻还没有收盘的分钟柱：当天那根不给，走完才出现', async () => {
    const { out } = await bars(history, 'D', at('2026-11-26', '09:30'))
    expect(out.map((item) => item.time)).toEqual(DAYS.slice(0, 3).map(day))
  })

  it('收盘之后当天的日柱就是已收盘的，原样给', async () => {
    const { out } = await bars(history, 'D', at('2026-11-26', '15:00'))
    expect(out).toEqual(history.D)
  })

  it('这一天没有分钟线可用（太久以前）：当天那根不给，不拿整根冒充', async () => {
    const { out } = await bars({ D: history.D }, 'D', at('2026-11-26', '10:30'))
    expect(out.map((item) => item.time)).toEqual(DAYS.slice(0, 3).map(day))
  })

  it('1 分钟只剩最近一段（不从开盘起）时换 5 分钟线合', async () => {
    const m1 = sessionBars('2026-11-26', 1).slice(40)
    const { out } = await bars({ ...history, M1: m1, M5: sessionBars('2026-11-26', 5) }, 'D', at('2026-11-26', '10:30'))
    const today = out[3]
    expect(today.time).toBe(day('2026-11-26'))
    expect(today.volume).toBe(120) // 12 根 5 分钟柱，每根 10
  })

  it('回放的那天不是交易日（周六）：不造当天的柱', async () => {
    const { out } = await bars({ D: history.D }, 'D', at('2026-11-28', '10:30'))
    expect(out).toEqual(history.D)
  })

  it('不给回放时刻之后的柱，也不超过 limit（最新那根合不出来时仍给满）', async () => {
    const { out } = await bars({ D: history.D }, 'D', at('2026-11-26', '10:30'), { limit: 2 })
    expect(out.map((item) => item.time)).toEqual([day('2026-11-24'), day('2026-11-25')])
    const later = await bars({ D: dailyBars([...DAYS, '2026-11-27']) }, 'D', at('2026-11-26', '15:00'))
    expect(Math.max(...later.out.map((item) => item.time))).toBe(day('2026-11-26'))
  })
})

describe('ashareReplayBars：分钟线与 60 分钟线', () => {
  const history = {
    M1: sessionBars('2026-11-26', 1),
    M5: sessionBars('2026-11-26', 5),
    H1: sessionBars('2026-11-26', 60),
  }

  it('60 分钟柱按 09:30 起切，正在走的那根由 1 分钟柱合到回放时刻', async () => {
    const { out } = await bars(history, 'H1', at('2026-11-26', '11:00'))
    expect(out.map((item) => item.time)).toEqual([at('2026-11-26', '09:30'), at('2026-11-26', '10:30')])
    expect(out[0]).toEqual(history.H1[0]) // 09:30 那根 10:30 收了，原样
    expect(out[1].volume).toBe(300) // 10:30–10:59 共 30 根 1 分钟
    expect(out[1].high).not.toBe(history.H1[1].high)
  })

  it('正好在整点：上一根刚收盘、新的一根还没有分钟柱，不给新的', async () => {
    const { out } = await bars(history, 'H1', at('2026-11-26', '10:30'))
    expect(out.map((item) => item.time)).toEqual([at('2026-11-26', '09:30')])
  })

  it('午休与下午：13:00 起的那根单独算，不并上午的', async () => {
    const { out } = await bars(history, 'H1', at('2026-11-26', '13:20'))
    expect(out.map((item) => item.time)).toEqual([
      at('2026-11-26', '09:30'),
      at('2026-11-26', '10:30'),
      at('2026-11-26', '13:00'),
    ])
    expect(out[2].volume).toBe(200)
  })

  it('5 分钟柱：用 1 分钟柱合正在走的那一根', async () => {
    const { out } = await bars(history, 'M5', at('2026-11-26', '09:38'), { limit: 10 })
    expect(out.map((item) => item.time)).toEqual([at('2026-11-26', '09:30'), at('2026-11-26', '09:35')])
    expect(out[0]).toEqual(history.M5[0])
    expect(out[1].volume).toBe(30) // 09:35、09:36、09:37 三根 1 分钟
  })

  it('1 分钟柱本身：没有更细的周期，正在走的那一根不给', async () => {
    const { out } = await bars(history, 'M1', at('2026-11-26', '09:32'))
    expect(out.map((item) => item.time)).toEqual([at('2026-11-26', '09:30'), at('2026-11-26', '09:31')])
  })
})

describe('ashareReplayBars：周线', () => {
  it('这一周正在走的那根由已收盘的日柱加当天的分钟柱合成，不含之后的日子', async () => {
    const history = {
      D: dailyBars([...DAYS, '2026-11-27']),
      W: [bar(day('2026-11-23'), 100, 9999)],
      M1: sessionBars('2026-11-26', 1),
    }
    const { out } = await bars(history, 'W', at('2026-11-26', '10:30'))
    expect(out).toHaveLength(1)
    expect(out[0].time).toBe(day('2026-11-23'))
    // 周一到周三 3 根日柱（每根 1000）加周四上午 60 根分钟（600），不含周四整天与周五
    expect(out[0].volume).toBe(3600)
  })
})

describe('ashareReplayBars：请求不重复', () => {
  it('同一天同一周期的分钟线只问一次上游（回放每 100 毫秒一跳，不能每跳都问）', async () => {
    const { feed, calls } = fakeFeed({ D: dailyBars(DAYS), M1: sessionBars('2026-11-26', 1) })
    const make = ashareReplayBars({ wall: () => at('2026-11-27', '12:00') })
    for (const minute of ['10:30', '10:31', '10:32']) {
      await make({
        feed,
        at: at('2026-11-26', minute),
        request: { symbol: SYMBOL, interval: 'D', end: at('2026-11-26', minute), limit: 10, signal: signal() },
      })
    }
    expect(calls.filter((request) => request.interval === 'M1')).toHaveLength(1)
  })

  it('取失败不留：下一次重新问', async () => {
    let fail = true
    const { feed } = fakeFeed({ D: dailyBars(DAYS), M1: sessionBars('2026-11-26', 1) })
    const flaky: ServedFeed = {
      ...feed,
      getBars: (request) => {
        if (request.interval === 'M1' && fail) return Promise.reject(new Error('上游挂了'))
        return feed.getBars(request)
      },
    }
    const make = ashareReplayBars({ wall: () => at('2026-11-27', '12:00') })
    const request = (): BarsRequest => ({
      symbol: SYMBOL,
      interval: 'D',
      end: at('2026-11-26', '10:30'),
      limit: 10,
      signal: signal(),
    })
    await expect(make({ feed: flaky, at: at('2026-11-26', '10:30'), request: request() })).rejects.toThrow('上游挂了')
    fail = false
    const out = await make({ feed: flaky, at: at('2026-11-26', '10:30'), request: request() })
    expect(out).toHaveLength(4)
  })
})

describe('接进 withHistoryReplay', () => {
  it('回放的 K 线与订阅都走这个截取：订阅推出的最后一根是回放时刻合出来的', async () => {
    const { feed } = fakeFeed({ D: dailyBars(DAYS), M1: sessionBars('2026-11-26', 1) })
    let time = at('2026-11-26', '10:30')
    const clock: ReplayClock = { now: () => time, every: () => () => {} }
    const replay = withHistoryReplay(feed, clock, {
      finest: () => 'M1',
      bars: ashareReplayBars({ wall: () => at('2026-11-27', '12:00') }),
    })
    const got = await replay.getBars({ symbol: SYMBOL, interval: 'D', limit: 10, signal: signal() })
    expect(got.at(-1)?.volume).toBe(600)
    const pushed: Bar[] = []
    const stop = replay.subscribeBars({ symbol: SYMBOL, interval: 'D' }, (item) => pushed.push(item))
    await new Promise((resolve) => setTimeout(resolve, 20))
    stop()
    expect(pushed.at(-1)?.volume).toBe(600)
    time += MIN
  })
})
