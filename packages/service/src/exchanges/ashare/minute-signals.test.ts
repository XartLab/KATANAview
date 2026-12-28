// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟信号两张表的服务端（#3043）：腾讯分时 + 一分钟 K 拼成分钟柱、涨跌停按规则表算、限并发回放、取不到写原因；模拟源同一套。
import { minuteFeatures, type MinuteDay } from '@katanaview/market/cn-minute-features'
import { mergeOpeningAuction } from '@katanaview/market/cn-minute-day'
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
import type { TencentDay } from './tencent.ts'

const BEIJING = 8 * 3_600_000
const at = (date: string, clock: string) => Date.parse(`${date}T${clock}:00Z`) - BEIJING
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

  /** 一分钟 K 的原样：09:30 是集合竞价那一根（量 = 竞价成交）；主线的分钟取数把它并进 09:31 再给（mergeOpeningAuction）。 */
  const served = (date: string) =>
    mergeOpeningAuction([
      { time: at(date, '09:30') - 60_000, open: 10.1, high: 10.1, low: 10.1, close: 10.1, volume: 10_000 },
      bar(date, '09:31', 10.15, 5_000),
      bar(date, '09:32', 10.3, 1_000),
    ])
  const listedLongAgo = async () => Array.from({ length: 30 }, (_, i) => bar('2026-11-02', '15:00', 10, i))
  const loader = (
    minuteBars: (request: { end?: number }) => Promise<Bar[]>,
    extra: {
      days?: TencentDay[]
      daily?: () => Promise<Bar[]>
      local?: (request: { start?: number; end?: number }) => Promise<Bar[]>
      now?: () => number
    } = {},
  ) =>
    ashareMinuteLoader({
      tencent: {
        days: async () => ({ name: '浦发银行', days: extra.days ?? [day('2026-12-22', 10), day('2026-12-21', 9.9)] }),
      },
      minuteBars: async (_, request) => minuteBars(request),
      dailyBars: extra.daily ?? listedLongAgo,
      localBars: () => (extra.local ? async (_, request) => extra.local!(request) : null),
      now: extra.now ?? (() => AFTER_CLOSE),
    })

  it('用一分钟 K 的那天，量与额算的是同一批成交（竞价的额并进 09:31），分时均价一直在当天最低与最高之间', async () => {
    const load = loader(async () => served('2026-12-22'))
    const { days } = await load('600000.XSHG')
    const today = days.find((one) => one.date === '2026-12-22')!
    expect(today).toMatchObject({ ohlc: true, prevClose: 10, limitUp: 11, limitDown: 9 })
    expect(today.bars.map((one) => [one.clock, one.volume, one.amount])).toEqual([
      ['09:31', 15_000, 152_000],
      ['09:32', 1_000, 10_300],
    ])
    let low = Infinity
    let high = -Infinity
    for (const [index, row] of minuteFeatures(today).entries()) {
      low = Math.min(low, today.bars[index].low)
      high = Math.max(high, today.bars[index].high)
      expect(row.vwap).toBeGreaterThanOrEqual(low)
      expect(row.vwap).toBeLessThanOrEqual(high)
    }
  })

  it('320 根盖不到的那天：没接本地通达信就只有每分钟收盘价，只问一次一分钟 K', async () => {
    let asked = 0
    const load = loader(async () => {
      asked++
      return served('2026-12-22')
    })
    const { days } = await load('600000.XSHG')
    expect(days.map((one) => one.ohlc)).toEqual([true, false])
    expect(asked).toBe(1)
  })

  it('接了本地通达信：320 根盖不到的那天用它的开高低；它读失败写原因', async () => {
    // 盖到分时里有的每一分钟才算数。
    const complete = (date: string) => [
      ...served(date),
      bar(date, '11:30', 10.3, 1_000),
      bar(date, '13:01', 10.25, 500),
    ]
    const load = loader(async () => served('2026-12-22'), { local: async () => complete('2026-12-21') })
    expect((await load('600000.XSHG')).days.map((one) => one.ohlc)).toEqual([true, true])
    const broken = loader(async () => served('2026-12-22'), {
      local: async () => {
        throw new Error('vipdoc 读不了')
      },
    })
    const { days } = await broken('600000.XSHG')
    expect(days.map((one) => [one.ohlc, one.barsError])).toEqual([
      [true, undefined],
      [false, 'vipdoc 读不了'],
    ])
  })

  it('本地通达信那天的文件停在半路：不用它顶掉整天的分时，按只有每分钟收盘价算', async () => {
    const load = loader(async () => served('2026-12-22'), { local: async () => served('2026-12-21') })
    const before = (await load('600000.XSHG')).days.find((one) => one.date === '2026-12-21')!
    expect(before.ohlc).toBe(false)
    expect(before.bars.map((one) => one.clock)).toEqual(['09:30', '09:31', '09:32', '11:30', '13:01'])
  })

  it('一分钟 K 取不到不整个失败：都按分时价算', async () => {
    const load = loader(
      async () => {
        throw new UpstreamError('腾讯 K 线回了空响应')
      },
      { days: [day('2026-12-22', 10)] },
    )
    const { days } = await load('600000.XSHG')
    expect(days[0]).toMatchObject({ ohlc: false, barsError: '腾讯 K 线回了空响应' })
    expect(minuteFeatures(days[0]).at(-1)).toMatchObject({ price: 10.25, dayHighDist: null })
    expect(minuteFeatures(days[0]).at(-1)!.vwap).not.toBeNull()
  })

  it('日 K 一只股票一个交易日只要一次；取不到只让涨跌停价判断不了，不丢这只', async () => {
    let asked = 0
    let at = AFTER_CLOSE
    const daily = async () => {
      asked++
      return listedLongAgo()
    }
    const load = loader(async () => served('2026-12-22'), { daily, now: () => at })
    await load('600000.XSHG')
    await load('600000.XSHG')
    expect(asked).toBe(1)
    at += 24 * 3_600_000
    await load('600000.XSHG')
    expect(asked).toBe(2)

    const failing = loader(async () => served('2026-12-22'), {
      daily: async () => {
        throw new Error('日 K 超时')
      },
    })
    const { days } = await failing('600000.XSHG')
    expect(days[0]).toMatchObject({ limitUp: null, limitDown: null, limitError: '日 K 超时' })
    expect(days[0].bars.length).toBeGreaterThan(0)
  })

  it('上市头几天不设涨跌幅：上市日按日 K 的第一根认，不编涨跌停价', async () => {
    const load = loader(async () => [], { daily: async () => [bar('2026-12-21', '15:00', 10, 1)] })
    const { days } = await load('600000.XSHG')
    expect(days.map((one) => [one.limitUp, one.limitDown])).toEqual([
      [null, null],
      [null, null],
    ])
  })
})

describe('只有每分钟收盘价的日子与取数失败', () => {
  const closes = (symbol: string, extra: Partial<MinuteDay> = {}): MinuteDay => ({
    symbol,
    date: '2026-12-22',
    prevClose: 10,
    limitUp: 11,
    limitDown: 9,
    ohlc: false,
    bars: [
      { clock: '09:31', open: 10, high: 10, low: 10, close: 10, volume: 100, amount: 1000 },
      { clock: '09:32', open: 10.3, high: 10.3, low: 10.3, close: 10.3, volume: 100, amount: 1030 },
    ],
    ...extra,
  })
  const replay = (day: MinuteDay, feature: string, threshold: number) =>
    createMinuteSignals({
      load: async () => ({ name: '甲', days: [day] }),
      now: () => AFTER_CLOSE,
      provider: 'tencent',
      origin: ASHARE_MINUTE_ORIGIN,
    }).query('cn.minuteReplay', {
      feature,
      op: 'gte',
      threshold,
      symbols: ['600000.XSHG'],
      start: '2026-12-22',
      end: '2026-12-22',
    })

  it('触发、覆盖、小结都标「只有每分钟收盘价」', async () => {
    const { rows } = await replay(closes('600000.XSHG'), 'pctVsPrevClose', 2)
    for (const kind of ['trigger', 'day', 'symbol'])
      expect(rows.find((row) => row.kind === kind)?.note).toContain('只有每分钟收盘价')
    expect(rows.find((row) => row.kind === 'symbol')).toMatchObject({ hits: 1, closeOnlyHits: 1 })
  })

  it('要真实高低价的特征在这种日子判断不了，不算进次数', async () => {
    const { rows } = await replay(closes('600000.XSHG'), 'dayHighDist', -1)
    expect(rows.filter((row) => row.kind === 'trigger')).toEqual([])
    expect(rows.find((row) => row.kind === 'day')).toMatchObject({ status: 'undecidable' })
    expect(rows.find((row) => row.kind === 'symbol')).toMatchObject({ reason: 'undecidable' })
  })

  it('一分钟 K 没取到的那天照算价量，标只有每分钟收盘价并写原因', async () => {
    const failed = closes('600000.XSHG', { barsError: '东方财富超时' })
    const { rows } = await replay(failed, 'pctVsPrevClose', 2)
    expect(rows.filter((row) => row.kind === 'trigger')).toHaveLength(1)
    expect(rows.find((row) => row.kind === 'day')).toMatchObject({ status: 'ok', error: '东方财富超时' })
    const features = await createMinuteSignals({
      load: async () => ({ name: '甲', days: [failed] }),
      now: () => AFTER_CLOSE,
      provider: 'tencent',
      origin: ASHARE_MINUTE_ORIGIN,
    }).query('cn.minuteFeatures', { symbol: '600000.XSHG' })
    expect(features.rows[0]).toMatchObject({ price: 10, barsError: '东方财富超时' })
  })

  it('日 K 没取到：只有涨跌停那两个特征判断不了', async () => {
    const unknown = closes('600000.XSHG', { limitUp: null, limitDown: null, limitError: '日 K 超时' })
    const limit = await replay(unknown, 'limitUpDist', -7)
    expect(limit.rows.find((row) => row.kind === 'day')).toMatchObject({ status: 'undecidable' })
    expect(limit.rows.find((row) => row.kind === 'day')?.note).toContain('日 K 超时')
    const price = await replay(unknown, 'pctVsPrevClose', 2)
    expect(price.rows.filter((row) => row.kind === 'trigger')).toHaveLength(1)
  })

  it('用到涨跌停价的回放写明按现在的名字算', async () => {
    const { rows } = await replay(closes('600000.XSHG'), 'limitUpDist', -7)
    expect(rows.find((row) => row.kind === 'trigger')?.note).toContain('涨跌停按现在的名字算')
  })

  it('一个面板关掉不连累另一个：共用的那次取数不挂在第一个调用的中断信号上', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const source = createMinuteSignals({
      load: async (symbol, signal) => {
        await gate
        signal?.throwIfAborted()
        return { name: '甲', days: [closes(symbol)] }
      },
      now: () => AFTER_CLOSE,
      provider: 'tencent',
      origin: ASHARE_MINUTE_ORIGIN,
    })
    const first = new AbortController()
    const one = source.query('cn.minuteFeatures', { symbol: '600000.XSHG' }, first.signal)
    const two = source.query('cn.minuteFeatures', { symbol: '600000.XSHG' }, new AbortController().signal)
    first.abort()
    release()
    await expect(one).rejects.toThrow()
    expect((await two).rows).toHaveLength(2)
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
