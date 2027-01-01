// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import type { RawBar } from '@katanaview/execution/venues'
import { createReplayRegistry, type ServiceClock } from '@katanaview/market/wire/clock'
import { type Bar } from '@katanaview/market/wire/datafeed'
import { type ServedFeed } from '@katanaview/market/wire/source'
import { type SourceInfo } from '@katanaview/market/wire/protocol'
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
  return { port, start, tick, info, feed }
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

describe('启动读取品种规格分段让出（#3474）', () => {
  it('目录品种多时 loadSpecs 在事件循环轮次间让出，规格不漏', async () => {
    let turns = 0
    let running = true
    const pump = () => {
      turns++
      if (running) setImmediate(pump)
    }
    setImmediate(pump)
    const spin = (ms: number) => {
      const until = performance.now() + ms
      while (performance.now() < until);
    }
    const seenTurns: number[] = []
    const instruments = Array.from({ length: 650 }, (_, i) => {
      const item = {
        ref: `SYM${i}.X`,
        code: `SYM${i}`,
        symbol: `SYM${i}`,
        venue: 'X',
        category: 'crypto' as const,
        product: 'spot' as const,
        base: `S${i}`,
        quote: 'USDT',
        precision: 2,
        qtyStep: 0.01,
        minQty: 0.01,
      }
      Object.defineProperty(item, 'tickSize', {
        enumerable: true,
        get() {
          spin(0.4)
          seenTurns.push(turns)
          return 0.01
        },
      })
      return item
    })
    const clock: ServiceClock = { now: () => WALL, every: () => () => {} }
    const replays = createReplayRegistry(clock)
    const info = { id: 'x', venues: ['X'] } as unknown as SourceInfo
    try {
      const specs = await loadSpecs(
        {
          clock,
          replays,
          resolve: () => ({ directory: async () => ({ instruments: instruments as never, quotes: new Map() }) }),
          sources: { list: () => [info] },
        },
        ['x'],
      )
      expect(specs.size).toBe(650)
      expect(new Set(seenTurns).size).toBeGreaterThanOrEqual(3)
    } finally {
      running = false
    }
  })

  it('允许清单为空时在假时钟下不额外等待 setImmediate', async () => {
    vi.useFakeTimers({ now: WALL })
    try {
      const clock: ServiceClock = { now: () => WALL, every: () => () => {} }
      const replays = createReplayRegistry(clock)
      const specs = await loadSpecs({ clock, replays, resolve: () => undefined, sources: { list: () => [] } }, [])
      expect(specs.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
