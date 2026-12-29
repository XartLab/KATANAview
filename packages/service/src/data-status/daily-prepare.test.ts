// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import type { LockProblem } from '@katanaview/market/wire/trade-archive'
import type { BackfillSource } from '../warehouse/backfill.ts'
import { MS, makeBars } from '../warehouse/test-support.ts'
import { openWarehouse, type Warehouse } from '../warehouse/warehouse.ts'
import {
  DAILY_BATCH_MAX,
  checkDaily,
  dailyIdle,
  parseDailyItems,
  prepareDaily,
  subtractIntervals,
  type DailyScope,
} from './daily-prepare.ts'

// 自选的缺日 K 按需补齐（W19）：近一年日线齐不齐、缺的按来源补、源回空的不算缺、同一只同时只补一次。
// 现在是 2026-06-12 中午；加密 7×24 每天都该有一根，A 股按交易日历。

const NOW = Date.UTC(2026, 5, 12, 12)
const ONE_DAY = 86_400_000n * MS
const BTC = 'BTCUSDT.BINANCE'
let root: string
let warehouse: Warehouse

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-daily-prepare-'))
  warehouse = await openWarehouse({ dir: join(root, 'warehouse'), now: () => NOW })
})
afterEach(async () => {
  await warehouse.close()
  await rm(root, { recursive: true, force: true })
})

type Fake = { calls: number; fail?: string; empty?: boolean; wait?: Promise<void> }
const source = (fake: Fake): BackfillSource => ({
  id: 'binance',
  async fetch(series, from, to) {
    fake.calls++
    await fake.wait
    if (fake.fail) throw new Error(fake.fail)
    if (fake.empty) return []
    const out = []
    for (let t = from; t < to; t += ONE_DAY) out.push(...makeBars('ohlcv-1d', series.instrument, Number(t / MS), 1, 7))
    return out
  },
})
const scopeOf = (fake: Fake): DailyScope => ({
  warehouse,
  sourceById: (id) => (id === 'binance' ? source(fake) : undefined),
  now: () => NOW,
})

describe('自选补日 K', () => {
  it('仓库里没有：有来源的是 missing（缺 365 天上下），没来源的是待配置', async () => {
    const [known, unknown, other] = await checkDaily(scopeOf({ calls: 0 }), [
      { instrument: BTC, source: 'binance' },
      { instrument: 'ETHUSDT.X', source: null },
      { instrument: 'SOLUSDT.Y', source: 'nowhere' },
    ])
    expect(known.state).toBe('missing')
    expect(known.days).toBeGreaterThanOrEqual(364)
    expect(known.days).toBeLessThanOrEqual(366)
    expect(unknown).toMatchObject({ state: 'unsupported', reason: 'no_source' })
    expect(other).toMatchObject({ state: 'unsupported', reason: 'no_source' })
    // 只读的仓库补不了：别的进程占着写入锁，和锁建不了，分开说
    const scope = scopeOf({ calls: 0 })
    const why = async (lockProblem?: LockProblem) =>
      (
        await checkDaily({ ...scope, warehouse: { ...scope.warehouse, readOnly: true, lockProblem } }, [
          { instrument: BTC, source: 'binance' },
        ])
      )[0]
    expect(await why()).toMatchObject({ state: 'unsupported', reason: 'read_only' })
    expect(await why('no_hard_links')).toMatchObject({ state: 'unsupported', reason: 'no_hard_links' })
    expect(await why('lock_failed')).toMatchObject({ state: 'unsupported', reason: 'lock_failed' })
  })

  it('A 股按交易日历数缺的天：周末与休市日不算', async () => {
    const [row] = await checkDaily({ ...scopeOf({ calls: 0 }), sourceById: () => source({ calls: 0 }) }, [
      { instrument: '600519.XSHG', source: 'ashare' },
    ])
    expect(row.state).toBe('missing')
    expect(row.days).toBeLessThan(260)
    expect(row.days).toBeGreaterThan(230)
  })

  it('prepare 把缺的取回来写进仓库，再看是 ready；齐了的不再取', async () => {
    const fake: Fake = { calls: 0 }
    const [done] = await prepareDaily(scopeOf(fake), [{ instrument: BTC, source: 'binance' }])
    expect(done).toEqual({ instrument: BTC, state: 'ready' })
    expect(fake.calls).toBe(1)
    expect((await checkDaily(scopeOf(fake), [{ instrument: BTC, source: 'binance' }]))[0].state).toBe('ready')
    await prepareDaily(scopeOf(fake), [{ instrument: BTC, source: 'binance' }])
    expect(fake.calls).toBe(1)
  })

  it('同一只同时补：几个请求等的是同一个在途的补，源只问一次', async () => {
    let release = () => {}
    const fake: Fake = { calls: 0, wait: new Promise((resolve) => (release = resolve)) }
    const item = [{ instrument: BTC, source: 'binance' }]
    const first = prepareDaily(scopeOf(fake), item)
    const second = prepareDaily(scopeOf(fake), item)
    await new Promise((resolve) => setTimeout(resolve, 20))
    release()
    const [a, b] = await Promise.all([first, second])
    expect(fake.calls).toBe(1)
    expect(a[0].state).toBe('ready')
    expect(b[0].state).toBe('ready')
  })

  it('源一根都没给：是 no_data，下次看也不当缺（不反复去取）', async () => {
    const fake: Fake = { calls: 0, empty: true }
    const [row] = await prepareDaily(scopeOf(fake), [{ instrument: BTC, source: 'binance' }])
    expect(row.state).toBe('no_data')
    expect((await checkDaily(scopeOf(fake), [{ instrument: BTC, source: 'binance' }]))[0].state).toBe('no_data')
  })

  it('取失败：是 failed 带原因原文，记进取数记录；再 prepare 会重试', async () => {
    const fake: Fake = { calls: 0, fail: 'HTTP 429' }
    const [row] = await prepareDaily(scopeOf(fake), [{ instrument: BTC, source: 'binance' }])
    expect(row).toMatchObject({ state: 'failed', reason: 'HTTP 429' })
    expect((await checkDaily(scopeOf(fake), [{ instrument: BTC, source: 'binance' }]))[0]).toMatchObject({
      state: 'failed',
      reason: 'HTTP 429',
    })
    fake.fail = undefined
    expect((await prepareDaily(scopeOf(fake), [{ instrument: BTC, source: 'binance' }]))[0].state).toBe('ready')
    expect(fake.calls).toBe(2)
  })

  it('请求体：1 到 50 只，重复的合成一只，形状不对整个拒绝', () => {
    expect(
      parseDailyItems({
        items: [
          { instrument: BTC, source: 'binance' },
          { instrument: BTC, source: null },
        ],
      }),
    ).toEqual([{ instrument: BTC, source: null }])
    expect(parseDailyItems({ items: [] })).toBeNull()
    expect(
      parseDailyItems({
        items: Array.from({ length: DAILY_BATCH_MAX + 1 }, (_, i) => ({ instrument: `X${i}`, source: null })),
      }),
    ).toBeNull()
    expect(parseDailyItems({ items: [{ instrument: '', source: null }] })).toBeNull()
    expect(parseDailyItems({ items: [{ instrument: BTC }] })).toBeNull()
    expect(parseDailyItems(null)).toBeNull()
  })
})

describe('源回过空的区间（#2653 审查）', () => {
  const DAY = 86_400_000
  type Timed = { calls: [number, number][]; dataFrom: number }
  /** 只给 dataFrom 之后（含）的日线，更早的回空：上游昨天还没有、今天有了的样子。 */
  const timed = (fake: Timed): BackfillSource => ({
    id: 'binance',
    async fetch(series, from, to) {
      fake.calls.push([Number(from / MS), Number(to / MS)])
      const out = []
      for (let t = from; t < to; t += ONE_DAY)
        if (Number(t / MS) >= fake.dataFrom) out.push(...makeBars('ohlcv-1d', series.instrument, Number(t / MS), 1, 7))
      return out
    },
  })
  const at = (now: number, fake: Timed): DailyScope => ({ warehouse, sourceById: () => timed(fake), now: () => now })
  const item = [{ instrument: BTC, source: 'binance' }]

  it('只扣空应答实际覆盖的区间：昨天整段回空，今天缺口延长，新增的日子照去取，旧的空段自动补齐不再取', async () => {
    const fake: Timed = { calls: [], dataFrom: Infinity }
    expect((await prepareDaily(at(NOW, fake), item))[0].state).toBe('no_data')
    const firstTo = fake.calls[0][1]
    // 三天以后：上游从昨天起有数据了
    const later = NOW + 3 * DAY
    fake.dataFrom = firstTo - DAY
    fake.calls = []
    const [row] = await prepareDaily(at(later, fake), item)
    expect(fake.calls.length).toBe(1)
    expect(fake.calls[0][0]).toBe(firstTo)
    expect(row.state).toBe('ready')
  })

  it('点重试连空应答的段也重取（上游恢复了）；自动补齐不取', async () => {
    const fake: Timed = { calls: [], dataFrom: Infinity }
    await prepareDaily(at(NOW, fake), item)
    fake.dataFrom = 0
    fake.calls = []
    expect((await prepareDaily(at(NOW, fake), item))[0].state).toBe('no_data')
    expect(fake.calls).toEqual([])
    const [row] = await prepareDaily(at(NOW, fake), item, undefined, true)
    expect(fake.calls.length).toBe(1)
    expect(row.state).toBe('ready')
  })

  it('扣区间：切成两头、整段扣掉、不相交的不动', () => {
    const i = (from: number, to: number) => ({ from: BigInt(from), to: BigInt(to) })
    expect(subtractIntervals([i(0, 10)], [i(3, 5)])).toEqual([i(0, 3), i(5, 10)])
    expect(subtractIntervals([i(0, 10)], [i(0, 10)])).toEqual([])
    expect(subtractIntervals([i(0, 10)], [i(20, 30)])).toEqual([i(0, 10)])
  })
})

describe('关仓库前等在途的补', () => {
  it('dailyIdle 等在途的补写完才回：删车道仓库前用它，免得边删边写（#2653 浏览器测试的 ENOTEMPTY）', async () => {
    let release = () => {}
    const fake: Fake = { calls: 0, wait: new Promise((resolve) => (release = resolve)) }
    const job = prepareDaily(scopeOf(fake), [{ instrument: BTC, source: 'binance' }])
    await new Promise((resolve) => setTimeout(resolve, 20))
    let idle = false
    const waiting = dailyIdle(warehouse).then(() => (idle = true))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(idle).toBe(false)
    release()
    await waiting
    expect((await job)[0].state).toBe('ready')
    await dailyIdle(warehouse)
  })
})
