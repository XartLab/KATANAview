// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟信号两张表的服务端（#3043）：腾讯分时 + 一分钟 K 拼成分钟柱、涨跌停按规则表算、限并发回放、取不到写原因；模拟源同一套。
import type { Bar } from '@katanaview/market/datafeed'
import { WireError } from '@katanaview/market/wire/protocol'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { describe, expect, it } from 'vite-plus/test'
import { simAdapter } from '../../dev/sim-source.ts'
import { UpstreamError } from '../http.ts'
import {
  ASHARE_MINUTE_ORIGIN,
  ashareMinuteLoader,
  barsFromPoints,
  createMinuteSignals,
  type MinuteLoader,
} from './minute-signals.ts'
import type { TencentDay, TencentDays } from './tencent.ts'

const BEIJING = 8 * 3_600_000
/** 2026-12-22（周二）收盘后：北京时间 16:00。 */
const AFTER_CLOSE = Date.parse('2026-12-22T16:00:00Z') - BEIJING

const point = (clock: string, price: number, cumVolume: number, cumAmount: number | null) => ({
  clock,
  price,
  cumVolume,
  cumAmount,
})

const day = (date: string, prevClose: number): TencentDay => ({
  date,
  prevClose,
  points: [
    point('09:30', 10.1, 100, 101_000),
    point('09:31', 10.2, 150, 152_000),
    point('09:32', 10.3, 160, 162_300),
    point('11:30', 10.3, 170, 172_600),
    point('13:00', 10.3, 170, 172_600),
    point('13:01', 10.25, 175, 177_725),
  ],
})

/** 柱的收盘钟点 → K 线的柱（开盘时刻）。 */
const bar = (date: string, clock: string, close: number, volume: number): Bar => ({
  time: Date.parse(`${date}T${clock}:00Z`) - BEIJING - 60_000,
  open: close - 0.05,
  high: close + 0.05,
  low: close - 0.1,
  close,
  volume,
})

describe('腾讯分时拼分钟柱', () => {
  it('量额是相邻累计值之差（手换成股）；13:00 那一点不单出一根，差算进 13:01', () => {
    const bars = barsFromPoints(day('2026-12-22', 10), 100)
    expect(bars.map((one) => one.clock)).toEqual(['09:30', '09:31', '09:32', '11:30', '13:01'])
    expect(bars.map((one) => one.volume)).toEqual([10_000, 5_000, 1_000, 1_000, 500])
    expect(bars.map((one) => one.amount)).toEqual([101_000, 51_000, 10_300, 10_300, 5_125])
    expect(bars[1]).toMatchObject({ open: 10.2, high: 10.2, low: 10.2, close: 10.2 })
  })

  it('一分钟 K 从开盘给起的那天用它的开高低，额仍按分时；只有后半段的那天只用分时价；涨跌停按规则表与昨收算', async () => {
    const fetched: TencentDays = { name: '浦发银行', days: [day('2026-12-22', 10), day('2026-12-21', 9.9)] }
    const load = ashareMinuteLoader({
      tencent: { days: async () => fetched },
      minuteBars: async () => [
        bar('2026-12-21', '13:01', 10.2, 1),
        bar('2026-12-22', '09:30', 10.1, 10_000),
        bar('2026-12-22', '09:31', 10.2, 5_000),
      ],
    })
    const { name, days } = await load('600000.XSHG')
    expect(name).toBe('浦发银行')
    const today = days.find((one) => one.date === '2026-12-22')!
    expect(today).toMatchObject({ ohlc: true, prevClose: 10, limitUp: 11, limitDown: 9 })
    // 开高低收与量是一分钟 K 的，额是分时的差。
    expect(today.bars.map((one) => [one.clock, one.close, one.high > one.close, one.volume, one.amount])).toEqual([
      ['09:30', 10.1, true, 10_000, 101_000],
      ['09:31', 10.2, true, 5_000, 51_000],
    ])
    const before = days.find((one) => one.date === '2026-12-21')!
    expect(before).toMatchObject({ ohlc: false, prevClose: 9.9, limitUp: 10.89, limitDown: 8.91 })
    expect(before.bars).toHaveLength(5)
  })

  it('一分钟 K 取不到不整个失败：都按分时价算', async () => {
    const load = ashareMinuteLoader({
      tencent: { days: async () => ({ name: null, days: [day('2026-12-22', 10)] }) },
      minuteBars: async () => {
        throw new UpstreamError('腾讯 K 线回了空响应')
      },
    })
    const { days } = await load('600000.XSHG')
    expect(days[0].ohlc).toBe(false)
  })
})

describe('两张表', () => {
  const ok: MinuteLoader = async (symbol) => ({
    name: '甲',
    days: [
      {
        symbol,
        date: '2026-12-22',
        prevClose: 10,
        limitUp: 11,
        limitDown: 9,
        bars: [
          { clock: '09:31', open: 10, high: 10, low: 10, close: 10, volume: 100, amount: 1000 },
          { clock: '09:32', open: 10, high: 10.3, low: 10, close: 10.3, volume: 100, amount: 1030 },
        ],
      },
    ],
  })
  const signals = (load: MinuteLoader) =>
    createMinuteSignals({ load, now: () => AFTER_CLOSE, provider: 'tencent', origin: ASHARE_MINUTE_ORIGIN })

  it('读数表：比例写百分数；没有这一天写原因', async () => {
    const table = await signals(ok).query('cn.minuteFeatures', { symbol: '600000.XSHG' })
    expect(table.rows.map((row) => [row.clock, row.pctVsPrevClose])).toEqual([
      ['09:31', 0],
      ['09:32', (10.3 * (1 / 10) - 1) * 100],
    ])
    await expect(signals(ok).query('cn.minuteFeatures', { symbol: '600000.XSHG', date: '2026-11-02' })).rejects.toThrow(
      '能回看到 2026-12-22',
    )
  })

  it('缓存里取数那一刻还没走完的那一分钟，过后也不当走完的用', async () => {
    // 09:31:50 取数：09:32 那根还在走。20 秒后（缓存内）再要，墙上时钟已过 09:32，但手里的 09:32 仍是半根。
    let at = Date.parse('2026-12-22T09:31:50Z') - BEIJING
    const source = createMinuteSignals({ load: ok, now: () => at, provider: 'tencent', origin: ASHARE_MINUTE_ORIGIN })
    const params = { feature: 'pctVsPrevClose', op: 'gt', threshold: 2, symbols: ['600000.XSHG'] }
    const replay = () => source.query('cn.minuteReplay', { ...params, start: '2026-12-22', end: '2026-12-22' })
    await replay()
    at += 20_000
    const table = await replay()
    expect(table.rows.filter((row) => row.kind === 'trigger')).toEqual([])
    const features = await source.query('cn.minuteFeatures', { symbol: '600000.XSHG' })
    expect(features.rows.map((row) => row.clock)).toEqual(['09:31'])
  })

  it('回放：一只取不到不整张失败，写进它的 error；超了上限（61 天、201 只）报参数不对', async () => {
    const load: MinuteLoader = async (symbol, signal) => {
      if (symbol === '600002.XSHG') throw new UpstreamError('腾讯分时回了空响应（可能被限流）')
      return ok(symbol, signal)
    }
    const table = await signals(load).query('cn.minuteReplay', {
      feature: 'pctVsPrevClose',
      op: 'crossUp',
      threshold: 2,
      symbols: ['600001.XSHG', '600002.XSHG'],
      start: '2026-12-21',
      end: '2026-12-22',
    })
    const of = (kind: string) => table.rows.filter((row) => row.kind === kind)
    expect(of('trigger').map((row) => [row.symbol, row.clock, row.value, row.prev])).toEqual([
      ['600001.XSHG', '09:32', (10.3 * (1 / 10) - 1) * 100, 0],
    ])
    expect(of('symbol').map((row) => [row.symbol, row.hits, row.reason, row.error])).toEqual([
      ['600001.XSHG', 1, null, null],
      ['600002.XSHG', 0, 'error', '腾讯分时回了空响应（可能被限流）'],
    ])
    expect(of('day').map((row) => [row.symbol, row.date, row.status])).toEqual([
      ['600001.XSHG', '2026-12-21', 'outOfRange'],
      ['600001.XSHG', '2026-12-22', 'ok'],
      ['600002.XSHG', '2026-12-21', 'error'],
      ['600002.XSHG', '2026-12-22', 'error'],
    ])
    const base = { feature: 'volRatio1', op: 'gte', threshold: 3, symbols: ['600001.XSHG'] }
    await expect(
      signals(ok).query('cn.minuteReplay', { ...base, start: '2026-10-01', end: '2026-12-01' }),
    ).rejects.toBeInstanceOf(WireError)
    await expect(
      signals(ok).query('cn.minuteReplay', {
        ...base,
        symbols: Array.from({ length: 201 }, (_, i) => `${String(600000 + i)}.XSHG`),
        start: '2026-12-21',
        end: '2026-12-22',
      }),
    ).rejects.toThrow('参数不对')
  })
})

describe('模拟源', () => {
  const clock: ServiceClock = { now: () => AFTER_CLOSE, every: () => () => {} }
  const sim = simAdapter().open(clock)

  it('读数表就是模拟 K 线算的：一天 240 根，分时均价有数，涨跌停按规则表', async () => {
    const table = await sim.query!('cn.minuteFeatures', { symbol: '605990.XSHG' }, new AbortController().signal)
    expect(table.rows).toHaveLength(240)
    expect(table.rows[0]).toMatchObject({ date: '2026-12-22', clock: '09:31' })
    expect(table.rows.every((row) => typeof row.vwap === 'number')).toBe(true)
    expect(typeof table.rows[0].limitUp).toBe('number')
  })

  it('回放回看最近 5 个交易日，更早的写 outOfRange', async () => {
    const table = await sim.query!(
      'cn.minuteReplay',
      {
        feature: 'volRatio1',
        op: 'gte',
        threshold: 3,
        symbols: ['605990.XSHG'],
        start: '2026-12-01',
        end: '2026-12-22',
      },
      new AbortController().signal,
    )
    const days = table.rows.filter((row) => row.kind === 'day')
    expect(days.filter((row) => row.status === 'ok')).toHaveLength(5)
    expect(days.filter((row) => row.status === 'outOfRange').length).toBeGreaterThan(0)
    expect(table.rows.find((row) => row.kind === 'symbol')).toMatchObject({ earliest: '2026-12-16' })
  })
})
