// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { PineSeries } from '@katanaview/pine-wasm'
import {
  barCloseTime,
  MAX_SERIES,
  MAX_SERIES_BARS,
  runWithSeries,
  pineInterval,
  pineMarket,
  pineSymbolRef,
  type PineSource,
} from './security'

const HOUR = 3_600_000
const T0 = Date.UTC(2026, 0, 5)
const hourly = (count: number): Bar[] =>
  Array.from({ length: count }, (_, i) => ({ time: T0 + i * HOUR, open: i, high: i, low: i, close: i, volume: 1 }))

describe('request.security 的取数', () => {
  it('品种写法换成品种 id', () => {
    const chart = 'BTCUSDT.BINANCE'
    expect(pineSymbolRef('ETHUSDT', chart)).toBe('ETHUSDT.BINANCE')
    expect(pineSymbolRef('ETHUSDT.P', chart)).toBe('ETHUSDT-PERP.BINANCE')
    expect(pineSymbolRef('okx:ETHUSDT', chart)).toBe('ETHUSDT.OKX')
    expect(pineSymbolRef('ETHUSDT.OKX', chart)).toBe('ETHUSDT.OKX')
    expect(pineSymbolRef('ETHUSDT', 'nothing')).toBeNull()
  })

  it('引擎的秒数换成周期 id', () => {
    expect([60, 3600, 14_400, 86_400, 604_800, 2_592_000].map(pineInterval)).toEqual(['M1', 'H1', 'H4', 'D', 'W', 'MN'])
  })

  it('月线按月历收盘，开在当地零点的也不提前', () => {
    expect(barCloseTime(Date.UTC(2026, 2, 1), 2_592_000)).toBe(Date.UTC(2026, 3, 1))
    expect(barCloseTime(Date.UTC(2026, 1, 1), 2_592_000)).toBe(Date.UTC(2026, 2, 1))
    // 上海时间 3 月 1 日零点。
    expect(barCloseTime(Date.UTC(2026, 1, 28, 16), 2_592_000)).toBe(Date.UTC(2026, 3, 1))
    expect(barCloseTime(Date.UTC(2026, 0, 1), 3 * 2_592_000)).toBe(Date.UTC(2026, 3, 1))
    expect(barCloseTime(T0, 3600)).toBe(T0 + HOUR)
  })

  const source = (getBars: PineSource['getBars'], clock: number): PineSource => ({
    id: 'sim',
    now: () => clock,
    getBars,
  })

  it('只交收了盘的：数据源带回来的没走完那根去掉', async () => {
    // 现在是第 5 根走到一半。
    const now = T0 + 4.5 * HOUR
    const getBars = vi.fn(async () => hourly(5))
    const market = pineMarket('k', 'BTCUSDT.BINANCE', () => source(getBars, now))
    const got = await market.load('ETHUSDT', 3600, { from: T0, until: T0 + 5 * HOUR, bars: 5 })
    expect(got?.map((bar) => bar[0])).toEqual([0, 1, 2, 3].map((i) => T0 + i * HOUR))
    expect(getBars).toHaveBeenCalledWith({ symbol: 'ETHUSDT.BINANCE', interval: 'H1', end: now, limit: 10 })
    // 图上没有新柱不再取。
    await market.load('ETHUSDT', 3600, { from: T0, until: T0 + 5 * HOUR, bars: 5 })
    expect(getBars).toHaveBeenCalledTimes(1)
  })

  it('请求的周期收了新的一根就再取，图上没有新柱也一样', async () => {
    let now = T0 + 2.5 * 60_000
    const minutes = (count: number): Bar[] => hourly(count).map((bar, i) => ({ ...bar, time: T0 + i * 60_000 }))
    const getBars = vi.fn(async () => minutes(Math.floor((now - T0) / 60_000) + 1))
    const market = pineMarket('k', 'BTCUSDT.BINANCE', () => ({ id: 'sim', now: () => now, getBars }))
    const range = { from: T0, until: T0 + HOUR, bars: 1 }
    expect((await market.load('ETHUSDT', 60, range))?.length).toBe(2)
    now = T0 + 4.5 * 60_000
    expect((await market.load('ETHUSDT', 60, range))?.length).toBe(4)
    expect(getBars).toHaveBeenCalledTimes(2)
  })

  it('比一分钟细的周期，同一分钟里收了新的一根也再取', async () => {
    let now = T0 + 12_000
    const getBars = vi.fn(async () =>
      hourly(Math.floor((now - T0) / 5000) + 1).map((bar, i) => ({ ...bar, time: T0 + i * 5000 })),
    )
    const market = pineMarket('k', 'BTCUSDT.BINANCE', () => ({ id: 'sim', now: () => now, getBars }))
    const range = { from: T0, until: T0 + HOUR, bars: 1 }
    expect((await market.load('ETHUSDT', 5, range))?.length).toBe(2)
    now = T0 + 27_000
    expect((await market.load('ETHUSDT', 5, range))?.length).toBe(5)
  })

  it('取满上限还缺前段：要齐全的（回测）明说没算，画指标的照给', async () => {
    const full = hourly(MAX_SERIES_BARS).map((bar) => ({ ...bar, time: bar.time + 100 * HOUR }))
    const market = pineMarket('k', 'BTCUSDT.BINANCE', () => source(async () => full, T0 + 30_000 * HOUR))
    const range = { from: T0, until: T0 + 30_000 * HOUR, bars: 30_000 }
    expect((await market.load('ETHUSDT', 3600, range))?.length).toBe(MAX_SERIES_BARS)
    await expect(market.load('ETHUSDT', 3600, { ...range, complete: true })).rejects.toThrow('truncated')
    // 脚本写没写 ignore_invalid_symbol，整次都明说没算。
    const run = vi.fn(async (series: PineSeries[]) => ({
      ok: true as const,
      result: { requests: series.length > 0 ? [] : [{ symbol: 'ETHUSDT', interval: 3600 }] } as never,
    }))
    const got = await runWithSeries(run, market, { ...range, complete: true })
    expect(got.outcome.ok).toBe(false)
  })

  it('图上最后一根之后收盘的不给（回测、回放用历史段时不看后面的）', async () => {
    const market = pineMarket('k', 'BTCUSDT.BINANCE', () => source(async () => hourly(10), T0 + 100 * HOUR))
    const got = await market.load('ETHUSDT', 3600, { from: T0, until: T0 + 3 * HOUR, bars: 3 })
    expect(got?.map((bar) => bar[0])).toEqual([0, 1, 2].map((i) => T0 + i * HOUR))
  })

  it('没连数据源、取数失败是 null', async () => {
    const range = { from: T0, until: T0 + HOUR, bars: 1 }
    expect(await pineMarket('k', 'BTCUSDT.BINANCE', () => null).load('ETHUSDT', 3600, range)).toBeNull()
    const failing = source(async () => Promise.reject(new Error('offline')), T0 + HOUR)
    expect(await pineMarket('k', 'BTCUSDT.BINANCE', () => failing).load('ETHUSDT', 3600, range)).toBeNull()
  })
})

describe('读的序列超过上限', () => {
  it('不拿缺了几串的结果当成功', async () => {
    const wanted = Array.from({ length: MAX_SERIES + 1 }, (_, i) => ({ symbol: `S${i}`, interval: 60 }))
    const run = vi.fn(async (series: PineSeries[]) => ({
      ok: true as const,
      result: { requests: wanted.slice(series.length) } as never,
    }))
    const market = { key: 'k', load: async () => [] }
    const got = await runWithSeries(run, market, { from: T0, until: T0 + HOUR, bars: 1 })
    expect(got.outcome.ok).toBe(false)
  })
})
