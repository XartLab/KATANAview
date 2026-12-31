// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, it, vi } from 'vite-plus/test'
import type { Quote24h } from '@katanaview/market/instruments'
import type { DataSource } from '../../../connections/sources/source-types'
import { FEED_STALE_MS } from '../../../connections/sources/feed-health'
import {
  localObservations,
  mergeSpans,
  observationSegments,
  observedPeriods,
  observedTime,
  observeQuotes,
  readSpans,
  recordSpan,
  type Span,
} from './quote-history'

it('观测记录跨年按显示时区切段，按选区裁切，空白不算中断', () => {
  const midnight = Date.parse('2026-12-31T16:00Z')
  const rows = [
    { from: midnight - 2000, to: midnight + 3000, up: false },
    { from: midnight + 5000, to: midnight + 8000, up: true },
  ]
  for (const step of ['day', 'month'] as const) {
    expect(observedPeriods(rows, [midnight - 1000, midnight + 6000], 'Asia/Shanghai', step)).toEqual([
      { from: midnight, to: midnight + 6000, observed: 4000, offline: 3000 },
      { from: midnight - 1000, to: midnight, observed: 1000, offline: 1000 },
    ])
  }
})
it('本机观测只在主动保留时写入，保留跨窗口空档，已删除的档案不会自动重建', () => {
  const saved = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, v: string) => saved.set(key, v),
    removeItem: (key: string) => saved.delete(key),
  })
  const shared = localObservations('sim', 'A')
  const old = [
    { from: 1, to: 10, up: true },
    { from: 18, to: 20, up: false },
  ]
  expect(shared.save(old)).toBeNull()
  expect(shared.save(old, true)).toEqual(old)
  expect(localObservations('other', 'A').read()).toBeNull()
  expect(localObservations('sim', 'B').read()).toBeNull()
  const actual = [
    { from: 3, to: 5, up: false },
    { from: 8, to: 12, up: true },
  ]
  const result = [{ from: 1, to: 3, up: true }, actual[0], { from: 5, to: 12, up: true }, old[1]]
  expect(shared.save(actual)).toEqual(result)
  expect(mergeSpans(result, actual, 2)).toEqual(result.slice(-2))
  expect(shared.read()).toEqual(result)
  shared.clear()
  expect(shared.save(actual)).toBeNull()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('框选时间只与已观测区间求交，既不把空白当中断，也不把实时数填到历史', () => {
  const rows = [
    { from: 1, to: 10, up: true },
    { from: 10, to: 15, up: false },
    { from: 20, to: 23, up: true },
  ]
  expect(observedTime(rows, [5, 20])).toEqual({ observed: 10, offline: 5, share: 0.5, outages: [rows[1]] })
  expect(observedTime(rows, [11, 14])).toEqual({
    observed: 3,
    offline: 3,
    share: 0,
    outages: [{ from: 11, to: 14, up: false }],
  })
  expect(observedTime(rows, [15, 20]).share).toBeNull()
  expect(observedTime(rows, [0, 1]).share).toBeNull()
  expect(observedTime(rows, [20, 22]).share).toBe(1)
})

it('相邻同状态合并，休眠和时钟倒退不填补，载入时校验顺序、时间、状态和上限', () => {
  const rows = [{ from: 1, to: 2, up: true }]
  expect(recordSpan(rows, { from: 2, to: 3, up: true }, 3)).toEqual([{ from: 1, to: 3, up: true }])
  expect(recordSpan(rows, { from: 2, to: FEED_STALE_MS + 3, up: true }, 3)).toEqual(rows)
  expect(recordSpan(rows, { from: 2, to: 1, up: false }, 3)).toEqual(rows)
  expect(recordSpan(rows, { from: 1, to: 3, up: false }, 3)).toEqual(rows)
  const next = { from: 3, to: 4, up: false }
  expect(recordSpan(rows, next, 1)).toEqual([next])
  expect(readSpans(JSON.stringify([...rows, next]), 5, 1)).toEqual([next])
  for (const bad of [
    '{',
    '[null]',
    JSON.stringify([...rows, ...rows]),
    JSON.stringify([{ ...next, to: 6 }]),
    JSON.stringify([{ ...next, up: 1 }]),
  ])
    expect(readSpans(bad, 5, 10)).toEqual([])
})

it('同一行情只订一次，断线收到新报价即恢复。切回保留历史，未查看时间、同名异源不串入', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1_000)
  vi.stubGlobal('window', new EventTarget())
  const saved = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => saved.get(key),
    setItem: (k: string, v: string) => saved.set(k, v),
  })
  const symbol = 'SIM1USDT.P.SIM'
  let send: (ref: string) => void = () => {}
  let status: (live: boolean) => void = () => {}
  const release = vi.fn()
  const feed: DataSource['subscribeQuotes'] = (_refs, quotes, report) => {
    send = (ref) => quotes(new Map([[ref, { last: 1 } as Quote24h]]))
    status = (live) => report?.(live)
    return release
  }
  const subscribeQuotes = vi.fn(feed)
  const source = { id: 'one', subscribeQuotes } as unknown as DataSource
  let history: readonly Span[] = []
  const update = (spans: readonly Span[]) => {
    history = spans
  }
  let stopped: readonly Span[] = []
  const first = observeQuotes(source, symbol, (value) => {
    stopped = value
  })
  const second = observeQuotes(source, symbol, update)
  expect(subscribeQuotes).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1000)
  send(symbol)
  vi.advanceTimersByTime(2000)
  status(false)
  first()
  expect(release).not.toHaveBeenCalled()
  send('OTHER')
  vi.advanceTimersByTime(1000)
  send(symbol)
  vi.advanceTimersByTime(1000)
  expect(observedTime(history, null)).toMatchObject({ observed: 4000, offline: 1000, share: 0.75 })
  expect(observedTime(stopped, null)).toMatchObject({ observed: 2000, offline: 0, share: 1 })
  second()
  expect(release).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(3000)
  const other = observeQuotes({ ...source, id: 'two' }, symbol, update)
  expect(history).toHaveLength(0)
  other()
  const reload = observeQuotes(source, symbol, update)
  expect(observedTime(history, null)).toMatchObject({ observed: 4000, offline: 1000 })
  expect(observedTime(history, [6000, 9000]).share).toBeNull()
  reload()
  expect(vi.getTimerCount()).toBe(0)
})

it('非连续观测保留首尾及中间空档，缩放裁切不扩大中断', () => {
  const h = [
    { from: 10, to: 12, up: true },
    { from: 14, to: 16, up: false },
    { from: 16, to: 20, up: true },
  ]
  expect(observationSegments(h, [8, 22]).map((s) => [s.status, s.to - s.from])).toEqual([
    ['none', 2],
    ['up', 2],
    ['none', 2],
    ['down', 2],
    ['up', 4],
    ['none', 2],
  ])
  expect(observationSegments(h, [15, 16])).toEqual([{ from: 15, to: 16, status: 'down' }])
  expect(observationSegments([], null)).toEqual([])
})
