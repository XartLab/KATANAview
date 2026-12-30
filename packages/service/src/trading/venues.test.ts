// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { RawBar } from '@katanaview/execution/venues'
import { createReplayRegistry, type ServiceClock } from '@katanaview/market/wire/clock'
import { type Bar } from '@katanaview/market/wire/datafeed'
import { type ServedFeed } from '@katanaview/market/wire/source'
import { type SourceInfo } from '@katanaview/market/wire/protocol'
import { createTrading } from './ops.ts'
import { createReplayPort, loadSpecs } from './venues.ts'

// 服务里的回放来源（#394）：这一段回放到的时刻数据源取不到逐笔的品种按 K 线估算，给已收盘的最细 K 线。

const WALL = Date.UTC(2026, 9, 20, 12)
const HOUR = 3_600_000
const MIN = 60_000
const PERP = 'BTC-PERP.X'
const SPOT = 'BTC.X'

function setup() {
  const ticks = new Set<() => void>()
  const clock: ServiceClock = {
    now: () => WALL,
    every: (_ms, tick) => {
      ticks.add(tick)
      return () => void ticks.delete(tick)
    },
  }
  const replays = createReplayRegistry(clock)
  const feed: ServedFeed = { getBars: async () => [], subscribeBars: () => () => {} }
  const info = {
    id: 'x',
    venues: ['X'],
    replayHistory: [
      { product: 'perp', finest: 'M1', tradesWindowMs: 48 * HOUR, text: '永续逐笔只有最近 48 小时' },
      { product: 'spot', finest: 'S1', tradesWindowMs: null, text: '' },
    ],
  } as unknown as SourceInfo
  const port = createReplayPort(
    { clock, replays, resolve: () => ({ feed }), sources: { list: () => [info] } },
    ['x'],
    (instrument) => (instrument === PERP ? { kind: 'linear' } : instrument === SPOT ? { kind: 'spot' } : null),
  )
  let rev = 0
  const start = (session: number, time: number) =>
    replays.set({ session, rev: ++rev, step: 1000, speed: 1, playing: false, wall: WALL, time })
  const tick = async () => {
    for (const run of ticks) run()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { port, start, tick, info, feed, clock, replays }
}

const bar = (time: number, close: number): Bar => ({ time, open: 1, high: 3, low: 0.5, close, volume: 2 })

describe('服务的回放来源：按 K 线估算', () => {
  it('回放到 48 小时以前的永续是 bar；48 小时以内、现货、不认得的品种是 tick', () => {
    const { port, start } = setup()
    start(1, WALL - 50 * HOUR)
    expect(port.fidelity(1, PERP)).toBe('bar')
    expect(port.fidelity(1, SPOT)).toBe('tick')
    expect(port.fidelity(1, 'NOPE.X')).toBe('tick')
    start(2, WALL - HOUR)
    expect(port.fidelity(2, PERP)).toBe('tick')
  })

  it('现取赶不上回放的数据源：回放时刻在本机存着的那一段里才按逐笔，别的品种按 K 线估算', () => {
    const { port, start, info } = setup()
    info.replayHistory![0].stored = [{ instrument: PERP, from: WALL - 20 * HOUR, to: null }]
    start(1, WALL - 21 * HOUR)
    expect(port.fidelity(1, PERP)).toBe('bar')
    start(2, WALL - 19 * HOUR)
    expect(port.fidelity(2, PERP)).toBe('tick')
    info.replayHistory![0].stored = []
    expect(port.fidelity(2, PERP)).toBe('bar')
  })

  it('开始收的那一刻图上看到的价先当参考价；K 线按最细周期取，只交收盘不晚于回放时刻的，整根交、带交到哪一刻', async () => {
    const { port, start, feed, tick } = setup()
    const t0 = WALL - 50 * HOUR
    start(1, t0 + 15_000)
    const asked: string[] = []
    feed.getBars = async ({ interval, start: from = 0, end = WALL }) => {
      asked.push(interval)
      return [bar(t0, 7), bar(t0 + MIN, 8)].filter((item) => item.time >= from && item.time <= end)
    }
    const out: { bars: RawBar[]; through?: number }[] = []
    port.bars(
      1,
      PERP,
      (bars, through) => out.push({ bars, through }),
      () => {},
      t0 + 15_000,
    )
    await tick()
    expect(out).toMatchObject([{ bars: [{ close: 7, reference: true }] }])
    start(1, t0 + MIN + 30_000)
    await tick()
    await tick()
    expect(out.slice(1)).toEqual([
      {
        bars: [{ time: t0, end: t0 + MIN, open: 1, high: 3, low: 0.5, close: 7, volume: 2 }],
        through: t0 + MIN + 30_000,
      },
    ])
    expect(new Set(asked)).toEqual(new Set(['M1']))
  })
})

it('允许的 A 股目录沿用股票和 ETF 规格，不把整手限制套到零股卖出或把海外股票套成 A 股', async () => {
  const { clock, replays, feed, info } = setup()
  const equity = (code: string, venue: string, quote = 'CNY') => ({
    ref: code + '.' + venue,
    code,
    symbol: code,
    venue,
    category: 'stocks' as const,
    product: 'spot' as const,
    base: code,
    quote,
    precision: 2,
    tickSize: 0.01,
    qtyStep: 100,
    minQty: 100,
  })
  const instruments = [
    equity('605990', 'XSHG'),
    equity('510300', 'XSHG'),
    equity('000001', 'XSHE'),
    equity('000001', 'XSHG'),
    equity('AAPL', 'X', 'USD'),
  ]
  const specs = await loadSpecs(
    {
      clock,
      replays,
      sources: { list: () => [{ ...info, venues: ['XSHG', 'X'] }] },
      resolve: () => ({ feed, directory: async () => ({ instruments, quotes: new Map() }) }),
    },
    ['x'],
  )
  expect(specs.get('605990.XSHG')).toMatchObject({ kind: 'stock', quote: 'CNY', qtyStep: '0', allowShort: false })
  expect(specs.get('605990.XSHG')?.minQty).toBeUndefined()
  expect(specs.get('510300.XSHG')).toMatchObject({ kind: 'stock', tickSize: '0.001' })
  expect(specs.has('000001.XSHE')).toBe(false)
  expect(specs.has('000001.XSHG')).toBe(false)
  expect(specs.get('AAPL.X')).toMatchObject({ kind: 'spot', quote: 'USD', qtyStep: '100' })
})

it('启动时失败的源恢复后补读目录，已成功的源不重读，也不覆盖其它市场的规格', async () => {
  const { clock, replays, feed, info } = setup()
  const calls: string[] = []
  let available = false
  const sources = ['XSHG', 'XSHE'].map((venue) => ({ ...info, id: venue.toLowerCase(), venues: [venue] }))
  const trading = createTrading({
    path: ':memory:',
    replayVenues: sources.map((x) => x.id),
    scope: {
      clock,
      replays,
      sources: { list: () => sources },
      resolve: (id) => ({
        feed,
        directory: async () => {
          calls.push(id)
          if (id === 'xshe' && !available) throw new Error('offline')
          const code = id === 'xshe' ? '000001' : '605990'
          const venue = id.toUpperCase()
          return {
            instruments: [
              {
                ref: code + '.' + venue,
                code,
                symbol: code,
                venue,
                category: 'stocks' as const,
                product: 'spot' as const,
                base: code,
                quote: 'CNY',
                precision: 2,
                tickSize: 0.01,
              },
            ],
            quotes: new Map(),
          }
        },
      }),
    },
  })
  try {
    await trading.ready
    expect(trading.directorySpec('605990.XSHG')?.kind).toBe('stock')
    expect(trading.directorySpec('000001.XSHE')).toBeUndefined()
    available = true
    const retry = trading.retryDirectory()
    expect(trading.retryDirectory()).toBe(retry)
    expect(await retry).toBe(true)
    expect(trading.directorySpec('000001.XSHE')?.kind).toBe('stock')
    expect(trading.retryDirectory()).toBeUndefined()
    expect(calls).toEqual(['xshg', 'xshe', 'xshe'])
    expect(trading.retryDirectory(['000001.XSHE', '605990.XSHG', 'ES.CME'])).toBeUndefined()
    expect(await trading.retryDirectory(['002001.XSHE', '002001.XSHE'])).toBe(false)
    expect(calls).toEqual(['xshg', 'xshe', 'xshe', 'xshe'])
  } finally {
    trading.close()
  }
})
