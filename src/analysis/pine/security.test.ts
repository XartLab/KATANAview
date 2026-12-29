// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { describe, expect, it, vi } from 'vite-plus/test'
import { pineInterval, pineMarket, pineSymbolRef, type PineSource } from './security'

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
