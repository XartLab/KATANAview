// SPDX-License-Identifier: AGPL-3.0-only
// A 股 K 线实际用了哪家（#2661 审查）：假的腾讯与东方财富，不连外网。
import { describe, expect, it } from 'vite-plus/test'
import type { Eastmoney } from './eastmoney.ts'
import { UpstreamError } from '../http.ts'
import { createBars } from './bars.ts'
import type { Tencent } from './tencent.ts'

const bar = { time: Date.parse('2026-11-13T00:00:00Z'), open: 1, high: 1, low: 1, close: 1, volume: 1 }
const request = (symbol: string) => ({ symbol, interval: 'D', limit: 5, signal: new AbortController().signal })

function setup(tencentFails: boolean) {
  const calls: string[] = []
  const tencent = {
    daily: async () => {
      calls.push('tencent')
      if (tencentFails) throw new UpstreamError('腾讯行情：限流')
      return [bar]
    },
  } as unknown as Tencent
  const eastmoney = {
    klines: async () => {
      calls.push('eastmoney')
      return [bar]
    },
  } as unknown as Eastmoney
  return { bars: createBars({ tencent, eastmoney, now: () => Date.parse('2026-11-13T08:00:00Z') }), calls }
}

describe('K 线带实际来源', () => {
  it('沪深取到腾讯：来源是腾讯，不是备源', async () => {
    const { bars } = setup(false)
    expect(await bars.getBarsSourced(request('000001.XSHG'))).toMatchObject({ provider: 'tencent', fallback: null })
  })

  it('腾讯失败、东方财富补上：来源是东方财富，写明是备源与为什么换', async () => {
    const { bars, calls } = setup(true)
    const got = await bars.getBarsSourced(request('000001.XSHG'))
    expect(calls).toEqual(['tencent', 'eastmoney'])
    expect(got.provider).toBe('eastmoney')
    expect(got.fallback).toContain('腾讯行情：限流')
    expect(got.bars).toHaveLength(1)
  })

  it('北交所只有东方财富：来源是东方财富，是主源', async () => {
    const { bars, calls } = setup(false)
    expect(await bars.getBarsSourced(request('899050.BJSE'))).toMatchObject({ provider: 'eastmoney', fallback: null })
    expect(calls).toEqual(['eastmoney'])
  })
})

describe('新浪作备用', () => {
  const MINUTE = 60_000
  const END = Date.parse('2026-11-13T03:00:00Z')
  const minutes = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ ...bar, time: END - (count - 1 - i) * MINUTE }))
  function three(sinaFails = false) {
    const calls: string[] = []
    const down = async () => {
      throw new UpstreamError('腾讯行情：限流')
    }
    const bars = createBars({
      tencent: { daily: down, minutes: down } as unknown as Tencent,
      sina: {
        recent: async (_symbol, _period, count) => {
          calls.push('sina')
          if (sinaFails) throw new UpstreamError('新浪 K 线：限流')
          return minutes(count)
        },
      },
      eastmoney: { klines: async () => (calls.push('eastmoney'), minutes(3000)) } as unknown as Eastmoney,
      now: () => Date.parse('2026-11-13T08:00:00Z'),
    })
    return { bars, calls }
  }
  const signal = new AbortController().signal

  it('腾讯断了先用新浪，不去碰限流最严的东方财富', async () => {
    const { bars, calls } = three()
    const got = await bars.getBarsSourced({ symbol: '600519.XSHG', interval: 'M1', limit: 300, signal })
    expect(got.provider).toBe('sina')
    expect(got.bars).toHaveLength(300)
    expect(calls).toEqual(['sina'])
  })

  it('要的比新浪最早一根还早：不当成没有更早的，换东方财富', async () => {
    const { bars, calls } = three()
    const end = END - 2500 * MINUTE
    const older = () => bars.getBarsSourced({ symbol: '600519.XSHG', interval: 'M1', limit: 300, end, signal })
    expect((await older()).provider).toBe('eastmoney')
    expect(calls).toEqual(['sina', 'eastmoney'])
    for (let i = 0; i < 3; i++) await older()
    // 够不着不算它坏了
    expect((await bars.getBarsFrom({ symbol: '000001.XSHE', interval: 'M1', limit: 5, signal })).provider).toBe('sina')
  })

  it('周线新浪没有：不问它', async () => {
    const { bars, calls } = three()
    await bars.getBarsSourced({ symbol: '600519.XSHG', interval: 'W', limit: 5, signal })
    expect(calls).toEqual(['eastmoney'])
  })

  it('新浪也断了：东方财富接上', async () => {
    const { bars, calls } = three(true)
    const got = await bars.getBarsSourced({ symbol: '600519.XSHG', interval: 'M1', limit: 5, signal })
    expect(got.provider).toBe('eastmoney')
    expect(calls).toEqual(['sina', 'eastmoney'])
  })
})

describe('腾讯断了换东方财富', () => {
  const DAY = 86_400_000
  const START = Date.parse('2026-11-02T00:00:00Z')
  const series = (scale: number) =>
    Array.from({ length: 8 }, (_, i) => ({ ...bar, time: START + i * DAY, close: (10 + i) * scale, volume: 1000 }))
  function chart(eastmoneyScale: number, missing = 0) {
    const state = { now: Date.parse('2026-11-13T08:00:00Z'), broken: false }
    const calls: string[] = []
    const tencent = {
      daily: async () => {
        calls.push('tencent')
        if (state.broken) throw new UpstreamError('腾讯行情：限流')
        return series(1)
      },
    } as unknown as Tencent
    const eastmoney = {
      klines: async () => {
        calls.push('eastmoney')
        return series(eastmoneyScale).slice(0, 8 - missing)
      },
    } as unknown as Eastmoney
    return { state, calls, bars: createBars({ tencent, eastmoney, now: () => state.now }) }
  }
  const ask = { symbol: '600519.XSHG', interval: 'D', limit: 8, signal: new AbortController().signal }

  it('口径一样才接：连着断三次后不再问腾讯，到点恢复了换回', async () => {
    const { state, calls, bars } = chart(1)
    await bars.getBars(ask)
    state.broken = true
    for (let i = 0; i < 4; i++) expect((await bars.getBarsFrom(ask)).provider).toBe('eastmoney')
    expect(calls.filter((name) => name === 'tencent')).toHaveLength(4)
    expect(bars.using()).toMatchObject({ source: 'eastmoney', why: 'switched' })
    state.broken = false
    state.now += 60_000
    expect((await bars.getBarsFrom(ask)).provider).toBe('tencent')
  })

  it('备用的日线比图上旧一天：不换，图不倒退', async () => {
    const { state, bars } = chart(1, 1)
    await bars.getBars(ask)
    state.broken = true
    await expect(bars.getBars(ask)).rejects.toThrow('东方财富的日线比图上的旧，不换')
    expect(bars.using().source).toBe('tencent')
  })

  it('东方财富给的是复权过的价（口径不同）：不接，写明原因', async () => {
    const { state, bars } = chart(0.97)
    await bars.getBars(ask)
    state.broken = true
    await expect(bars.getBars(ask)).rejects.toThrow(
      '腾讯行情：限流；备源也没取到：东方财富的价格口径跟图上已有的对不上',
    )
    // 口径对不上不算它坏了
    expect(bars.using().source).toBe('tencent')
  })
})
