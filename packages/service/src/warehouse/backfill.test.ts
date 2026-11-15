// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createBackfill, nextAshareSettle, runBackfill, scheduleAshareSettle, type BackfillSource } from './backfill.ts'
import { isBackground } from '../priority.ts'
import { findGaps } from './gaps.ts'
import { MS, makeBars } from './test-support.ts'
import { openWarehouse, type Warehouse } from './warehouse.ts'

// 回补任务框架（#1623 验收）：缺口被补上并且再跑一遍不变；单个品种出错跳过并记原因、不中断整批；事件驱动（触发才跑、跑的时候又触发合并成一遍、能停）；
// 取数在后台优先级里发；A 股每个交易日 15:05（北京时间）之后触发。
// 2026-06-01 周一；6 月 19 日端午休市。

const NOW = Date.UTC(2026, 5, 30, 12)
const ONE_DAY = 86_400_000n * MS
const day = (d: number) => BigInt(Date.UTC(2026, 5, d)) * MS
let root: string
let warehouse: Warehouse
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-backfill-'))
  warehouse = await openWarehouse({ dir: join(root, 'warehouse') })
})
afterEach(async () => {
  vi.useRealTimers()
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

/** 把 [from, to) 里每天一根的日线（加密每天都有）灌进去，缺 skip 里的日子。 */
async function seed(instrument: string, from: number, to: number, skip: number[] = []) {
  for (let d = from; d < to; d++) {
    if (skip.includes(d)) continue
    await warehouse.put({
      schema: 'ohlcv-1d',
      instrument,
      source: 'seed',
      records: makeBars('ohlcv-1d', instrument, Date.UTC(2026, 5, d), 1, d),
      from: day(d),
      to: day(d + 1),
    })
  }
}

const source = (calls: string[], fail: string[] = []): BackfillSource => ({
  id: 'fake',
  async fetch(series, from, to) {
    calls.push(`${series.instrument} ${new Date(Number(from / MS)).toISOString().slice(0, 10)}`)
    if (fail.includes(series.instrument)) throw new Error('上游 503')
    // 一天一根
    const out = []
    for (let t = from; t < to; t += ONE_DAY) out.push(...makeBars('ohlcv-1d', series.instrument, Number(t / MS), 1, 99))
    return out
  },
})

describe('回补', () => {
  it('把缺口补上，再跑一遍什么都不做（灌两次不变）', async () => {
    await seed('BTCUSDT.BINANCE', 1, 30, [5, 6, 7, 20])
    const calls: string[] = []
    const options = { warehouse, sourceOf: () => source(calls), now: () => NOW }
    const first = await runBackfill(options)
    expect(first.filled.map((f) => f.rows)).toEqual([3, 1])
    expect(await findGaps(warehouse, { schema: 'ohlcv-1d', instrument: 'BTCUSDT.BINANCE' }, options)).toEqual([])
    const second = await runBackfill(options)
    expect(second.filled).toEqual([])
    expect(calls).toHaveLength(2)
  })

  it('单个品种出错：跳过并记原因，别的品种照补', async () => {
    await seed('BTCUSDT.BINANCE', 1, 30, [5])
    await seed('ETHUSDT.BINANCE', 1, 30, [8])
    const log = vi.fn()
    const report = await runBackfill({
      warehouse,
      sourceOf: () => source([], ['BTCUSDT.BINANCE']),
      now: () => NOW,
      log,
    })
    expect(report.skipped).toEqual([
      { series: { schema: 'ohlcv-1d', instrument: 'BTCUSDT.BINANCE', source: 'seed' }, reason: '上游 503' },
    ])
    expect(report.filled.map((f) => f.series.instrument)).toEqual(['ETHUSDT.BINANCE'])
    expect(log).toHaveBeenCalledOnce()
    // 出错的那个缺口还在，下一轮再试
    expect(
      await findGaps(warehouse, { schema: 'ohlcv-1d', instrument: 'BTCUSDT.BINANCE' }, { now: () => NOW }),
    ).toHaveLength(1)
  })

  it('A 股交易日源回了 0 行：不记覆盖、记「源返回空」的原因，缺口仍在，下一轮再试；源恢复后补上', async () => {
    await seed('600519.XSHG', 1, 30, [8]) // 6 月 8 日周一
    let empty = true
    const flaky: BackfillSource = {
      id: 'flaky',
      async fetch(series, from, to) {
        return empty ? [] : makeBars('ohlcv-1d', series.instrument, Number(from / MS), Number((to - from) / ONE_DAY), 3)
      },
    }
    const log = vi.fn()
    const options = { warehouse, sourceOf: () => flaky, now: () => NOW, log }
    const series = { schema: 'ohlcv-1d' as const, instrument: '600519.XSHG' }
    const first = await runBackfill(options)
    expect(first.filled).toEqual([])
    expect(first.empty.map((e) => e.reason)).toEqual(['source-returned-empty'])
    expect(log.mock.calls.flat().join('\n')).toContain('source-returned-empty')
    expect(await findGaps(warehouse, series, options)).toHaveLength(1)
    empty = false
    const second = await runBackfill(options)
    expect(second.filled.map((f) => f.rows)).toEqual([1])
    expect(await findGaps(warehouse, series, options)).toEqual([])
  })

  it('没有来源的序列本轮跳过，不算错', async () => {
    await seed('BTCUSDT.BINANCE', 1, 30, [5])
    const report = await runBackfill({ warehouse, sourceOf: () => undefined, now: () => NOW })
    expect(report).toEqual({ filled: [], empty: [], skipped: [] })
  })

  it('取数在后台优先级里发（限频请求口据此排在前台后面），只补指定来源的序列', async () => {
    await seed('BTCUSDT.BINANCE', 1, 30, [5])
    await seed('600519.XSHG', 1, 30, [8])
    const seen: boolean[] = []
    const fetched: string[] = []
    const probe: BackfillSource = {
      id: 'probe',
      async fetch(series, from, to) {
        seen.push(isBackground())
        fetched.push(series.instrument)
        return makeBars('ohlcv-1d', series.instrument, Number(from / MS), Number((to - from) / ONE_DAY), 1)
      },
    }
    expect(isBackground()).toBe(false)
    await runBackfill({ warehouse, sourceOf: () => probe, now: () => NOW })
    expect(seen).toEqual([true, true])
    // 序列里记的来源是 seed：只补别的来源就什么都不取
    fetched.length = 0
    await runBackfill({ warehouse, sourceOf: () => probe, now: () => NOW, only: 'nobody' })
    expect(fetched).toEqual([])
  })
})

describe('事件驱动', () => {
  const gapped = async () => seed('BTCUSDT.BINANCE', 1, 30, [5])

  it('触发才跑；跑的时候又来触发，合并成再跑一遍，不会同时跑两遍；stop 以后不再跑', async () => {
    await gapped()
    let release: () => void = () => {}
    let runs = 0
    let live = 0
    let maxLive = 0
    const slow: BackfillSource = {
      id: 'slow',
      async fetch(series, from, to) {
        runs++
        live++
        maxLive = Math.max(maxLive, live)
        await new Promise<void>((resolve) => (release = resolve))
        live--
        return makeBars('ohlcv-1d', series.instrument, Number(from / MS), Number((to - from) / ONE_DAY), 1)
      },
    }
    const reports: number[] = []
    const backfill = createBackfill({
      warehouse,
      sourceOf: () => slow,
      now: () => NOW,
      onReport: (report) => reports.push(report.filled.length),
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(runs).toBe(0) // 没有触发就不跑，没有定时器
    backfill.trigger('测试')
    await vi.waitFor(() => expect(runs).toBe(1))
    backfill.trigger('又一次')
    backfill.trigger('再一次')
    release()
    await vi.waitFor(() => expect(reports).toEqual([1]))
    await backfill.idle()
    expect(runs).toBe(1) // 第二遍没有缺口了，没有再取
    expect(maxLive).toBe(1)
    backfill.stop()
    await seed('ETHUSDT.BINANCE', 1, 30, [9])
    backfill.trigger('停了以后')
    await backfill.idle()
    expect(runs).toBe(1)
  })

  it('只触发某个来源：只补索引帧里记着这个来源的序列', async () => {
    await gapped()
    const fetched: string[] = []
    const backfill = createBackfill({ warehouse, sourceOf: () => source(fetched), now: () => NOW })
    backfill.trigger('别的来源', 'okx')
    await backfill.idle()
    expect(fetched).toEqual([])
    backfill.trigger('seed 重连了', 'seed')
    await backfill.idle()
    expect(fetched).toEqual(['BTCUSDT.BINANCE 2026-06-05'])
    backfill.stop()
  })
})

describe('A 股每个交易日 15:05（北京时间）之后', () => {
  const cst = (iso: string) => Date.parse(`${iso}+08:00`)

  it('下一个交易日的 15:05：当天没到就是当天，过了就是下一个交易日，周末与休市日跳过', () => {
    expect(nextAshareSettle(cst('2026-06-05T08:00:00'))).toBe(cst('2026-06-05T15:05:00')) // 周五
    expect(nextAshareSettle(cst('2026-06-05T15:05:00'))).toBe(cst('2026-06-08T15:05:00')) // 刚到点，下一个是周一
    expect(nextAshareSettle(cst('2026-06-06T10:00:00'))).toBe(cst('2026-06-08T15:05:00')) // 周六
    expect(nextAshareSettle(cst('2026-06-18T16:00:00'))).toBe(cst('2026-06-22T15:05:00')) // 6 月 19 日端午休市
  })

  it('到点触发一次这个来源的回补，然后排下一个交易日；stop 以后不再触发', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(cst('2026-06-05T14:00:00'))
    const triggers: (string | undefined)[] = []
    const fake = {
      trigger: (_reason: string, source?: string) => void triggers.push(source),
      idle: async () => {},
      stop() {},
    }
    const schedule = scheduleAshareSettle(fake, 'ashare', () => Date.now())
    await vi.advanceTimersByTimeAsync(60 * 60_000) // 15:00，还没到 15:05
    expect(triggers).toEqual([])
    await vi.advanceTimersByTimeAsync(6 * 60_000)
    expect(triggers).toEqual(['ashare'])
    await vi.advanceTimersByTimeAsync(2 * 86_400_000) // 周六、周日不触发
    expect(triggers).toEqual(['ashare'])
    await vi.advanceTimersByTimeAsync(86_400_000) // 周一 15:05 以后
    expect(triggers).toEqual(['ashare', 'ashare'])
    schedule.stop()
    await vi.advanceTimersByTimeAsync(5 * 86_400_000)
    expect(triggers).toHaveLength(2)
  })
})
