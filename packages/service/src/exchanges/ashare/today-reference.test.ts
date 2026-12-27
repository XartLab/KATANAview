// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import type { Bar } from '@katanaview/market/datafeed'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { withTodayReference } from './today-reference.ts'

const DAY = 86_400_000
const day = (date: string) => Date.parse(`${date}T00:00:00Z`)
const bar = (time: number, close: number, flat = false): Bar => ({
  time,
  open: flat ? close : close - 0.2,
  high: flat ? close : close + 0.3,
  low: flat ? close : close - 0.4,
  close,
  volume: 1,
})

const feedOf = (bars: Bar[]) => {
  let push: ((bar: Bar) => void) | undefined
  const feed = {
    getBars: async () => bars,
    subscribeBars: (_request, onBar) => {
      push = onBar
      return () => {}
    },
  } as ServedFeed
  return { feed, push: (item: Bar) => push?.(item) }
}
const now = () => Date.parse('2026-12-25T08:00:00Z')
const signal = () => new AbortController().signal

it('最后一根离现在超过十天：当往日，不问报价', async () => {
  const quoteOf = vi.fn(async () => ({ prevClose: 10, date: '2026-12-25' }))
  const old = withTodayReference(feedOf([bar(day('2026-12-25'), 11, true)]).feed, quoteOf, () =>
    Date.parse('2027-01-20T00:00:00Z'),
  )
  await old.getBars({ symbol: 'X', interval: 'D', limit: 1, signal: signal() })
  expect(quoteOf).not.toHaveBeenCalled()
})

describe('今天这根一字板：参考昨收用行情报价自带的昨收', () => {
  // 前收 20 每股送 1 股，交易所给今天的昨收（除权参考价）10，一字涨停 11。
  const history = [bar(day('2026-12-24'), 20), bar(day('2026-12-25'), 11, true)]
  const quote = { prevClose: 10, date: '2026-12-25' }

  it('历史：今天的一字写上报价的昨收（10，不是上一根的 20）；往日的、不是一字的不动', async () => {
    const quoteOf = vi.fn(async () => quote)
    const { feed } = feedOf([bar(day('2026-12-23'), 19, true), ...history])
    const out = await withTodayReference(feed, quoteOf, now).getBars({
      symbol: 'X',
      interval: 'D',
      limit: 10,
      signal: signal(),
    })
    expect(out.map((item) => item.referenceClose)).toEqual([undefined, undefined, 10])
    expect(quoteOf).toHaveBeenCalledTimes(1)
  })

  it('首次轮询就带：实时更新的这一根（20 → 10 → 11）一出来就带着 10', async () => {
    const { feed, push } = feedOf(history)
    const got: Bar[] = []
    withTodayReference(feed, async () => quote, now).subscribeBars({ symbol: 'X', interval: 'D' }, (item) =>
      got.push(item),
    )
    push(bar(day('2026-12-25'), 11, true))
    await vi.waitFor(() => expect(got).toHaveLength(1))
    expect(got[0].referenceClose).toBe(10)
  })

  it('分钟线：今天的每一根一字都带；实时的也带，顺序不乱', async () => {
    const start = Date.parse('2026-12-25T01:30:00Z')
    const { feed, push } = feedOf([bar(start - DAY, 20), bar(start, 11, true)])
    const wrapped = withTodayReference(feed, async () => quote, now)
    const out = await wrapped.getBars({ symbol: 'X', interval: 'M1', limit: 10, signal: signal() })
    expect(out[1].referenceClose).toBe(10)
    const got: number[] = []
    wrapped.subscribeBars({ symbol: 'X', interval: 'M1' }, (item) => got.push(item.time))
    push(bar(start + 60_000, 11, true))
    push(bar(start + 120_000, 11, true))
    await vi.waitFor(() => expect(got).toEqual([start + 60_000, start + 120_000]))
  })

  it('没有一字板：不问报价；报价取不到（断网、429）：行情照常给、不带参考价', async () => {
    const quoteOf = vi.fn(async () => quote)
    const plain = feedOf([bar(day('2026-12-25'), 11)])
    await withTodayReference(plain.feed, quoteOf, now).getBars({
      symbol: 'X',
      interval: 'D',
      limit: 1,
      signal: signal(),
    })
    expect(quoteOf).not.toHaveBeenCalled()
    const broken = withTodayReference(
      feedOf(history).feed,
      async () => {
        throw new Error('HTTP 429')
      },
      now,
    )
    const out = await broken.getBars({ symbol: 'X', interval: 'D', limit: 10, signal: signal() })
    expect(out[1].referenceClose).toBeUndefined()
  })

  it('报价不是这一天的（休市、报价停在上一个交易日）：不写', async () => {
    const stale = withTodayReference(feedOf(history).feed, async () => ({ prevClose: 10, date: '2026-12-24' }), now)
    expect(
      (await stale.getBars({ symbol: 'X', interval: 'D', limit: 10, signal: signal() }))[1].referenceClose,
    ).toBeUndefined()
  })

  it('周线、月线不写（跟上一根比）', async () => {
    const quoteOf = vi.fn(async () => quote)
    const weekly = withTodayReference(feedOf(history).feed, quoteOf, now)
    await weekly.getBars({ symbol: 'X', interval: 'W', limit: 10, signal: signal() })
    expect(quoteOf).not.toHaveBeenCalled()
  })
})
