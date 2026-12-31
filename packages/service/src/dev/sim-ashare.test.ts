// SPDX-License-Identifier: AGPL-3.0-only
// 模拟行情作为 A 股的能力提供方（#1614）：模拟的 A 股用真实场所（品种 id「代码.场所」），不用换 ref；目录里只留 A 股场所的品种，没有的 A 股报 not_found。
import { querySimCnAttention, simBars, SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { WireError } from '@katanaview/market/wire/protocol'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { describe, expect, it } from 'vite-plus/test'
import { simAdapter, simAshareProvider, simSourceInfo } from './sim-source.ts'

const NOW = Date.parse('2026-10-23T07:30:00Z')
const clock: ServiceClock = { now: () => NOW, every: () => () => {} }
const signal = new AbortController().signal
const source = simAshareProvider().open(clock)

describe('模拟行情的 A 股提供方', () => {
  it('声明七项能力（含财务报表，#3021）；目录只留 A 股场所的品种，ref 是代码.场所', async () => {
    expect(simAshareProvider().provides).toEqual([
      'directory',
      'bars.daily',
      'bars.minute',
      'quotes',
      'adjustFactors',
      'depth5',
      'financials',
    ])
    const { instruments, quotes } = await source.directory!()
    expect(instruments.length).toBeGreaterThan(0)
    expect(instruments.every((item) => ['XSHG', 'XSHE', 'BJSE'].includes(item.venue))).toBe(true)
    expect(instruments.every((item) => item.ref === `${item.code}.${item.venue}`)).toBe(true)
    expect(instruments.map((item) => item.ref)).toContain('605990.XSHG')
    expect([...quotes.keys()].every((ref) => instruments.some((item) => item.ref === ref))).toBe(true)
  })

  it('财务报表经模拟源的 cn.financials 取（只给到服务时钟那天已公告的）', async () => {
    const table = await source.financials!({ symbol: '605990.XSHG' }, signal)
    expect(table.rows.length).toBeGreaterThan(0)
    expect(table.rows.every((row) => row.symbol === '605990.XSHG')).toBe(true)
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

describe('模拟行情的数据集', () => {
  it('指数列表与目录、行情订阅用同一批品种，指数不进入模拟撮合清单', async () => {
    const sim = simAdapter().open(clock)
    const { rows } = await sim.query!('cn.indices', {}, signal)
    const { instruments, quotes } = await sim.directory!()
    const indices = instruments.filter((item) => item.category === 'indices')
    expect(indices.map((item) => item.ref)).toEqual(rows.map((row) => row.symbol))
    expect(indices).toHaveLength(9)
    for (const { ref } of indices) expect(SIM_INSTRUMENTS.some((item) => item.ref === ref)).toBe(false)
    const selected = '399001.XSHE'
    const match = rows.find((row) => row.symbol === selected)!
    const quote = { last: match.last, changePercent: match.changePercent, quoteVolume: match.amount }
    expect(quotes.get(selected)).toEqual(quote)
    const seen = new Map<string, unknown>()
    const stop = sim.subscribeQuotes!([selected, '605990.XSHG'], (batch) => {
      for (const [ref, value] of batch) seen.set(ref, value)
    })
    stop()
    expect(seen.size).toBe(2)
    expect(seen.get(selected)).toMatchObject({ ...quote, quoteTime: NOW })
    expect(seen.has('605990.XSHG')).toBe(true)
  })

  it('能力声明里一个数据集只登记一次；板块资金流向走 #2205 的夹具（cn-attention），不被别的模拟文件顶掉', async () => {
    const ids = simSourceInfo().datasets!.map((spec) => spec.id)
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([])
    const sim = simAdapter().open(clock)
    for (const type of ['industry', 'concept'] as const)
      expect(await sim.query!('cn.fundFlow', { type }, signal)).toEqual(
        await querySimCnAttention(clock, 'cn.fundFlow', { type }),
      )
  })
})
