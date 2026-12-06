// SPDX-License-Identifier: AGPL-3.0-only
import { BUILTIN_SIGNALS } from '@katanaview/market/cn-minute-signals'
import { SIM_INSTRUMENTS, simBars } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import {
  DEFAULT_REPLAY,
  createListScope,
  inParallel,
  PARALLEL_FETCHES,
  loadMinuteBars,
  prevCloseFromBars,
  replayOne,
  replayParams,
  signalOf,
  sortRows,
  summarize,
  timeOfDay,
} from './minute-signal-replay'

// 盘中信号回放的取数与整理（#2760）：数据源用模拟行情的纯函数（固定时刻），不起服务。

const sh = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)
const MAIN_SH = SIM_INSTRUMENTS.find((item) => item.code === '605990')!
/** 模拟行情当数据源：getBars 照请求的 [start, end] 与 limit 给，跟服务的模拟源一样。 */
const feed = {
  getBars: async ({ start, end, limit }: { start?: number; end?: number; limit: number }) =>
    simBars(MAIN_SH, 'M1', { start, end, limit, now: end ?? 0 }),
} as unknown as Parameters<typeof loadMinuteBars>[0]

describe('取近 N 个交易日的 1 分钟 K', () => {
  it('多取前一天给昨收；正在走的那一根不算；区间按实有的交易日数', async () => {
    const now = sh('2026-10-16', '14:30') + 20_000
    const loaded = await loadMinuteBars(feed, MAIN_SH.ref, 5, now, new AbortController().signal)
    expect(loaded.days).toEqual(['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16'])
    // 前一天（10-09）也在，只为昨收
    expect(new Date(loaded.bars[0].time + 8 * 3_600_000).toISOString().slice(0, 10)).toBe('2026-10-09')
    // 14:30 那根还没走完（只过了 20 秒），最后一根是 14:29
    expect(loaded.bars.at(-1)!.time).toBe(sh('2026-10-16', '14:29'))
  })

  it('昨收是前一个交易日最后一根的收盘；最早那天没有', async () => {
    const now = sh('2026-10-16', '15:30')
    const { bars } = await loadMinuteBars(feed, MAIN_SH.ref, 2, now, new AbortController().signal)
    const prevClose = prevCloseFromBars(bars)
    const lastOf = (day: string) =>
      bars.filter((bar) => bar.time < sh(day, '23:59') && bar.time > sh(day, '00:00')).at(-1)!
    expect(prevClose('2026-10-15')).toBe(lastOf('2026-10-14').close)
    expect(prevClose('2026-10-16')).toBe(lastOf('2026-10-15').close)
    expect(prevClose('2026-10-14')).toBeNull()
  })

  it('回放只算区间里的触发（多取的那天不算），新的在上；汇总只算有值的', async () => {
    const now = sh('2026-10-16', '15:30')
    const loaded = await loadMinuteBars(feed, MAIN_SH.ref, 3, now, new AbortController().signal)
    const rows = sortRows(replayOne(MAIN_SH.ref, '模拟沪主板', loaded, signalOf(DEFAULT_REPLAY), 1))
    expect(rows.length).toBeGreaterThan(0)
    expect(new Set(rows.map((row) => row.day))).toEqual(
      new Set(loaded.days.filter((day) => rows.some((row) => row.day === day))),
    )
    expect(rows.every((row) => loaded.days.includes(row.day))).toBe(true)
    expect(rows.map((row) => row.time)).toEqual(rows.map((row) => row.time).sort((a, b) => b - a))
    const summary = summarize(rows)
    expect(summary.count).toBe(rows.length)
    expect(summary.horizons.close.n).toBe(rows.length)
    expect(summary.horizons.m30.n).toBe(rows.filter((row) => row.m30 !== null).length)
  })
})

describe('数据源按根数截掉了最早那天的上午（#2764 Codex 意见）', () => {
  // 腾讯公开分钟线最多 320 根（service 的 tencent.ts MINUTE_MAX）：10-16 收盘后取，是 10-16 全天 240 根加 10-15 下午 80 根。
  const capped = {
    getBars: async ({ start, end }: { start?: number; end?: number }) =>
      simBars(MAIN_SH, 'M1', { start, end, limit: 320, now: end ?? 0 }),
  } as unknown as Parameters<typeof loadMinuteBars>[0]

  it('只有下午一段的那天只预热、不回放，并报出来', async () => {
    const now = sh('2026-10-16', '15:30')
    const loaded = await loadMinuteBars(capped, MAIN_SH.ref, 5, now, new AbortController().signal)
    expect(loaded.days).toEqual(['2026-10-16'])
    expect(loaded.partial).toBe('2026-10-15')
    // 下午那段还在（给 10-16 算昨收），但没有一次触发落在 10-15
    expect(loaded.bars.some((bar) => bar.time < sh('2026-10-16', '00:00'))).toBe(true)
    for (const id of BUILTIN_SIGNALS) {
      const rows = replayOne(MAIN_SH.ref, '模拟沪主板', loaded, signalOf({ ...DEFAULT_REPLAY, signal: id }), 1)
      expect(
        rows.every((row) => row.day === '2026-10-16'),
        id,
      ).toBe(true)
    }
  })

  it('完整的最早一天照常回放，不报', async () => {
    const loaded = await loadMinuteBars(feed, MAIN_SH.ref, 2, sh('2026-10-16', '15:30'), new AbortController().signal)
    expect(loaded.days).toEqual(['2026-10-15', '2026-10-16'])
    expect(loaded.partial).toBeUndefined()
  })
})

describe('还没收盘的那天', () => {
  it('「到收盘」空着，不拿到现在的涨跌冒充；收了盘的日子照算', async () => {
    const now = sh('2026-10-16', '14:30')
    const loaded = await loadMinuteBars(feed, MAIN_SH.ref, 3, now, new AbortController().signal)
    const rows = replayOne(MAIN_SH.ref, '模拟沪主板', loaded, signalOf({ ...DEFAULT_REPLAY, signal: 'dayHigh' }), 1)
    const today = rows.filter((row) => row.day === '2026-10-16')
    const before = rows.filter((row) => row.day !== '2026-10-16')
    expect(today.length).toBeGreaterThan(0)
    expect(today.every((row) => row.close === null)).toBe(true)
    expect(before.every((row) => typeof row.close === 'number')).toBe(true)
  })
})

describe('涨跌停（A 股）', () => {
  it('收在涨停价上的触发标「涨停」：昨收按前一日最后一根、涨跌幅按交易所规则（主板 10%）', () => {
    const bar = (time: number, close: number) => ({ time, open: close, high: close, low: close, close, volume: 100 })
    const bars = [
      bar(sh('2026-10-15', '14:59'), 10),
      bar(sh('2026-10-16', '09:30'), 10.2),
      bar(sh('2026-10-16', '09:31'), 10.1),
      bar(sh('2026-10-16', '09:32'), 10.5),
      bar(sh('2026-10-16', '09:33'), 10.4),
      bar(sh('2026-10-16', '09:34'), 11),
    ]
    const loaded = { bars, days: ['2026-10-16'] }
    const signal = signalOf({ ...DEFAULT_REPLAY, signal: 'dayHigh' })
    const rows = replayOne(MAIN_SH.ref, '模拟沪主板', loaded, signal, 1, MAIN_SH)
    expect(rows.map((row) => [row.price, row.limit])).toEqual([
      [10.5, ''],
      [11, 'up'],
    ])
    // 不知道品种（没有规则）就不标，不猜
    expect(replayOne(MAIN_SH.ref, '模拟沪主板', loaded, signal, 1).every((row) => row.limit === '')).toBe(true)
  })
})

describe('参数与分布', () => {
  it('存下来的参数认字符串，认不出的用默认', () => {
    expect(replayParams({ signal: 'volumeSurge', window: '3', multiple: '1.5', days: '20' }, BUILTIN_SIGNALS)).toEqual({
      ...DEFAULT_REPLAY,
      signal: 'volumeSurge',
      window: 3,
      multiple: 1.5,
      days: 20,
    })
    expect(replayParams({ signal: 'rsi', window: 7, days: 61, scope: 'all' }, BUILTIN_SIGNALS)).toEqual(DEFAULT_REPLAY)
  })

  it('一天里的分布按交易分钟分格：午休不占格，09:30 在第一格、14:59 在最后一格', () => {
    const bins = timeOfDay(
      [
        { time: sh('2026-10-16', '09:30') },
        { time: sh('2026-10-16', '11:29') },
        { time: sh('2026-10-16', '13:00') },
        { time: sh('2026-10-16', '14:59') },
      ],
      5,
    )
    expect(bins).toHaveLength(48)
    expect([bins[0], bins[23], bins[24], bins[47]]).toEqual([1, 1, 1, 1])
    expect(bins.reduce((sum, count) => sum + count, 0)).toBe(4)
  })

  it('自选范围的小仓库：同一份不通知，换了才通知', () => {
    const symbols = ['605990.XSHG']
    const store = createListScope({ name: '自选', symbols })
    let calls = 0
    store.subscribe(() => calls++)
    store.set({ name: '自选', symbols })
    store.set({ name: '自选', symbols: [...symbols, '004998.XSHE'] })
    expect(calls).toBe(1)
    expect(store.get().symbols).toHaveLength(2)
  })
})

describe('并发取数（测量票 #2766）', () => {
  it('同时在跑的不超过 PARALLEL_FETCHES 路，每只都取到；中止后不再起新的', async () => {
    let running = 0
    let peak = 0
    const done: number[] = []
    const items = Array.from({ length: 10 }, (_, i) => i)
    await inParallel(
      items,
      PARALLEL_FETCHES,
      async (item) => {
        running++
        peak = Math.max(peak, running)
        await new Promise((resolve) => setTimeout(resolve, 1))
        done.push(item)
        running--
      },
      new AbortController().signal,
    )
    expect(peak).toBe(PARALLEL_FETCHES)
    expect(done.sort((a, b) => a - b)).toEqual(items)
    const abort = new AbortController()
    abort.abort()
    const started: number[] = []
    await inParallel(items, PARALLEL_FETCHES, async (item) => void started.push(item), abort.signal)
    expect(started).toEqual([])
  })
})
