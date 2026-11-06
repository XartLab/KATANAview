// SPDX-License-Identifier: AGPL-3.0-only
// 模拟行情作为 A 股的能力提供方（#1614）：ref 进出都换成 A 股数据源的写法（代码@交易所），目录里只留 A 股交易所的品种，没有的 A 股报 not_found。
import { simBars, SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { WireError, type ServiceClock } from '@katanaview/market/wire'
import { describe, expect, it } from 'vite-plus/test'
import { simAshareProvider } from './sim-source.ts'

const NOW = Date.parse('2026-10-23T07:30:00Z')
const clock: ServiceClock = { now: () => NOW, every: () => () => {} }
const signal = new AbortController().signal
const source = simAshareProvider().open(clock)

describe('模拟行情的 A 股提供方', () => {
  it('声明六项能力；目录只留 A 股交易所的品种，ref 是代码@交易所', async () => {
    expect(simAshareProvider().provides).toEqual([
      'directory',
      'bars.daily',
      'bars.minute',
      'quotes',
      'adjustFactors',
      'depth5',
    ])
    const { instruments, quotes } = await source.directory!()
    expect(instruments.length).toBeGreaterThan(0)
    expect(instruments.every((item) => ['sse', 'szse', 'bse'].includes(item.venue))).toBe(true)
    expect(instruments.every((item) => item.ref === `${item.code}@${item.venue}`)).toBe(true)
    expect(instruments.map((item) => item.ref)).toContain('605990@sse')
    expect([...quotes.keys()].every((ref) => instruments.some((item) => item.ref === ref))).toBe(true)
  })

  it('K 线、因子按 A 股的 ref 取，价格就是模拟市场里同一只的；没有的 A 股报 not_found', async () => {
    const instrument = SIM_INSTRUMENTS.find((item) => item.code === '605990')!
    const shown = await source.feed!.getBars({ symbol: '605990@sse', interval: 'D', limit: 5, signal })
    expect(shown).toEqual(simBars(instrument, 'D', { limit: 5, now: NOW }))
    expect(await source.factors!('605990@sse', signal)).toEqual([])
    await expect(
      source.feed!.getBars({ symbol: '600519@sse', interval: 'D', limit: 5, signal }),
    ).rejects.toBeInstanceOf(WireError)
  })

  it('实时行情：按 A 股的 ref 订，回来的键也是它', () => {
    const seen: string[] = []
    const stop = source.subscribeQuotes!(['605990@sse'], (quotes) => seen.push(...quotes.keys()))
    stop()
    expect(seen).toEqual(['605990@sse'])
  })
})
