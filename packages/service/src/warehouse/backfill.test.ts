// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  BACKFILL_INTERVAL_MS,
  MAX_CHUNKS_PER_RUN,
  runBackfill,
  startBackfill,
  type BackfillSource,
} from './backfill.ts'
import { findGaps } from './gaps.ts'
import { MS, makeBars } from './test-support.ts'
import { openWarehouse, type Warehouse } from './warehouse.ts'

// 回补任务框架（#1623 验收）：缺口被补上并且再跑一遍不变；单个品种出错跳过并记原因、不中断整批；预算用完留下余量；定时一轮一轮跑、不重叠、能停。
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

  it('没有来源的序列本轮跳过，不算错', async () => {
    await seed('BTCUSDT.BINANCE', 1, 30, [5])
    const report = await runBackfill({ warehouse, sourceOf: () => undefined, now: () => NOW })
    expect(report).toEqual({ filled: [], skipped: [], remaining: 0 })
  })

  it('一轮的预算用完：留下余量，下一轮接着补', async () => {
    await seed('BTCUSDT.BINANCE', 1, 30, [3, 5, 7, 9, 11])
    const options = { warehouse, sourceOf: () => source([]), now: () => NOW, maxChunks: 2 }
    const first = await runBackfill(options)
    expect(first.filled).toHaveLength(2)
    expect(first.remaining).toBe(3)
    const second = await runBackfill({ ...options, maxChunks: 10 })
    expect(second.filled).toHaveLength(3)
    expect(second.remaining).toBe(0)
  })

  it('间隔与预算的取值', () => {
    expect(BACKFILL_INTERVAL_MS).toBe(900_000)
    expect(MAX_CHUNKS_PER_RUN).toBe(8)
  })
})

describe('定时', () => {
  it('每个间隔一轮、不重叠、stop 以后不再跑', async () => {
    vi.useFakeTimers()
    await seed('BTCUSDT.BINANCE', 1, 30, [5])
    let release: () => void = () => {}
    let runs = 0
    const slow: BackfillSource = {
      id: 'slow',
      async fetch(series, from, to) {
        runs++
        await new Promise<void>((resolve) => (release = resolve))
        return makeBars('ohlcv-1d', series.instrument, Number(from / MS), Number((to - from) / ONE_DAY), 1)
      },
    }
    const reports: number[] = []
    const schedule = startBackfill({
      warehouse,
      sourceOf: () => slow,
      now: () => NOW,
      onReport: (report) => reports.push(report.filled.length),
    })
    await vi.advanceTimersByTimeAsync(BACKFILL_INTERVAL_MS - 1)
    expect(runs).toBe(0) // 第一轮在一个间隔之后，不拖启动
    await vi.advanceTimersByTimeAsync(2)
    await vi.waitFor(() => expect(runs).toBe(1))
    // 这一轮还没跑完，再过三个间隔也不会开第二轮（不重叠）
    await vi.advanceTimersByTimeAsync(BACKFILL_INTERVAL_MS * 3)
    expect(runs).toBe(1)
    expect(reports).toEqual([])
    release()
    await vi.waitFor(() => expect(reports).toEqual([1]))
    await vi.advanceTimersByTimeAsync(BACKFILL_INTERVAL_MS)
    await vi.waitFor(() => expect(reports).toEqual([1, 0])) // 第二轮没有缺口
    schedule.stop()
    await vi.advanceTimersByTimeAsync(BACKFILL_INTERVAL_MS * 5)
    expect(reports).toEqual([1, 0])
  })
})
