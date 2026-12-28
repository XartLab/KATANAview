// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createRefreshStore, pollingOf } from '../../refresh/settings.ts'
import { createBars } from './bars.ts'
import { createQuotes } from './quotes.ts'
import type { Tencent } from './tencent.ts'

// 轮询的间隔与开关每轮现读（#2926）：用假时钟看「下一轮什么时候」，不碰网络。
// 2026-12-21（周一）10:00 北京时间，盘中；假时钟不动，只推 setTimeout。

const MONDAY_MORNING = Date.parse('2026-12-21T10:00:00+08:00')
const now = () => MONDAY_MORNING
const REF = '600000.XSHG'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function quoteRig() {
  const calls = vi.fn()
  const tencent = {
    quotes: async () => {
      calls()
      return new Map([
        [
          'sh600000',
          {
            last: 10 + calls.mock.calls.length,
            changePercent: 1,
            quoteVolume: 1,
            prevClose: 10,
            stamp: '20261225100000',
          },
        ],
      ])
    },
  } as unknown as Tencent
  const store = createRefreshStore()
  const quotes = createQuotes({ tencent, now, polling: pollingOf(store) })
  return { calls, store, quotes }
}

describe('A 股实时行情的轮询', () => {
  it('改了间隔，下一轮就按新的来：已经排好的那一轮也重排', async () => {
    const { calls, store, quotes } = quoteRig()
    quotes.subscribe([REF], () => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(4900)
    expect(calls).toHaveBeenCalledTimes(1)
    store.update({ quoteSeconds: 30 })
    await vi.advanceTimersByTimeAsync(29_000)
    expect(calls).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1100)
    expect(calls).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(29_000)
    expect(calls).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1100)
    expect(calls).toHaveBeenCalledTimes(3)
  })

  it('关了实时行情不再排下一轮，面板留着最后一次的值；新订阅照取一次；再打开马上取', async () => {
    const { calls, store, quotes } = quoteRig()
    const seen: number[] = []
    quotes.subscribe([REF], (map) => seen.push(map.get(REF)!.last))
    await vi.advanceTimersByTimeAsync(0)
    store.update({ realtime: false })
    await vi.advanceTimersByTimeAsync(600_000)
    expect(calls).toHaveBeenCalledTimes(1)
    expect(seen).toEqual([11])
    const late: number[] = []
    quotes.subscribe([REF], (map) => late.push(map.get(REF)!.last))
    await vi.advanceTimersByTimeAsync(600_000)
    expect(calls).toHaveBeenCalledTimes(2)
    expect(late).toEqual([12])
    store.update({ realtime: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(5100)
    expect(calls).toHaveBeenCalledTimes(4)
  })
})

function barRig() {
  const calls = vi.fn()
  const tencent = {
    minutes: async () => {
      calls()
      return []
    },
  } as unknown as Tencent
  const store = createRefreshStore()
  const bars = createBars({ tencent, eastmoney: {} as never, now, polling: pollingOf(store) })
  return { calls, store, bars }
}

describe('A 股分钟线的轮询', () => {
  it('改了间隔，下一轮就按新的来', async () => {
    const { calls, store, bars } = barRig()
    const stop = bars.subscribeBars({ symbol: REF, interval: 'M1' }, () => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toHaveBeenCalledTimes(1)
    store.update({ barSeconds: 40 })
    await vi.advanceTimersByTimeAsync(39_000)
    expect(calls).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1100)
    expect(calls).toHaveBeenCalledTimes(2)
    stop()
  })

  it('关了实时行情不再轮询，打开接着取；取消订阅以后设置变了也不再取', async () => {
    const { calls, store, bars } = barRig()
    const stop = bars.subscribeBars({ symbol: REF, interval: 'M1' }, () => {})
    await vi.advanceTimersByTimeAsync(0)
    store.update({ realtime: false })
    await vi.advanceTimersByTimeAsync(600_000)
    expect(calls).toHaveBeenCalledTimes(1)
    store.update({ realtime: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toHaveBeenCalledTimes(2)
    stop()
    store.update({ barSeconds: 3 })
    await vi.advanceTimersByTimeAsync(600_000)
    expect(calls).toHaveBeenCalledTimes(2)
  })
})

it('盘中部分缺报只保留本轮取到的品种，断流清空，恢复时原价也要重发', async () => {
  const other = '000001.XSHE'
  const quote = { last: 10, changePercent: 0, quoteVolume: 1, prevClose: 10, stamp: '20261225100000' }
  const both = new Map([
    ['sh600000', quote],
    ['sz000001', quote],
  ])
  const fetchQuotes = vi
    .fn()
    .mockResolvedValueOnce(both)
    .mockResolvedValueOnce(new Map([['sh600000', quote]]))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(both)
  const feed = createQuotes({ tencent: { quotes: fetchQuotes } as unknown as Tencent, now })
  const prices = new Map<string, number>()
  const status: boolean[] = []
  const stop = feed.subscribe(
    [REF, other],
    (data) => {
      for (const [ref, item] of data) prices.set(ref, item.last)
    },
    (up) => {
      status.push(up)
      if (!up) prices.clear()
    },
  )
  await vi.advanceTimersByTimeAsync(0)
  expect(prices.size).toBe(2)
  await vi.advanceTimersByTimeAsync(5000)
  expect([...prices.keys()]).toEqual([REF])
  await vi.advanceTimersByTimeAsync(5000)
  expect(prices.size).toBe(0)
  await vi.advanceTimersByTimeAsync(5000)
  expect(prices.size).toBe(2)
  expect(status.at(-1)).toBe(true)
  stop()
})

it('价没变、只有时刻走了：别的品种变了要重推全部时，给的也是新的时刻', async () => {
  const other = '000001.XSHE'
  const base = { last: 10, changePercent: 0, quoteVolume: 1, prevClose: 10 }
  const round = (time: string, both = true) =>
    new Map([
      ['sh600000', { ...base, stamp: `20261225${time}` }],
      ...(both ? [['sz000001', { ...base, stamp: `20261225${time}` }] as const] : []),
    ])
  const fetchQuotes = vi
    .fn()
    .mockResolvedValueOnce(round('100000'))
    .mockResolvedValueOnce(round('100005'))
    .mockResolvedValue(round('100010', false))
  const feed = createQuotes({ tencent: { quotes: fetchQuotes } as unknown as Tencent, now })
  const seen: (number | undefined)[] = []
  const stop = feed.subscribe([REF, other], (data) => seen.push(data.get(REF)?.quoteTime))
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(5000)
  await vi.advanceTimersByTimeAsync(5000)
  // 第二轮只有时刻变，不推；第三轮另一只缺报，留下的重推，带的是第三轮的时刻而不是第一轮的
  expect(seen).toEqual([Date.parse('2026-12-25T10:00:00+08:00'), Date.parse('2026-12-25T10:00:10+08:00')])
  stop()
})

it('行情带腾讯的时刻与停牌；价没变、只有时刻走了时不重推，新来的订阅拿到新的时刻', async () => {
  const quote = { last: 10, changePercent: 0, quoteVolume: 1, prevClose: 10, stamp: '20261225100000', halted: false }
  const fetchQuotes = vi
    .fn()
    .mockResolvedValueOnce(new Map([['sh600000', quote]]))
    .mockResolvedValueOnce(new Map([['sh600000', { ...quote, stamp: '20261225100005' }]]))
    .mockResolvedValue(new Map([['sh600000', { ...quote, stamp: '20261225100010', halted: true }]]))
  const feed = createQuotes({ tencent: { quotes: fetchQuotes } as unknown as Tencent, now })
  const first = vi.fn()
  const stop = feed.subscribe([REF], (data) => first(data.get(REF)))
  await vi.advanceTimersByTimeAsync(0)
  expect(first).toHaveBeenCalledWith(expect.objectContaining({ quoteTime: Date.parse('2026-12-25T10:00:00+08:00') }))
  expect(first.mock.calls[0]![0]).not.toHaveProperty('halted')
  await vi.advanceTimersByTimeAsync(5000)
  expect(first).toHaveBeenCalledTimes(1)
  const late = vi.fn()
  const off = feed.subscribe([REF], (data) => late(data.get(REF)))
  await vi.advanceTimersByTimeAsync(0)
  expect(late).toHaveBeenCalledWith(
    expect.objectContaining({ quoteTime: Date.parse('2026-12-25T10:00:10+08:00'), halted: true }),
  )
  off()
  stop()
})
