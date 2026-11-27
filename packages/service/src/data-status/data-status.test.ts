// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import type { BackfillSource } from '../warehouse/backfill.ts'
import { MS, makeBars } from '../warehouse/test-support.ts'
import { openWarehouse, type Warehouse } from '../warehouse/warehouse.ts'
import { parseRefetch, refetch, type DataStatusScope, createMainDataStatus } from './route.ts'
import { OUTCOME_LIMIT, monthsOf, readDataStatus } from './status.ts'
import { generateToken } from '../access.ts'
import { createService } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
// 数据状态（#2377）：读的是仓库的覆盖、缺口、取数记录（同命令行 data:check 的那份逻辑）；「重新取」只补现有缺口，结果写进取数记录。
// 2026-06 里：6/1 到 6/10 每天一根日线（加密 7×24），缺 6/4 一天；现在是 6/12 中午。

const NOW = Date.UTC(2026, 5, 12, 12)
const ONE_DAY = 86_400_000n * MS
const day = (d: number) => BigInt(Date.UTC(2026, 5, d)) * MS
const dayMs = (d: number) => Date.UTC(2026, 5, d)
const INSTRUMENT = 'BTCUSDT.BINANCE'
let root: string
let warehouse: Warehouse

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-data-status-'))
  warehouse = await openWarehouse({ dir: join(root, 'warehouse'), now: () => NOW })
})
afterEach(async () => {
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

async function seed(from: number, to: number, skip: number[] = []) {
  for (let d = from; d < to; d++) {
    if (skip.includes(d)) continue
    await warehouse.put({
      schema: 'ohlcv-1d',
      instrument: INSTRUMENT,
      source: 'binance',
      records: makeBars('ohlcv-1d', INSTRUMENT, dayMs(d), 1, d),
      from: day(d),
      to: day(d + 1),
    })
  }
}

const source = (options: { fail?: string; calls?: string[] } = {}): BackfillSource => ({
  id: 'binance',
  async fetch(series, from, to) {
    options.calls?.push(`${new Date(Number(from / MS)).toISOString().slice(0, 10)}`)
    if (options.fail) throw new Error(options.fail)
    const out = []
    for (let t = from; t < to; t += ONE_DAY) out.push(...makeBars('ohlcv-1d', series.instrument, Number(t / MS), 1, 7))
    return out
  },
})

const scopeOf = (options: Parameters<typeof source>[0] = {}): DataStatusScope & { warehouse: Warehouse } => ({
  warehouse,
  sourceOf: () => source(options),
  now: () => NOW,
  queues: () => [],
})

describe('数据状态', () => {
  it('每个序列一行：来源、覆盖、缺口数与缺的交易日、灯（有缺口是 warn）', async () => {
    await seed(1, 12, [4])
    const status = await readDataStatus(warehouse, () => NOW)
    expect(status.datasets).toHaveLength(1)
    const [row] = status.datasets
    expect(row).toMatchObject({
      schema: 'ohlcv-1d',
      instrument: INSTRUMENT,
      source: 'binance',
      calendar: '24x7',
      gapCount: 1,
      gapDays: 1,
      light: 'warn',
    })
    expect(row.coverage).toMatchObject({ from: dayMs(1), to: dayMs(12) })
    expect(row.gaps[0]).toMatchObject({
      from: dayMs(4),
      to: dayMs(5),
      days: 1,
      position: 'middle',
      months: [{ month: '2026-06', days: 1 }],
    })
  })

  it('没有缺口是 ok；仓库是空的没有行', async () => {
    expect((await readDataStatus(warehouse, () => NOW)).datasets).toEqual([])
    await seed(1, 12)
    const [row] = (await readDataStatus(warehouse, () => NOW)).datasets
    expect(row).toMatchObject({ gapCount: 0, gapDays: 0, light: 'ok' })
  })

  it('缺口在已存的最后一段之后记 tail，夹在中间记 middle', async () => {
    await seed(1, 11, [4])
    const [row] = (await readDataStatus(warehouse, () => NOW)).datasets
    expect(row.gaps.map((gap) => [gap.from, gap.position])).toEqual([
      [dayMs(4), 'middle'],
      [dayMs(11), 'tail'],
    ])
  })

  it('最近一次取数失败压过缺口：灯是 danger，缺口里写出失败的原因', async () => {
    await seed(1, 12, [4])
    await warehouse.recordFetch(
      { schema: 'ohlcv-1d', instrument: INSTRUMENT },
      { source: 'binance', result: 'failed', from: day(4), to: day(5), reason: '上游 503' },
    )
    const [row] = (await readDataStatus(warehouse, () => NOW)).datasets
    expect(row.light).toBe('danger')
    expect(row.lastFetch).toMatchObject({ result: 'failed', reason: '上游 503' })
    const gap = row.gaps.find((item) => item.from === dayMs(4))!
    expect(gap.lastFetch).toMatchObject({ kind: 'hit', outcome: { result: 'failed', reason: '上游 503' } })
    // 服务只回 result / rows / reason，不回成句的中文：句子由界面按语言拼（上游的原因原文除外）
    expect(row.lastFetch).not.toHaveProperty('text')
    expect(JSON.stringify({ ...row, lastFetch: { ...row.lastFetch, reason: '' } })).not.toContain('请求失败')
  })

  it('取数记录最多列 OUTCOME_LIMIT 条并写出总数（不悄悄截断）', async () => {
    await seed(1, 12)
    const [row] = (await readDataStatus(warehouse, () => NOW)).datasets
    expect(row.outcomes.length).toBeLessThanOrEqual(OUTCOME_LIMIT)
    expect(row.outcomesTotal).toBeGreaterThanOrEqual(row.outcomes.length)
  })
})

describe('缺的交易日按月数', () => {
  it('跨月的缺口按月分开，合计等于缺的天数', () => {
    const days = [29, 30, 31].map((d) => BigInt(Date.UTC(2026, 4, d)) * MS).concat([1, 2].map((d) => day(d)))
    expect(monthsOf(days)).toEqual([
      { month: '2026-05', days: 3 },
      { month: '2026-06', days: 2 },
    ])
    expect(monthsOf([])).toEqual([])
  })
})

describe('重新取', () => {
  it('只取缺口：补上以后缺口数变 0、灯变 ok，结果记进取数记录', async () => {
    await seed(1, 12, [4])
    const calls: string[] = []
    const done = await refetch(
      scopeOf({ calls }),
      { schema: 'ohlcv-1d', instrument: INSTRUMENT, from: dayMs(1), to: dayMs(12) },
      new AbortController().signal,
    )
    expect(done).toMatchObject({ ok: true, result: { filled: { segments: 1, rows: 1 } } })
    expect(calls).toEqual(['2026-06-04'])
    const [row] = (await readDataStatus(warehouse, () => NOW)).datasets
    expect(row).toMatchObject({ gapCount: 0, light: 'ok', lastFetch: { result: 'rows', rows: 1 } })
  })

  it('没有缺口的段不重取（409 no_gap），不是拿来反复重取已存历史的口子', async () => {
    await seed(1, 12, [4])
    const done = await refetch(
      scopeOf(),
      { schema: 'ohlcv-1d', instrument: INSTRUMENT, from: dayMs(1), to: dayMs(3) },
      new AbortController().signal,
    )
    expect(done).toMatchObject({ ok: false, status: 409, error: 'no_gap' })
  })

  it('取不到：记请求失败的原因，缺口还在，灯是 danger', async () => {
    await seed(1, 12, [4])
    const done = await refetch(
      scopeOf({ fail: '上游 503' }),
      { schema: 'ohlcv-1d', instrument: INSTRUMENT, from: dayMs(4), to: dayMs(5) },
      new AbortController().signal,
    )
    expect(done).toMatchObject({ ok: true, result: { failed: '上游 503', filled: { segments: 0 } } })
    const [row] = (await readDataStatus(warehouse, () => NOW)).datasets
    expect(row).toMatchObject({ gapCount: 1, light: 'danger', lastFetch: { result: 'failed', reason: '上游 503' } })
  })

  it('没有来源、没有这个序列、只读仓库各有各的答复', async () => {
    await seed(1, 12, [4])
    const request = { schema: 'ohlcv-1d', instrument: INSTRUMENT, from: dayMs(4), to: dayMs(5) } as const
    const signal = new AbortController().signal
    expect(await refetch({ ...scopeOf(), sourceOf: () => undefined }, request, signal)).toMatchObject({
      status: 409,
      error: 'no_source',
    })
    expect(await refetch(scopeOf(), { ...request, instrument: 'ETHUSDT.BINANCE' }, signal)).toMatchObject({
      status: 404,
      error: 'unknown_series',
    })
    const readOnly = await openWarehouse({ dir: join(root, 'warehouse'), now: () => NOW, readOnly: true })
    expect(await refetch({ ...scopeOf(), warehouse: readOnly }, request, signal)).toMatchObject({
      status: 409,
      error: 'read_only',
    })
    await readOnly.close()
  })

  it('请求体不合格就不认', () => {
    const D = 86_400_000
    expect(parseRefetch({ schema: 'ohlcv-1d', instrument: INSTRUMENT, from: D, to: 2 * D })).not.toBeNull()
    expect(parseRefetch({ schema: 'ohlcv-9d', instrument: INSTRUMENT, from: D, to: 2 * D })).toBeNull()
    expect(parseRefetch({ schema: 'ohlcv-1d', instrument: INSTRUMENT, from: 2 * D, to: 2 * D })).toBeNull()
    expect(parseRefetch({ schema: 'ohlcv-1d', instrument: '', from: D, to: 2 * D })).toBeNull()
    expect(parseRefetch({ schema: 'ohlcv-1d', instrument: INSTRUMENT, from: String(D), to: 2 * D })).toBeNull()
    // 没对齐 UTC 日（差半天）：不收，不在服务里裁
    expect(parseRefetch({ schema: 'ohlcv-1d', instrument: INSTRUMENT, from: D + D / 2, to: 3 * D })).toBeNull()
    expect(parseRefetch({ schema: 'ohlcv-1d', instrument: INSTRUMENT, from: D, to: 2 * D + 1 })).toBeNull()
  })
})

describe('数据状态 HTTP 排队快照', () => {
  it('每次 GET 都返回主范围当前读取到的队列快照', async () => {
    const token = generateToken()
    let queued = 2
    const service = createService({
      token,
      allowedOrigins: ['katana://app'],
      version: 'test',
      dataStatus: createMainDataStatus({
        warehouse: Promise.resolve(warehouse),
        sourceOf: () => undefined,
        queues: () => [{ source: 'binance', scope: 'spot', queued }],
        now: () => NOW,
      }),
    })
    const port = await service.listen()
    try {
      const requestStatus = async () => {
        const reply = await send({
          port,
          path: '/data-status',
          headers: goodHeaders(port, 'katana://app', token),
        })
        expect(reply.status).toBe(200)
        return JSON.parse(reply.body) as { queues: { source: string; scope: string; queued: number }[] }
      }
      expect((await requestStatus()).queues).toEqual([{ source: 'binance', scope: 'spot', queued: 2 }])
      queued = 0
      expect((await requestStatus()).queues).toEqual([{ source: 'binance', scope: 'spot', queued: 0 }])
    } finally {
      await service.close()
    }
  })
})
