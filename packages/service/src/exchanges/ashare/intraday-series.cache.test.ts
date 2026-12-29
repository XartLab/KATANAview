// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟序列与上游表的共用缓存（#2367 的复查）：序列按固定的一分钟格点取数，而全市场快照（datasets.ts 的 cachedSnapshot）与涨停四池
// （pools.ts 经 table-cache.ts）「从发请求算起」共用一个刷新间隔。两边一样长时，这一轮拿到的可能还是上一轮那张表。
// 这里的假上游不连外网，但缓存用的是真的 createTableCache 与真的常数，取数在路上的时间由手动时钟往前拨。
import { describe, expect, it } from 'vite-plus/test'
import { CN_INTRADAY_SERIES } from '@katanaview/market/wire/cn/intraday-series'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { SourceAdapter } from '../../sources.ts'
import { LIVE_TTL } from './datasets.ts'
import { createIntradayStore, withIntradaySeries } from './intraday-series.ts'
import { POOLS_REFRESH_SECONDS } from './pools.ts'
import { createTableCache } from './table-cache.ts'

const at = (text: string) => Date.parse(`${text}+08:00`)
const signal = new AbortController().signal
/** 2026-10-22 周四，交易日。 */
const THU = '2026-10-22'
const MINUTE = 60_000

/**
 * 带真缓存的假上游：
 * - cn.snapshot 照 cachedSnapshot 的口径，从发请求算起 LIVE_TTL 内给同一张；一次取数在路上 snapshotTakes(第几次) 毫秒（真上游五千多只、每批隔 150 毫秒，二十来秒）。
 * - cn.sentiment、cn.prevLimitUp 照 pools.ts 的口径，从发请求算起 POOLS_REFRESH_SECONDS 内给同一张。
 * 每真取一次，涨停数加一：一行的涨停数跟上一行一样，就是这一轮没取到新表。
 */
function cachedUpstream(start: number, snapshotTakes: (fetch: number) => number) {
  let now = start
  const ticks: (() => unknown)[] = []
  const clock: ServiceClock = {
    now: () => now,
    every: (_ms, tick: () => unknown) => {
      ticks.push(tick)
      return () => {}
    },
  }
  const shared = createTableCache(() => now)
  const fetched = { snapshot: 0, pools: 0 }
  const table = (dataset: string, rows: DatasetRow[]): DatasetTable => ({
    dataset,
    asOf: now,
    availableAt: now,
    source: { provider: 'fake', fallback: false },
    rows,
  })
  const source: ServedSource = {
    query: async (dataset) => {
      if (dataset === 'cn.snapshot')
        return shared(dataset, LIVE_TTL, async () => {
          now += snapshotTakes(fetched.snapshot++)
          return table(dataset, [{ symbol: 'A.XSHG', changePercent: 1, volume: 100, amount: 1e8 }])
        })
      if (dataset === 'cn.sentiment')
        return shared(`${dataset}/${THU}`, POOLS_REFRESH_SECONDS * 1000, async () =>
          table(dataset, [{ limitUp: ++fetched.pools, limitDown: 0, broken: 0, emotionScore: 50 }]),
        )
      return table(dataset, [])
    },
  }
  const adapter: SourceAdapter = { info: () => ({ datasets: [] }) as never, open: () => source }
  const series = withIntradaySeries(adapter, { store: createIntradayStore({ now: clock.now }), live: clock }).open(
    clock,
  )
  return {
    fetched,
    /** 定时器每秒响一次（数据源现在就是这样登记的）：从现在逐秒走到这个时刻，每一响都等这一轮跑完；最后一响正好落在 time（可以不是整秒）。 */
    tickAt: async (time: number) => {
      const fire = async (at: number) => {
        await new Promise((resolve) => setImmediate(resolve))
        now = Math.max(now, at)
        await Promise.all(ticks.map((tick) => tick()))
      }
      for (let second = Math.floor(now / 1000) * 1000 + 1000; second < time; second += 1000) await fire(second)
      await fire(time)
    },
    rows: async () => {
      await new Promise((resolve) => setImmediate(resolve))
      return (await series.query!(CN_INTRADAY_SERIES.id, { date: THU }, signal)).rows
    },
  }
}

describe('盘中分钟序列对上游表的共用缓存', () => {
  it('每一行的涨停数来自这一轮新取的表，不是上一轮缓存里那张', async () => {
    const open = at(`${THU}T10:00:00`)
    // 快照每次在路上 20 到 30 秒不等（跟网络有关，这里用固定的伪随机序列）。
    const run = cachedUpstream(open, (fetch) => 20_000 + ((fetch * 7919) % 10_000))
    const minutes = 30
    for (let index = 1; index < minutes; index++) await run.tickAt(open + index * MINUTE)
    // 最后一分钟也要给够时间：缓存没过期时这一分钟的一轮每秒再问一次，直到拿到新表。
    await run.tickAt(open + (minutes - 1) * MINUTE + 59_000)
    const rows = await run.rows()
    expect(rows.map((row) => row.clock)).toHaveLength(minutes)
    // 第 n 行的涨停数应该是第 n 次真取到的：1、2、3……
    expect(rows.map((row) => row.limitUp)).toEqual(Array.from({ length: minutes }, (_, index) => index + 1))
  })

  it('定时器早响 1 毫秒（Node 的 setInterval 会）：这一分钟照样有一行', async () => {
    const open = at(`${THU}T10:00:00`)
    const run = cachedUpstream(open, () => 20_000)
    await run.tickAt(open + MINUTE)
    // 这一下离上一下只有 59 999 毫秒。
    await run.tickAt(open + 2 * MINUTE - 1)
    await run.tickAt(open + 3 * MINUTE)
    const rows = await run.rows()
    expect(rows.map((row) => row.clock)).toEqual(['10:00', '10:01', '10:02', '10:03'])
  })

  it('服务在一分钟的中间打开（第 35 秒），快照在路上的时间不跨分钟：往后每一分钟各有一行', async () => {
    const open = at(`${THU}T10:00:35`)
    const run = cachedUpstream(open, () => 20_000)
    for (let index = 1; index < 10; index++) await run.tickAt(open + index * MINUTE)
    const rows = await run.rows()
    expect(rows.map((row) => row.clock)).toEqual([
      '10:00',
      '10:01',
      '10:02',
      '10:03',
      '10:04',
      '10:05',
      '10:06',
      '10:07',
      '10:08',
      '10:09',
    ])
  })

  it('服务在第 35 秒打开、快照一次 22 秒一次 27 秒（行情时间一次落在这一分钟、一次落到下一分钟）：只缺打开后紧接着的那一分钟，之后每一分钟各有一行，没有「隔一分钟一行」', async () => {
    const open = at(`${THU}T10:00:35`)
    // 打开时这一轮留下的缓存要到 10:01:35 才过期，那时再取、27 秒后回来是 10:02:02：10:01 的数没有新表可记，不拿旧表顶，缺着。
    const run = cachedUpstream(open, (fetch) => (fetch % 2 === 0 ? 22_000 : 27_000))
    for (let index = 1; index < 10; index++) await run.tickAt(open + index * MINUTE)
    const rows = await run.rows()
    expect(rows.map((row) => row.clock)).toEqual([
      '10:00',
      '10:02',
      '10:03',
      '10:04',
      '10:05',
      '10:06',
      '10:07',
      '10:08',
      '10:09',
    ])
    // 每一行的涨停数都是新取的：不同行不是同一张表。
    expect(new Set(rows.map((row) => row.limitUp)).size).toBe(rows.length)
  })

  it('快照固定晚 25 秒回来、行情时间落到下一分钟，当日池子跟快照一起发起：之后每分钟仍各有一行', async () => {
    let now = at(`${THU}T10:00:40`)
    const ticks: (() => unknown)[] = []
    const clock: ServiceClock = {
      now: () => now,
      every: (_ms, tick: () => unknown) => {
        ticks.push(tick)
        return () => {}
      },
    }
    const shared = createTableCache(() => now)
    const arriving: { due: number; arrive: () => void }[] = []
    const table = (dataset: string, asOf: number): DatasetTable => ({
      dataset,
      asOf,
      availableAt: now,
      source: { provider: 'fake', fallback: false },
      rows: dataset === 'cn.snapshot' ? [{ symbol: 'A.XSHG', changePercent: 1, volume: 100, amount: 1e8 }] : [],
    })
    const source: ServedSource = {
      // 快照异步回来（行情时间比回来早 2 秒）；池子的时间是请求发起的那一刻。
      query: async (dataset) =>
        dataset === 'cn.snapshot'
          ? shared(
              dataset,
              LIVE_TTL,
              () =>
                new Promise<DatasetTable>((resolve) => {
                  arriving.push({ due: now + 25_000, arrive: () => resolve(table(dataset, now - 2000)) })
                }),
            )
          : shared(dataset, POOLS_REFRESH_SECONDS * 1000, async () => table(dataset, now)),
    }
    const adapter: SourceAdapter = { info: () => ({ datasets: [] }) as never, open: () => source }
    const series = withIntradaySeries(adapter, { store: createIntradayStore({ now: clock.now }), live: clock }).open(
      clock,
    )
    const flush = () => new Promise((resolve) => setImmediate(resolve))
    while (now < at(`${THU}T10:06:00`)) {
      await flush()
      now += 1000
      for (const request of arriving.filter((item) => item.due <= now)) {
        arriving.splice(arriving.indexOf(request), 1)
        request.arrive()
      }
      await flush()
      for (const tick of ticks) void tick()
    }
    const result = await series.query!(CN_INTRADAY_SERIES.id, {}, signal)
    expect(result.rows.map((row) => row.clock)).toEqual(['10:01', '10:02', '10:03', '10:04', '10:05'])
  })
})
