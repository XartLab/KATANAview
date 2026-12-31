import { expect, it } from 'vite-plus/test'
import type { Datafeed } from '@katanaview/chart'
import { queryInterval } from './interval-query'

const boundary = 7 * 86400000
const order = {
  instrument: 'A.XSHG',
  start: 0,
  end: boundary + 100,
  limit: '100',
  side: 'buy' as const,
  changes: [{ time: boundary + 1, limit: '104' }],
}
const requests = (incomplete: boolean) => {
  const windows: number[][] = []
  const feed: Datafeed = {
    getBars: async () => [],
    subscribeBars: () => () => {},
    getTradeCoverage: async ({ start }) => ({
      from: start + (incomplete && start ? 10 : 0),
      rest: 'complete',
      gaps: [],
    }),
    getTrades: async ({ start, end }) => {
      if (start === undefined || end === undefined) throw Error('missing window')
      windows.push([start, end])
      return [{ id: String(start), price: start ? 103 : 99, amount: 10, time: start ? start + 1 : end, side: 'buy' }]
    },
  }
  return { source: { feed: () => feed }, windows }
}

it('同一委托跨七天分页，接缝两侧仅计一次，限价按改价时刻生效', async () => {
  const { source, windows } = requests(false)
  const result = await queryInterval(source, order, new AbortController().signal, 'feed')
  expect(windows).toEqual([
    [0, boundary],
    [boundary + 1, order.end],
  ])
  expect(result.snapshot).toMatchObject({
    verified: true,
    bench: { vwap: '101' },
    volume: { total: '20', eligible: '20' },
  })
})
it('中间窗口连续性未经证明时仍显示逐笔，不给出部分区间基准', async () => {
  const { source } = requests(true)
  const result = await queryInterval(source, { ...order, end: boundary * 2 + 25 }, new AbortController().signal, 'feed')
  expect(result.snapshot?.coverage?.gaps).toHaveLength(2)
  expect(result.snapshot?.tape).toHaveLength(3)
  expect(result.snapshot).toMatchObject({ verified: false, bench: null })
})
it('取消后不再读下一页，不返回部分订单', async () => {
  const controller = new AbortController()
  const { source, windows } = requests(false)
  const feed = source.feed()
  const read = feed.getTrades!
  feed.getTrades = async (req) => {
    const trades = await read(req)
    controller.abort()
    return trades
  }
  await expect(queryInterval(source, order, controller.signal, 'feed')).rejects.toMatchObject({ name: 'AbortError' })
  expect(windows).toHaveLength(1)
})
