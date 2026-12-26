// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { RawBar } from '@katanaview/execution/venues'
import { createReplayRegistry, type ServiceClock } from '@katanaview/market/wire/clock'
import { type Bar } from '@katanaview/market/wire/datafeed'
import { type ServedFeed, type ServedStatusListener } from '@katanaview/market/wire/source'
import { type SourceInfo } from '@katanaview/market/wire/protocol'
import { createReplayPort } from './venues.ts'

// 服务里的回放来源（#394）：这一段回放到的时刻数据源取不到逐笔的品种按 K 线估算，给已收盘的最细 K 线。

const WALL = Date.UTC(2026, 9, 20, 12)
const HOUR = 3_600_000
const MIN = 60_000
const PERP = 'BTC-PERP.X'
const SPOT = 'BTC.X'

function setup() {
  const clock: ServiceClock = { now: () => WALL, every: () => () => {} }
  const replays = createReplayRegistry(clock)
  const pushes: ((bar: Bar) => void)[] = []
  const intervals: string[] = []
  const statuses: ServedStatusListener[] = []
  const feed: ServedFeed = {
    getBars: async () => [],
    subscribeBars: ({ interval }, onBar, onStatus) => {
      intervals.push(interval)
      pushes.push(onBar)
      if (onStatus) statuses.push(onStatus)
      return () => {}
    },
  }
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
  const start = (session: number, time: number) =>
    replays.set({ session, rev: 1, step: 1000, speed: 1, playing: false, wall: WALL, time })
  return { port, start, pushes, intervals, statuses, info, feed }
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

  it('K 线按最细周期订，只交已经收盘的：后一根出现了才交前一根的最后样子', () => {
    const { port, start, pushes, intervals } = setup()
    const t0 = WALL - 50 * HOUR
    start(1, t0)
    const out: RawBar[] = []
    port.bars(1, PERP, (bars) => out.push(...bars))
    expect(intervals).toEqual(['M1'])
    pushes[0](bar(t0, 1))
    pushes[0](bar(t0, 2))
    expect(out).toEqual([])
    pushes[0](bar(t0 + MIN, 1))
    expect(out).toEqual([{ time: t0, end: t0 + MIN, open: 1, high: 3, low: 0.5, close: 2, volume: 2 }])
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

  it('订阅那一刻图上看到的价先当参考价，已经有收盘的 K 线了就不给', async () => {
    const { port, start, feed } = setup()
    const t0 = WALL - 50 * HOUR
    start(1, t0)
    feed.getBars = async () => [bar(t0, 7)]
    const out: RawBar[] = []
    port.bars(1, PERP, (bars) => out.push(...bars))
    await Promise.resolve()
    await Promise.resolve()
    expect(out).toMatchObject([{ close: 7, reference: true }])
  })

  it('撮合用的行情状态：这里没有 K 线是 none，取不到是 failed 带原因，恢复了是 null', () => {
    const { port, start, statuses } = setup()
    start(1, WALL - 50 * HOUR)
    const states: unknown[] = []
    port.bars(
      1,
      PERP,
      () => {},
      (state) => states.push(state),
    )
    statuses[0](true, '回放时刻这里没有 K 线')
    statuses[0](false, '断网')
    statuses[0](true)
    expect(states).toEqual([{ state: 'none' }, { state: 'failed', detail: '断网' }, null])
  })
})
