// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_INTRADAY } from '../wire/cn/intraday'
import { WireError } from '../wire/protocol'
import { querySimCnIntraday, simCnIntradaySpecs } from './cn-intraday'
import { querySimCnSnapshot } from './cn-snapshot'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00，交易日已收盘。 */
const clock = { now: () => utc('2026-10-22T12:00:00') }

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof WireError ? error.code : 'other'),
  )

describe('模拟分时（#2204）', () => {
  it('能力声明一项，编号与真实源一样', () => {
    expect(simCnIntradaySpecs().map((spec) => spec.id)).toEqual([CN_INTRADAY.id])
  })

  it('不写品种是五个指数，每个 242 个整分钟（09:30–11:30、13:00–15:00 含两头），列和标准定义一一对上，同一时刻取两次相等', async () => {
    const table = await querySimCnIntraday(clock, 'cn.intraday', {})
    expect(await querySimCnIntraday(clock, 'cn.intraday', {})).toEqual(table)
    expect(table.rows).toHaveLength(5 * 242)
    expect([...new Set(table.rows.map((row) => row.symbol))]).toEqual([
      '000001.XSHG',
      '399001.XSHE',
      '399006.XSHE',
      '000688.XSHG',
      '399106.XSHE',
    ])
    for (const row of table.rows)
      expect(Object.keys(row).sort()).toEqual(CN_INTRADAY.fields.map((field) => field.name).sort())
    const sh = table.rows.filter((row) => row.symbol === '000001.XSHG')
    expect(sh[0]).toMatchObject({ clock: '09:30', time: utc('2026-10-22T01:30:00') })
    expect(sh[120]!.clock).toBe('11:30')
    expect(sh[121]!.clock).toBe('13:00')
    expect(sh.at(-1)!.clock).toBe('15:00')
    expect(table.asOf).toBe(utc('2026-10-22T07:00:00'))
  })

  it('收盘那一点的涨跌幅就是指数表里的涨跌幅；上证加深证综指的累计成交额收盘时是两市成交额 1.1 万亿，昨天同一时刻按比例给', async () => {
    const table = await querySimCnIntraday(clock, 'cn.intraday', {})
    const indices = (await import('./cn-snapshot')).simCnIndexRows(clock.now())
    for (const symbol of ['000001.XSHG', '399001.XSHE', '399006.XSHE', '000688.XSHG']) {
      const last = table.rows.filter((row) => row.symbol === symbol).at(-1)!
      expect(last.changePercent, symbol).toBe(indices.find((row) => row.symbol === symbol)!.changePercent)
    }
    const closing = (symbol: string) => table.rows.filter((row) => row.symbol === symbol).at(-1)!
    expect((closing('000001.XSHG').cumAmount as number) + (closing('399106.XSHE').cumAmount as number)).toBe(1.1e12)
    const noon = table.rows.filter((row) => row.symbol === '000001.XSHG')[100]!
    expect(noon.prevCumAmount).not.toBe(noon.cumAmount)
    const amounts = table.rows.filter((row) => row.symbol === '000001.XSHG').map((row) => row.cumAmount as number)
    expect([...amounts].sort((a, b) => a - b)).toEqual(amounts)
  })

  it('每分钟的成交额是 U 形：开盘、尾盘的一分钟比午间重，首 30 分钟约占两成', async () => {
    const table = await querySimCnIntraday(clock, 'cn.intraday', { symbol: '000001.XSHG' })
    const cum = table.rows.map((row) => row.cumAmount as number)
    const perMinute = cum.slice(1).map((value, index) => value - cum[index]!)
    const middle = perMinute[120]!
    expect(perMinute[0]!).toBeGreaterThan(middle * 2)
    expect(perMinute.at(-1)!).toBeGreaterThan(middle * 2)
    const share = cum[30]! / cum.at(-1)!
    expect(share).toBeGreaterThan(0.15)
    expect(share).toBeLessThan(0.25)
  })

  it('盘中只给到现在那一分钟；开盘前是上一个交易日的全天；周末是上一个交易日', async () => {
    const mid = await querySimCnIntraday({ now: () => utc('2026-10-22T02:10:30') }, 'cn.intraday', {
      symbol: '000001.XSHG',
    })
    expect(mid.rows).toHaveLength(41)
    expect(mid.rows.at(-1)!.clock).toBe('10:10')
    const before = await querySimCnIntraday({ now: () => utc('2026-10-22T01:00:00') }, 'cn.intraday', {
      symbol: '000001.XSHG',
    })
    expect(before.rows).toHaveLength(242)
    expect(before.rows[0]!.time).toBe(utc('2026-10-21T01:30:00'))
    const saturday = await querySimCnIntraday({ now: () => utc('2026-10-24T04:00:00') }, 'cn.intraday', {
      symbol: '000001.XSHG',
    })
    expect(saturday.rows[0]!.time).toBe(utc('2026-10-23T01:30:00'))
  })

  it('写了模拟 A 股是它自己的分时（不给成交额）；不认识的品种是 not_found，参数不对是 invalid_request', async () => {
    const stock = await querySimCnIntraday(clock, 'cn.intraday', { symbol: '605990.XSHG' })
    expect(stock.rows).toHaveLength(242)
    expect(stock.rows.every((row) => row.cumAmount === null)).toBe(true)
    const snapshot = await querySimCnSnapshot(clock, {})
    expect(snapshot.rows.some((row) => row.symbol === '605990.XSHG')).toBe(true)
    expect(await reasonOf(querySimCnIntraday(clock, 'cn.intraday', { symbol: '600519.XSHG' }))).toBe('not_found')
    expect(await reasonOf(querySimCnIntraday(clock, 'cn.intraday', { symbol: 'x' }))).toBe('invalid_request')
  })
})
