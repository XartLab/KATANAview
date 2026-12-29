// SPDX-License-Identifier: AGPL-3.0-only
import { auctionRows } from '@katanaview/market/cn-auction'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { buildMatrix, type Matrix } from './day-bars-calc.ts'
import type { DayFile } from './day-bars.ts'
import { createDatasets } from './datasets.ts'
import type { PackageDay } from './directory.ts'
import { createIntradaySignals, priorCloses } from './signals.ts'
import type { Tencent, TencentQuote } from './tencent.ts'

// 2026-12-04（周五）北京时间 11:00 的快照；前一个交易日 12-03。
const NOW = Date.parse('2026-12-04T03:00:00Z')

/** 截至 12-03 的 60 个工作日（周一到周五；这段没有休市日）。 */
function weekdays(end: string, count: number): string[] {
  const days: string[] = []
  for (let at = Date.parse(`${end}T00:00:00Z`); days.length < count; at -= 86_400_000) {
    const day = new Date(at)
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) days.unshift(day.toISOString().slice(0, 10))
  }
  return days
}

function matrixOf(calendar: string[], closes: (index: number) => number, skip?: string): Matrix {
  const files: DayFile[] = calendar
    .filter((date) => date !== skip)
    .map((date) => {
      const index = calendar.indexOf(date)
      const close = closes(index)
      const prev = index === 0 ? close : closes(index - 1)
      return { date, rows: [['600001.XSHG', '沪甲', close, close, close, close, prev, 1, 1]] }
    })
  return buildMatrix(calendar, files)
}

const snapshot = (last: number, prevClose: number): DatasetTable => ({
  dataset: 'cn.snapshot',
  asOf: NOW,
  availableAt: NOW,
  source: { provider: 'tencent', fallback: false },
  rows: [
    {
      symbol: '600001.XSHG',
      name: '沪甲',
      board: 'main',
      last,
      prevClose,
      open: prevClose,
      high: last,
      low: prevClose,
      changePercent: (last / prevClose - 1) * 100,
      volume: 10,
      volumeRatio: 1,
      amount: 1,
    },
  ],
})

describe('盘中异动聚合（服务端的输入）', () => {
  const calendar = weekdays('2026-12-03', 60)

  it('前 59 天收盘按昨收调到终点口径；不满 59 天是 null', () => {
    const matrix = matrixOf(calendar, (index) => 10 + index * 0.01)
    const closes = priorCloses(matrix.series[0]!, calendar.length - 1)!
    expect(closes).toHaveLength(59)
    expect(closes.at(-1)).toBeCloseTo(10.59, 9)
    expect(priorCloses(matrix.series[0]!, 50)).toBeNull()
  })

  it('今天收在 60 日最高上：判新高；只用今天以前的存档', async () => {
    const matrix = matrixOf(calendar, (index) => 10 + index * 0.01)
    const table = await createIntradaySignals({
      snapshot: async () => snapshot(10.7, 10.59),
      matrix: async () => matrix,
    }).query()
    expect(table.dataset).toBe('cn.intradaySignals')
    expect(table.rows).toEqual([expect.objectContaining({ symbol: '600001.XSHG', signals: 'newHigh', top: 'newHigh' })])
    expect(table.source.incomplete).toBeUndefined()
  })

  it('今天除权（昨收比存档的收盘低一截）：前 59 天跟着调，不误判新低', async () => {
    const matrix = matrixOf(calendar, (index) => 10 + index * 0.01)
    // 10 送 10：昨收 5.295，今天 5.30 仍是新高（不调的话 5.30 远低于前面的收盘，会判成新低）。
    const table = await createIntradaySignals({
      snapshot: async () => snapshot(5.3, 5.295),
      matrix: async () => matrix,
    }).query()
    expect(table.rows.map((row) => row.signals)).toEqual(['newHigh'])
  })

  it('存档缺了上一个交易日、或存档还不能用：新高新低不判，写为什么', async () => {
    const gap = matrixOf(calendar, (index) => 10 + index * 0.01, '2026-12-03')
    const one = await createIntradaySignals({
      snapshot: async () => snapshot(10.7, 10.59),
      matrix: async () => gap,
    }).query()
    expect(one.rows).toEqual([])
    expect(one.source.incomplete).toContain('2026-12-04')
    // 首次回补从最新的一天往前下：上一个交易日有了，窗口中间还空着。
    const middle = await createIntradaySignals({
      snapshot: async () => snapshot(10.7, 10.59),
      matrix: async () => matrixOf(calendar, (index) => 10 + index * 0.01, calendar[20]),
    }).query()
    expect(middle.rows).toEqual([])
    expect(middle.source.incomplete).toContain('前 59 个交易日')
    const short = weekdays('2026-12-03', 30)
    const few = await createIntradaySignals({
      snapshot: async () => snapshot(10.7, 10.59),
      matrix: async () => matrixOf(short, () => 10),
    }).query()
    expect(few.source.incomplete).toContain('前 59 个交易日')
    const none = await createIntradaySignals({
      snapshot: async () => snapshot(11.65, 10.59),
      matrix: async () => {
        throw new Error('还是空的')
      },
    }).query()
    expect(none.rows.map((row) => row.signals)).toEqual(['limitUp'])
    expect(none.source.incomplete).toContain('还是空的')
  })
})

const stamp = (clock: string) => `20261204${clock}00`
const tencentQuote = (last: number, clock: string): TencentQuote => ({
  last,
  prevClose: 24,
  changePercent: (last / 24 - 1) * 100,
  quoteVolume: 1e8,
  limitUp: 26.4,
  limitDown: 21.6,
  stamp: stamp(clock),
  auction: { volume: 0, bid1: 0, bid1Price: 0, bid2: 0, ask1: 0, ask1Price: 0, ask2: 0 },
  name: '沪新股',
  open: 24,
  high: Math.max(24, last),
  low: 24,
  volume: 1e6,
  turnoverRate: 5,
  volumeRatio: 1,
  marketCap: null,
  floatMarketCap: null,
})
const packageRow = { venue: 'XSHG', code: '603999', name: 'C沪新股', prevClose: 22, open: 22, high: 24, low: 22 }
/** 只用到 quotes 的腾讯：别的方法这几条测试不碰。 */
const datasetsAt = (now: () => number, quote: () => TencentQuote) =>
  createDatasets({
    tencent: { quotes: async () => new Map([['sh603999', quote()]]) } as unknown as Tencent,
    latestPackage: async () => ({
      date: '2026-12-03',
      rows: [{ ...packageRow, close: 24, volume: 1, amount: 1 }] as PackageDay['rows'],
    }),
    now,
  })

it('竞价存档包含普通股票的匹配股数，撮合后买一剩单不算成交', async () => {
  const quote = tencentQuote(25, '0920')
  quote.auction.bid1 = 1000
  const datasets = datasetsAt(
    () => NOW,
    () => quote,
  )
  expect((await datasets.fresh()).table.rows[0]).toMatchObject({ matched: 1000 })
  quote.stamp = stamp('0925')
  quote.auction.volume = 1500
  quote.auction.bid1 = 300
  expect((await datasets.fresh()).table.rows[0]).toMatchObject({ matched: 1500 })
  expect((await datasets.snapshot()).rows[0]).not.toHaveProperty('matched')
})

it('竞价终稿里零成交股的买一余单不计入 09:20 后新增金额', async () => {
  const idle = { ...tencentQuote(10, '0920'), volume: 0, quoteVolume: 0 }
  const traded = { ...tencentQuote(10, '0920'), volume: 0, quoteVolume: 0 }
  traded.auction.bid1 = 1000
  const quotes = new Map([
    ['sh600101', idle],
    ['sh603999', traded],
  ])
  const datasets = createDatasets({
    tencent: { quotes: async () => quotes } as unknown as Tencent,
    latestPackage: async () => ({
      date: '2026-12-03',
      rows: ['600101', '603999'].map((code) => ({
        ...packageRow,
        code,
        close: 24,
        volume: 1,
        amount: 1,
      })) as PackageDay['rows'],
    }),
    now: () => NOW,
  })
  const base = (await datasets.fresh()).table.rows
  traded.stamp = stamp('0924')
  traded.auction.bid1 = 1200
  expect((await datasets.fresh()).table.rows[1].matched).toBe(1200)

  idle.stamp = stamp('0925')
  traded.stamp = stamp('0925')
  expect((await datasets.fresh()).table.rows[1].matched).toBe(1200)
  idle.auction.bid1 = 10_000
  idle.auction.bid1Price = 9.99
  idle.auction.ask1Price = 10.01
  traded.auction.volume = 1300
  traded.volume = 1300
  traded.quoteVolume = 13_000
  const final = (await datasets.fresh()).table.rows
  const rows = auctionRows({
    snapshots: [
      { minute: 9 * 60 + 20, rows: base },
      { minute: 9 * 60 + 25, rows: final },
    ],
    prevStreaks: null,
    themes: null,
    limitOf: () => null,
    returnsOf: () => ({ fromOpen: null, dayChange: null, nextChange: null, dayNote: null, nextNote: null }),
  })
  expect(rows).toMatchObject([
    { symbol: '600101.XSHG', amount: 0, lateAmount: 0 },
    { symbol: '603999.XSHG', amount: 13_000, lateAmount: 3000 },
  ])
})

describe('全市场快照喂给盘中异动与涨速', () => {
  it('盘后包还是昨天的「C」新股名、快照已是去掉前缀的当日简称：按当日简称判，涨停照判', async () => {
    const datasets = datasetsAt(
      () => NOW,
      () => tencentQuote(26.4, '1100'),
    )
    const table = await createIntradaySignals({
      snapshot: datasets.snapshot,
      matrix: async () => {
        throw new Error('不用日线')
      },
    }).query()
    expect(table.rows).toEqual([expect.objectContaining({ symbol: '603999.XSHG', name: '沪新股', signals: 'limitUp' })])
  })

  it('5 分钟涨速：缓冲随快照攒，满 5 分钟才有数；过了午休从头攒', async () => {
    let clock = '1000'
    let last = 24
    const at = () => Date.parse(`2026-12-04T${clock.slice(0, 2)}:${clock.slice(2)}:00+08:00`)
    const datasets = datasetsAt(at, () => tencentQuote(last, clock))
    const speedAt = async (next: string, price: number) => {
      clock = next
      last = price
      return (await datasets.speed()).rows[0]
    }
    expect(await speedAt('1000', 24)).toMatchObject({ speed: null, sampleMinutes: 0 })
    expect(await speedAt('1003', 24.6)).toMatchObject({ speed: null, sampleMinutes: 3 })
    expect(await speedAt('1006', 25.2)).toMatchObject({ speed: 5, sampleMinutes: 6 })
    await speedAt('1128', 25.2)
    expect(await speedAt('1301', 26)).toMatchObject({ speed: null, sampleMinutes: 0 })
    expect(await speedAt('1306', 26.26)).toMatchObject({ speed: 1, sampleMinutes: 5 })
  })

  it('服务过了夜：开盘前说还没开盘，不把昨天下午的涨速摆出来；开盘后从头攒', async () => {
    let now = 0
    let quote = tencentQuote(24, '1454')
    const datasets = datasetsAt(
      () => now,
      () => quote,
    )
    const speedAt = async (at: string, stamped: string, price: number) => {
      now = Date.parse(at)
      quote = { ...tencentQuote(price, '0000'), stamp: stamped }
      return (await datasets.speed()).rows[0]
    }
    await speedAt('2026-12-04T14:54:00+08:00', '20261204145400', 24)
    expect(await speedAt('2026-12-04T15:00:00+08:00', '20261204150000', 26.4)).toMatchObject({ speed: 10 })
    // 行情时间还是昨天的，或已经是今天竞价的，都一样。
    await expect(speedAt('2026-12-07T08:00:00+08:00', '20261204150000', 26.4)).rejects.toThrow('还没开盘')
    await expect(speedAt('2026-12-07T09:10:00+08:00', '20261207091000', 26.4)).rejects.toThrow('还没开盘')
    expect(await speedAt('2026-12-07T09:31:00+08:00', '20261207093100', 26.4)).toMatchObject({
      speed: null,
      sampleMinutes: 0,
    })
  })

  it('刚开盘不拿开盘前缓存的那份快照顶 60 秒', async () => {
    let now = Date.parse('2026-12-07T09:29:50+08:00')
    let stamped = '20261207092950'
    const datasets = datasetsAt(
      () => now,
      () => ({ ...tencentQuote(24, '0000'), stamp: stamped }),
    )
    await expect(datasets.speed()).rejects.toThrow('还没开盘')
    now = Date.parse('2026-12-07T09:30:05+08:00')
    stamped = '20261207093003'
    expect((await datasets.speed()).asOf).toBe(Date.parse('2026-12-07T09:30:03+08:00'))
  })
})
