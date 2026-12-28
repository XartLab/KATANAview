// SPDX-License-Identifier: AGPL-3.0-only
import type { BarsRequest } from '@katanaview/chart'
import { describe, expect, it, vi } from 'vite-plus/test'
import { loadSpanBars } from './backtest-bars'
import { MAX_SPAN_BARS } from './backtest-setup'

const bar = (time: number) => ({ time, open: time, high: time, low: time, close: time, volume: 1 })
/** 有 count 根、时刻是 0 起每 10 一根的行情源；跟真的一样，只交区间里最近的 limit 根。 */
const feedOf = (count: number) => ({
  getBars: vi.fn(async ({ start = 0, end = Infinity, limit }: BarsRequest) =>
    Array.from({ length: count }, (_, index) => bar(index * 10))
      .filter(({ time }) => time >= start && time <= end)
      .slice(-limit),
  ),
})
let source = 0
const request = (feed: ReturnType<typeof feedOf>, from: number, to: number) => ({
  feed,
  source: `s${source++}`,
  symbol: 'A',
  interval: 'M1',
  adjust: 'none' as const,
  span: { from, to },
})
const signal = () => new AbortController().signal

describe('按区间取 K 线', () => {
  it('一页取不完就往前翻，头尾正好是区间，中间不重不漏', async () => {
    const feed = feedOf(5000)
    const loaded: number[] = []
    const { bars, capped } = await loadSpanBars(request(feed, 1005, 34_999), signal(), (count) => loaded.push(count))
    expect(bars.map(({ time }) => time)).toEqual(Array.from({ length: 3399 }, (_, index) => 1010 + index * 10))
    expect(capped).toBe(false)
    expect(loaded.at(-1)).toBe(3399)
  })

  it('同一段取过就不再问数据源，中间来了新 K 线也一样', async () => {
    const feed = feedOf(100)
    const same = request(feed, 0, 500)
    const first = await loadSpanBars(same, signal())
    const asked = feed.getBars.mock.calls.length
    expect(await loadSpanBars(same, signal())).toBe(first)
    expect(feed.getBars).toHaveBeenCalledTimes(asked)
  })

  it('太长只留后面的，并且说出来；中途断了不交半段', async () => {
    const { bars, capped } = await loadSpanBars(request(feedOf(MAX_SPAN_BARS + 500), 0, 1e9), signal())
    expect(bars).toHaveLength(MAX_SPAN_BARS)
    expect(capped).toBe(true)
    const broken = feedOf(5000)
    broken.getBars.mockImplementationOnce(async () => [bar(40_000)]).mockRejectedValueOnce(new Error('断了'))
    await expect(loadSpanBars(request(broken, 0, 40_000), signal())).rejects.toThrow('断了')
  })
})
