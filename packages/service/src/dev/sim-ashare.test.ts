// SPDX-License-Identifier: AGPL-3.0-only
// 模拟行情作为 A 股的能力提供方（#1614）：模拟的 A 股用真实场所（品种 id「代码.场所」），不用换 ref；目录里只留 A 股场所的品种，没有的 A 股报 not_found。
import { simBars, SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { WireError } from '@katanaview/market/wire/protocol'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { describe, expect, it } from 'vite-plus/test'
import { simAshareProvider } from './sim-source.ts'

const NOW = Date.parse('2026-10-23T07:30:00Z')
const clock: ServiceClock = { now: () => NOW, every: () => () => {} }
const signal = new AbortController().signal
const source = simAshareProvider().open(clock)

describe('模拟行情的 A 股提供方', () => {
  it('声明六项能力；目录只留 A 股场所的品种，ref 是代码.场所', async () => {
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
    expect(instruments.every((item) => ['XSHG', 'XSHE', 'BJSE'].includes(item.venue))).toBe(true)
    expect(instruments.every((item) => item.ref === `${item.code}.${item.venue}`)).toBe(true)
    expect(instruments.map((item) => item.ref)).toContain('605990.XSHG')
    expect([...quotes.keys()].every((ref) => instruments.some((item) => item.ref === ref))).toBe(true)
  })

  it('K 线、因子按 A 股的 ref（代码.场所）取，价格就是模拟市场里同一只的；没有的 A 股报 not_found', async () => {
    const instrument = SIM_INSTRUMENTS.find((item) => item.code === '605990')!
    const shown = await source.feed!.getBars({ symbol: '605990.XSHG', interval: 'D', limit: 5, signal })
    expect(shown).toEqual(simBars(instrument, 'D', { limit: 5, now: NOW }))
    expect(await source.factors!('605990.XSHG', signal)).toEqual([])
    await expect(
      source.feed!.getBars({ symbol: '600519.XSHG', interval: 'D', limit: 5, signal }),
    ).rejects.toBeInstanceOf(WireError)
  })

  it('实时行情：按 A 股的 ref 订，回来的键也是它', () => {
    const seen: string[] = []
    const stop = source.subscribeQuotes!(['605990.XSHG'], (quotes) => seen.push(...quotes.keys()))
    stop()
    expect(seen).toEqual(['605990.XSHG'])
  })
})
