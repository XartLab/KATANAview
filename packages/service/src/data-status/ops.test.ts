// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { runBackfill, type BackfillSource } from '../warehouse/backfill.ts'
import { createWarehouseBarStore } from '../warehouse/bars-store.ts'
import { prepareDaily } from './daily-prepare.ts'
import { MS, makeBars } from '../warehouse/test-support.ts'
import { openWarehouse, type Warehouse } from '../warehouse/warehouse.ts'
import {
  COOL_MS,
  FAIL_LIMIT,
  clearSeries,
  createOpsBoard,
  extendSeries,
  recomputeSeries,
  syncSeries,
  type FillProgress,
} from './ops.ts'
import { parseOp } from './route.ts'
import { readDataStatus } from './status.ts'

// 数据集操作（#2860）：限频闸（排队、令牌桶、冷却与只读计数）与四个操作（立即同步、扩展历史、清除、重算）。
// 仓库里 2026-06-01 到 06-09 每天一根日线（加密 7×24）；现在是 06-12 中午，已定版到 06-11。

const NOW = Date.UTC(2026, 5, 12, 12)
const ONE_DAY = 86_400_000n * MS
const day = (d: number) => BigInt(Date.UTC(2026, 5, d)) * MS
const dayMs = (d: number) => Date.UTC(2026, 5, d)
const INSTRUMENT = 'BTCUSDT.BINANCE'
const SERIES = { schema: 'ohlcv-1d' as const, instrument: INSTRUMENT }
let root: string
let warehouse: Warehouse

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-data-ops-'))
  warehouse = await openWarehouse({ dir: join(root, 'warehouse'), now: () => NOW })
})
afterEach(async () => {
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

async function seed(from: number, to: number) {
  await warehouse.put({
    ...SERIES,
    source: 'binance',
    records: Array.from({ length: to - from }, (_, i) => makeBars('ohlcv-1d', INSTRUMENT, dayMs(from + i), 1, 5)[0]),
    from: day(from),
    to: day(to),
  })
}

const source = (options: { fail?: string; calls?: string[] } = {}): BackfillSource => ({
  id: 'binance',
  async fetch(series, from, to) {
    options.calls?.push(
      `${new Date(Number(from / MS)).toISOString().slice(0, 10)}~${new Date(Number(to / MS)).toISOString().slice(0, 10)}`,
    )
    if (options.fail) throw new Error(options.fail)
    const out = []
    for (let t = from; t < to; t += ONE_DAY) out.push(...makeBars('ohlcv-1d', series.instrument, Number(t / MS), 1, 7))
    return out
  },
})

/** 假钟：sleep 直接把钟拨过去。 */
function fakeClock(start = 0) {
  const clock = { now: start, slept: [] as number[] }
  return {
    clock,
    now: () => clock.now,
    sleep: async (ms: number) => {
      clock.slept.push(ms)
      clock.now += ms
    },
  }
}

describe('限频闸', () => {
  it('令牌用完就等：rpm 2 时第三次要等 30 秒，近 1 分钟用量写 3/2', async () => {
    const { clock, now, sleep } = fakeClock()
    const gate = createOpsBoard({ now, sleep, rpmOf: () => 2 }).gate('binance')
    const wrapped = gate.wrap(source())
    const signal = new AbortController().signal
    for (let i = 0; i < 3; i++) await wrapped.fetch(SERIES, day(1), day(2), signal)
    expect(clock.slept).toEqual([30_000])
    expect(gate.snapshot()).toMatchObject({ usedLastMinute: 3, rpm: 2, waitingRequests: 0, coolingUntil: 0 })
  })

  it('连续失败 FAIL_LIMIT 次冷却 COOL_MS，冷却里的请求等着，计数写冷却到几点', async () => {
    const { now, sleep, clock } = fakeClock(1000)
    const gate = createOpsBoard({ now, sleep }).gate('binance')
    const failing = gate.wrap(source({ fail: '上游 503' }))
    const signal = new AbortController().signal
    for (let i = 0; i < FAIL_LIMIT; i++) await expect(failing.fetch(SERIES, day(1), day(2), signal)).rejects.toThrow()
    expect(gate.snapshot().coolingUntil).toBe(1000 + COOL_MS)
    // 冷却里来的请求先等冷却过去再发
    await gate.wrap(source()).fetch(SERIES, day(1), day(2), signal)
    expect(clock.slept).toContain(COOL_MS)
    expect(gate.snapshot().coolingUntil).toBe(0)
  })

  it('同一个来源的操作排一条队：后来的报前面还有几个，跑完一个才跑下一个', async () => {
    const gate = createOpsBoard().gate('binance')
    const signal = new AbortController().signal
    const order: string[] = []
    let release!: () => void
    const first = gate.enqueue(
      () =>
        new Promise<void>((resolve) => {
          order.push('first')
          release = resolve
        }),
      signal,
    )
    const ahead: number[] = []
    const second = gate.enqueue(
      async () => {
        order.push('second')
      },
      signal,
      (n) => ahead.push(n),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(ahead).toEqual([1])
    expect(gate.snapshot()).toMatchObject({ queuedOps: 1, runningOps: 1 })
    expect(order).toEqual(['first'])
    release()
    await Promise.all([first, second])
    expect(order).toEqual(['first', 'second'])
    expect(gate.snapshot()).toMatchObject({ queuedOps: 0, runningOps: 0 })
  })

  it('排队时取消：退出队列，不影响后面的', async () => {
    const gate = createOpsBoard().gate('binance')
    let release!: () => void
    const first = gate.enqueue(() => new Promise<void>((resolve) => (release = resolve)), new AbortController().signal)
    const cancel = new AbortController()
    const dropped = gate.enqueue(async () => 'ran', cancel.signal)
    const third = gate.enqueue(async () => 'third', new AbortController().signal)
    cancel.abort(new Error('closed'))
    await expect(dropped).rejects.toThrow('closed')
    release()
    await first
    expect(await third).toBe('third')
  })
})

describe('数据集操作', () => {
  it('立即同步只取本机最后一根之后到最近定版的一天，逐段报进度', async () => {
    await seed(1, 10)
    const calls: string[] = []
    const steps: FillProgress[] = []
    const signal = new AbortController().signal
    const result = await syncSeries(warehouse, source({ calls }), SERIES, NOW, signal, (step) => steps.push(step))
    expect(calls).toEqual(['2026-06-10~2026-06-12'])
    expect(result).toMatchObject({
      kind: 'sync',
      upToDate: false,
      from: dayMs(10),
      to: dayMs(12),
      rows: 2,
      days: 2,
      final: '2026-06-11',
    })
    expect(steps.at(-1)).toEqual({ done: 1, total: 1, rows: 2, days: 2 })
    // 再点一次：已经是最新的，不发请求
    const again = await syncSeries(warehouse, source({ calls }), SERIES, NOW, signal)
    expect(again).toMatchObject({ upToDate: true, rows: 0 })
    expect(calls).toHaveLength(1)
  })

  it('同步失败：第一个取不到的段停下，原因记进取数记录，灯变红', async () => {
    await seed(1, 10)
    const result = await syncSeries(warehouse, source({ fail: '上游 503' }), SERIES, NOW, new AbortController().signal)
    expect(result).toMatchObject({ failed: '上游 503', rows: 0 })
    const [row] = (await readDataStatus(warehouse, () => NOW)).datasets
    expect(row).toMatchObject({ light: 'danger', lastFetch: { result: 'failed', reason: '上游 503' } })
  })

  it('扩展历史：已存最早一天往前推 1 个月（30 天），按 28 天一段取', async () => {
    await seed(1, 10)
    const calls: string[] = []
    const result = await extendSeries(
      warehouse,
      source({ calls }),
      SERIES,
      { value: 1, unit: 'month' },
      new AbortController().signal,
    )
    expect(calls).toEqual(['2026-05-02~2026-05-30', '2026-05-30~2026-06-01'])
    expect(result).toMatchObject({ kind: 'extend', from: Date.UTC(2026, 4, 2), to: dayMs(1), chunks: 2, rows: 30 })
    const [row] = (await readDataStatus(warehouse, () => NOW)).datasets
    expect(row.coverage?.from).toBe(Date.UTC(2026, 4, 2))
  })

  it('清除：先数清删多少，再删；序列不再列出', async () => {
    await seed(1, 10)
    const [before] = (await readDataStatus(warehouse, () => NOW)).datasets
    expect(before.rows).toBe(9)
    expect(await clearSeries(warehouse, SERIES)).toEqual({ kind: 'clear', rows: 9, from: dayMs(1), to: dayMs(10) })
    expect((await readDataStatus(warehouse, () => NOW)).datasets).toEqual([])
  })

  it('重算：没有派生数据的序列 derived 是空的；有的逐个重算并回行数', async () => {
    await seed(1, 10)
    const [plain] = (await readDataStatus(warehouse, () => NOW)).datasets
    expect(plain.derived).toEqual([])
    const derived = [{ kind: 'test-derived', recompute: async () => 9 }]
    const [row] = (
      await readDataStatus(
        warehouse,
        () => NOW,
        () => derived,
      )
    ).datasets
    expect(row.derived).toEqual(['test-derived'])
    expect(await recomputeSeries(derived, new AbortController().signal)).toEqual({
      kind: 'recompute',
      items: [{ kind: 'test-derived', rows: 9 }],
    })
  })
})

describe('请求体', () => {
  it('扩展历史要带合法的跨度；别的操作只要序列', () => {
    const base = { schema: 'ohlcv-1d', instrument: INSTRUMENT }
    expect(parseOp({ op: 'sync', ...base })).toEqual({ op: 'sync', ...base })
    expect(parseOp({ op: 'extend', ...base, value: 2, unit: 'year' })).toEqual({
      op: 'extend',
      ...base,
      value: 2,
      unit: 'year',
    })
    expect(parseOp({ op: 'extend', ...base, value: 11, unit: 'year' })).toBeNull()
    expect(parseOp({ op: 'extend', ...base, value: 1, unit: 'week' })).toBeNull()
    expect(parseOp({ op: 'edit', ...base })).toBeNull()
    expect(parseOp({ op: 'sync', schema: 'ohlcv-5m', instrument: INSTRUMENT })).toBeNull()
  })
})

// Codex 审阅（评论 4926159782）：清除时，自动回补、自选补日 K、图表取块这些在途的取数回来后会把刚删的序列写回去。
// 假的慢上游：fetch 挂住，等清除做完再放行，看仓库里还有没有这个序列。
describe('清除与在途的取数', () => {
  /** 一个挂住的上游：started 在第一次被问时兑现，release() 之后才回数。 */
  function slowSource() {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let started!: () => void
    const asked = new Promise<void>((resolve) => (started = resolve))
    const source: BackfillSource = {
      id: 'binance',
      async fetch(series, from, to) {
        started()
        await gate
        const out = []
        for (let t = from; t < to; t += ONE_DAY)
          out.push(...makeBars('ohlcv-1d', series.instrument, Number(t / MS), 1, 7))
        return out
      },
    }
    return { source, asked, release }
  }
  const listed = async () => (await warehouse.list()).map((item) => item.instrument)

  it('自动回补正在取缺口时清除：取回来的不写回去，取数记录也不留', async () => {
    await seed(1, 10)
    const slow = slowSource()
    // 缺 06-10、06-11 两天（已定版到 06-11）
    const running = runBackfill({ warehouse, sourceOf: () => slow.source, now: () => NOW })
    await slow.asked
    await clearSeries(warehouse, SERIES)
    slow.release()
    await running
    expect(await listed()).toEqual([])
    expect(await warehouse.fetchOutcomes(SERIES)).toEqual([])
  })

  it('自选补日 K 正在补时清除：同样不写回去', async () => {
    await seed(1, 10)
    const slow = slowSource()
    const running = prepareDaily({ warehouse, sourceById: () => slow.source, now: () => NOW }, [
      { instrument: INSTRUMENT, source: 'binance' },
    ])
    await slow.asked
    await clearSeries(warehouse, SERIES)
    slow.release()
    await running
    expect(await listed()).toEqual([])
  })

  it('图表正在取一块时清除：这一块不写进仓库', async () => {
    const store = createWarehouseBarStore({ warehouse })
    const id = {
      source: 'binance',
      symbol: INSTRUMENT,
      dataset: 'bars' as const,
      interval: 'D',
      start: dayMs(1),
      end: dayMs(8),
    }
    await seed(1, 2)
    // 缓存的顺序：先读（读不到）→ 向数据源取整块 → 写
    expect(await store.read(id)).toBeNull()
    await clearSeries(warehouse, SERIES)
    const bars = Array.from({ length: 7 }, (_, i) => ({
      time: dayMs(1 + i),
      open: 1,
      high: 2,
      low: 1,
      close: 2,
      volume: 1,
    }))
    await store.write(id, bars)
    expect(await listed()).toEqual([])
    // 清除之后重新读、重新取的照常写
    expect(await store.read(id)).toBeNull()
    await store.write(id, bars)
    expect(await listed()).toEqual([INSTRUMENT])
  })
})
