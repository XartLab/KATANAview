// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import type { Bar } from '@katanaview/market/datafeed'
import type { HistoryChunkId } from '@katanaview/market/history-cache'
import { createWarehouseBarStore } from './bars-store.ts'
import { runBackfill, type BackfillSource } from './backfill.ts'
import { REASON_LIMIT, decodeOutcome, encodeOutcome, OUTCOME_SUFFIX } from './fetch-outcome.ts'
import { makeBars } from './test-support.ts'
import { openWarehouse, type Warehouse } from './warehouse.ts'

// 每个分区最近一次取数的结果（#1632）：回补、update、块缓存写入三处都写；重启后读回；只留最近一次；原子写；只读不写；
// 读不懂的当没有。2026-06-01 周一；6 月 6、7 日是周末。

const MS = 1_000_000n
const DAY = 86_400_000
const T0 = Date.UTC(2026, 5, 1)
const NOW = Date.UTC(2026, 5, 30, 12)
const day = (d: number) => BigInt(Date.UTC(2026, 5, d)) * MS
const BTC = { schema: 'ohlcv-1d' as const, instrument: 'BTCUSDT.BINANCE' }
const SH = { schema: 'ohlcv-1d' as const, instrument: '600519.XSHG' }
let root: string
let warehouse: Warehouse
const dir = () => join(root, 'warehouse')
const reopen = async (options: { readOnly?: boolean; now?: () => number } = {}) => {
  await warehouse.close()
  warehouse = await openWarehouse({ dir: dir(), now: () => NOW, ...options })
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-fetch-outcome-'))
  warehouse = await openWarehouse({ dir: dir(), now: () => NOW })
})
afterEach(async () => {
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

const seedDay = (series: typeof BTC, d: number) =>
  warehouse.put({
    ...series,
    source: 'seed',
    records: makeBars('ohlcv-1d', series.instrument, Date.UTC(2026, 5, d), 1, d),
    from: day(d),
    to: day(d + 1),
  })
const outcomesOf = async (series: typeof BTC) => (await warehouse.fetchOutcomes(series)).map((o) => o.outcome)

describe('文件格式', () => {
  it('编码再解码逐项相等（纳秒是十进制字符串，不丢精度）；原因截断到上限；版本或字段不对读成 null', () => {
    const outcome = {
      at: 1,
      source: 's',
      result: 'rows' as const,
      from: 1_780_000_000_000_000_001n,
      to: 2n ** 63n,
      rows: 3,
    }
    expect(decodeOutcome(encodeOutcome(outcome))).toEqual(outcome)
    const long = decodeOutcome(
      encodeOutcome({ ...outcome, result: 'failed', rows: undefined, reason: 'x'.repeat(5000) }),
    )
    expect(long?.reason).toHaveLength(REASON_LIMIT)
    expect(decodeOutcome('{"v":2}')).toBeNull()
    expect(decodeOutcome('{"v":1,"at":1,"source":"s","result":"bogus","from":"0","to":"1"}')).toBeNull()
    expect(decodeOutcome('{"v":1,"at":1,"source":"s","result":"rows","from":"-1","to":"1"}')).toBeNull()
    expect(decodeOutcome('{"v":1,"at":1,"sour')).toBeNull()
  })
})

describe('回补写它', () => {
  const run = (source: BackfillSource) => runBackfill({ warehouse, sourceOf: () => source, now: () => NOW })

  it('拿到行：记下源、行数与区间；重启后读回', async () => {
    for (let d = 1; d < 30; d++) if (d !== 5) await seedDay(BTC, d)
    await run({
      id: 'fake',
      fetch: async (series, from) => makeBars('ohlcv-1d', series.instrument, Number(from / MS), 1, 7),
    })
    await reopen()
    expect(await outcomesOf(BTC)).toEqual([
      { source: 'fake', result: 'rows', rows: 1, from: day(5), to: day(6), at: NOW },
    ])
  })

  it('源返回空（A 股交易日缺口）与请求失败（原因原文）：各记各的', async () => {
    // 6 月 5 日周五、8 日周一已存，6、7 日周末不是缺口；9 日周二起到月底是缺口
    await seedDay(SH, 5)
    await seedDay(SH, 8)
    await run({ id: 'fake', fetch: async () => [] })
    expect(await outcomesOf(SH)).toMatchObject([{ result: 'source-returned-empty', source: 'fake', from: day(9) }])
    await run({
      id: 'fake',
      fetch: async () => {
        throw new Error('上游 503')
      },
    })
    await reopen()
    expect(await outcomesOf(SH)).toMatchObject([{ result: 'failed', reason: '上游 503', from: day(9), to: day(30) }])
  })

  it('同一分区只留最近一次：先失败后成功，成功的盖掉失败', async () => {
    for (const d of [1, 2, 4]) await seedDay(BTC, d)
    await runBackfill({
      warehouse,
      sourceOf: () => ({
        id: 'fake',
        fetch: async () => {
          throw new Error('断网')
        },
      }),
      now: () => NOW,
    })
    expect((await outcomesOf(BTC)).map((o) => o.result)).toEqual(['failed'])
    await run({ id: 'fake', fetch: async (s, from) => makeBars('ohlcv-1d', s.instrument, Number(from / MS), 1, 3) })
    const after = await outcomesOf(BTC)
    expect(after).toHaveLength(1)
    expect(after[0].result).toBe('rows')
  })
})

describe('update 写它', () => {
  const series = { ...BTC, source: 'fake' }
  const clock = { value: Date.UTC(2026, 5, 10, 12) }

  it('取到行、取失败（原因进记录，错误照抛）、取到空', async () => {
    await reopen({ now: () => clock.value })
    await warehouse.update({
      ...series,
      start: day(1),
      settleMs: 0,
      fetch: async (from, to) =>
        makeBars('ohlcv-1d', BTC.instrument, Number(from / MS), Number((to - from) / (BigInt(DAY) * MS)) + 1, 1).filter(
          (r) => r.hd.ts_event < to,
        ),
    })
    expect((await outcomesOf(BTC))[0]).toMatchObject({ result: 'rows', source: 'fake', from: day(1) })
    clock.value += 2 * DAY
    await expect(
      warehouse.update({
        ...series,
        settleMs: 0,
        fetch: async () => {
          throw new Error('限频 429')
        },
      }),
    ).rejects.toThrow('限频 429')
    expect((await outcomesOf(BTC))[0]).toMatchObject({ result: 'failed', reason: '限频 429' })
    clock.value += 2 * DAY
    await warehouse.update({ ...series, settleMs: 0, fetch: async () => [] })
    expect((await outcomesOf(BTC))[0]).toMatchObject({ result: 'source-returned-empty' })
  })
})

describe('块缓存写入写它', () => {
  const chunk = (extra: Partial<HistoryChunkId> = {}): HistoryChunkId => ({
    source: 'ashare',
    symbol: '600519.XSHG',
    dataset: 'bars',
    interval: 'D',
    start: T0,
    end: T0 + 5 * DAY,
    ...extra,
  })
  const bars = (count: number): Bar[] =>
    Array.from({ length: count }, (_, i) => ({
      time: T0 + i * DAY,
      open: 1,
      high: 2,
      low: 1,
      close: 1.5,
      volume: 10,
    }))

  it('写入有数据的块、周末的空块、交易日的空块，各记各的', async () => {
    const store = createWarehouseBarStore({ warehouse })
    await store.write(chunk(), bars(5))
    expect((await outcomesOf(SH))[0]).toMatchObject({ result: 'rows', rows: 5, source: 'ashare' })
    await store.write(chunk({ start: Date.UTC(2026, 5, 6), end: Date.UTC(2026, 5, 8) }), [])
    expect((await outcomesOf(SH))[0]).toMatchObject({ result: 'confirmed-no-data', from: day(6), to: day(8) })
    await store.write(chunk({ start: Date.UTC(2026, 5, 9), end: Date.UTC(2026, 5, 10) }), [])
    expect((await outcomesOf(SH))[0]).toMatchObject({ result: 'source-returned-empty', from: day(9), to: day(10) })
  })

  it('refresh 里数据源取失败：原因记下，错误照抛', async () => {
    await reopen({ now: () => T0 + 10 * DAY + 12 * 3_600_000 })
    const store = createWarehouseBarStore({ warehouse })
    await expect(
      store.refresh!(chunk({ end: T0 + 28 * DAY }), async () => {
        throw new Error('断网了')
      }),
    ).rejects.toThrow('断网了')
    expect((await outcomesOf(SH))[0]).toMatchObject({ result: 'failed', reason: '断网了', source: 'ashare' })
    // 只有取数记录、没有数据文件：不算序列，不会被回补当成一个空序列
    expect(await warehouse.list()).toEqual([])
  })
})

describe('分区与文件', () => {
  it('跨分区的取数在每个分区里按分区裁开（1 分钟线按年）', async () => {
    const series = { schema: 'ohlcv-1m' as const, instrument: BTC.instrument }
    const from = BigInt(Date.UTC(2025, 11, 31, 23)) * MS
    const to = BigInt(Date.UTC(2026, 0, 1, 1)) * MS
    await warehouse.recordFetch(series, { source: 's', result: 'rows', rows: 120, from, to })
    const got = await warehouse.fetchOutcomes(series)
    expect(got.map((g) => g.partition)).toEqual(['2025', '2026'])
    expect(got[0].outcome.to).toBe(BigInt(Date.UTC(2026, 0, 1)) * MS)
    expect(got[1].outcome.from).toBe(BigInt(Date.UTC(2026, 0, 1)) * MS)
  })

  it('放在分区文件旁边：<分区>.fetch.json；写完 tmp/ 里没有残留', async () => {
    await seedDay(BTC, 1)
    await warehouse.recordFetch(BTC, { source: 's', result: 'rows', rows: 1, from: day(1), to: day(2) })
    expect((await readdir(join(dir(), 'data', 'ohlcv-1d', 'BTCUSDT~2eBINANCE'))).sort()).toEqual([
      'all.dbn.zst',
      `all${OUTCOME_SUFFIX}`,
    ])
    expect(await readdir(join(dir(), 'tmp')).catch(() => [])).toEqual([])
  })

  it('原子写：写的最后一步（rename）失败，旧的记录原样还在、不留半截、不留临时文件，也不影响取数', async () => {
    await warehouse.recordFetch(BTC, { source: 's', result: 'rows', rows: 1, from: day(1), to: day(2) })
    const logs: string[] = []
    await warehouse.close()
    warehouse = await openWarehouse({ dir: dir(), now: () => NOW, log: (m) => logs.push(m) })
    const path = join(dir(), 'data', 'ohlcv-1d', 'BTCUSDT~2eBINANCE', `all${OUTCOME_SUFFIX}`)
    const before = await readFile(path, 'utf8')
    // 把目标换成目录（里面放个文件让它不能被覆盖）：rename 必然失败
    await rm(path)
    await mkdir(path)
    await writeFile(join(path, 'keep'), 'x')
    await warehouse.recordFetch(BTC, { source: 's', result: 'failed', reason: 'new', from: day(1), to: day(2) })
    expect(logs.join('\n')).toContain('取数结果写不进仓库')
    expect(await readdir(join(dir(), 'tmp')).catch(() => [])).toEqual([])
    await rm(path, { recursive: true })
    await writeFile(path, before)
    expect((await outcomesOf(BTC))[0].result).toBe('rows')
  })

  it('被杀留下的临时文件与读不懂的记录：读回来当没有，不抛；下次写入方打开清掉 tmp/', async () => {
    await seedDay(BTC, 1)
    await warehouse.close()
    const folder = join(dir(), 'data', 'ohlcv-1d', 'BTCUSDT~2eBINANCE')
    await writeFile(join(folder, `all${OUTCOME_SUFFIX}`), '{"v":1,"at":1,"sour')
    await mkdir(join(dir(), 'tmp'), { recursive: true })
    await writeFile(join(dir(), 'tmp', 'dead.tmp'), '{"v":1')
    warehouse = await openWarehouse({ dir: dir(), now: () => NOW, readOnly: true })
    expect(await warehouse.fetchOutcomes(BTC)).toEqual([])
    expect(await readdir(join(dir(), 'tmp'))).toEqual(['dead.tmp'])
    await warehouse.close()
    warehouse = await openWarehouse({ dir: dir(), now: () => NOW })
    expect(await readdir(join(dir(), 'tmp')).catch(() => [])).toEqual([])
  })

  it('只读打开：读得到，写什么也不做（文件与目录都不变）', async () => {
    await seedDay(BTC, 1)
    await warehouse.recordFetch(BTC, { source: 's', result: 'rows', rows: 1, from: day(1), to: day(2) })
    await reopen({ readOnly: true })
    const before = await outcomesOf(BTC)
    await warehouse.recordFetch(BTC, { source: 'other', result: 'failed', reason: 'x', from: day(1), to: day(2) })
    expect(await outcomesOf(BTC)).toEqual(before)
    await warehouse.recordFetch(SH, { source: 'other', result: 'failed', reason: 'x', from: day(1), to: day(2) })
    expect(await outcomesOf(SH)).toEqual([])
  })

  it('清空历史缓存连取数记录一起清', async () => {
    await seedDay(BTC, 1)
    await warehouse.recordFetch(BTC, { source: 's', result: 'rows', rows: 1, from: day(1), to: day(2) })
    await warehouse.clear()
    expect(await outcomesOf(BTC)).toEqual([])
  })
})
