// SPDX-License-Identifier: AGPL-3.0-only
// 全市场计算不堵主线程（#3465）。判红不看机器快慢：数事件循环走了几轮（一直排着的 setImmediate），
// 两个交易日的计算落在同一轮就是中间没让；同一天算两次就是没记住。数都是合成的。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { fakePackage, startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { createProvider, UpstreamError } from '../http.ts'
import { adjustment, buildMatrix, isNewHigh, NEW_HIGH_DAYS, type Series } from './day-bars-calc.ts'
import { createPackageSource, directoryOfSteps } from './directory.ts'
import { createDayBarsStore, createDayPackageFetcher, latestPackageDay, wantedDays, type DayRow } from './day-bars.ts'
import { createHeavyQueue, oncePerDay, type HeavyQueue } from './heavy-queue.ts'
import { ashareAdapter } from './index.ts'
import type { PackageRow } from './tdx-package.ts'

const emotionCalls: number[] = []
const highCountCalls: number[] = []
const regimeCalls: number[] = []
const moodCalls: number[] = []
const pinyinTurns: number[] = []
let turns = 0

vi.mock('@katanaview/data-engine', async (original) => {
  const real = await original<typeof import('@katanaview/data-engine')>()
  return {
    ...real,
    ashareEmotionDay: (...args: Parameters<typeof real.ashareEmotionDay>) => {
      emotionCalls.push(turns)
      return real.ashareEmotionDay(...args)
    },
  }
})

vi.mock('./day-bars-calc.ts', async (original) => {
  const real = await original<typeof import('./day-bars-calc.ts')>()
  return {
    ...real,
    newHighCount: (...args: Parameters<typeof real.newHighCount>) => {
      highCountCalls.push(args[1])
      return real.newHighCount(...args)
    },
    regimeDayAt: (...args: Parameters<typeof real.regimeDayAt>) => {
      regimeCalls.push(turns)
      return real.regimeDayAt(...args)
    },
  }
})

vi.mock('@katanaview/market/cn-mood', async (original) => {
  const real = await original<typeof import('@katanaview/market/cn-mood')>()
  return {
    ...real,
    dayMood: (...args: Parameters<typeof real.dayMood>) => {
      moodCalls.push(turns)
      return real.dayMood(...args)
    },
  }
})

vi.mock('../../pinyin.ts', async (original) => {
  const real = await original<typeof import('../../pinyin.ts')>()
  return {
    ...real,
    // 每只占住 1 ms：几百只就超过一段的时长。
    withPinyin: (...args: Parameters<typeof real.withPinyin>) => {
      spin(1)
      pinyinTurns.push(turns)
      return real.withPinyin(...args)
    },
  }
})

const NOW = Date.parse('2026-11-20T20:00:00+08:00')
const clock = { now: () => NOW, every: () => () => {} }

/** 一直排着的 setImmediate：事件循环每走一轮 turns 加一。 */
function countTurns() {
  let running = true
  const tick = () => {
    turns++
    if (running) setImmediate(tick)
  }
  setImmediate(tick)
  return () => (running = false)
}

/** 占住线程 ms 毫秒。 */
function spin(ms: number) {
  const until = performance.now() + ms
  while (performance.now() < until);
}

describe('全市场计算排成一队', () => {
  let folder: string | undefined
  let fake: FakeAshare | undefined
  afterEach(async () => {
    await fake?.close()
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {})
  })

  /** 五十只票的日线存档，与连着假上游的源。 */
  async function openArchive(days = 40) {
    folder = await mkdtemp(join(tmpdir(), 'heavy-'))
    const store = createDayBarsStore({ dataDir: folder, now: () => NOW })
    for (const date of wantedDays(latestPackageDay(NOW)).slice(0, days)) {
      const rows = Array.from({ length: 50 }, (_, i): DayRow => {
        const ref = `${600000 + i}.XSHG`
        return [ref, ref, 10, 10.5, 9.5, 10, 10, 1e6, 1e7]
      })
      await store.write({ date, rows })
    }
    fake = await startFakeAshare({ now: () => NOW })
    return ashareAdapter({ endpoints: fake.endpoints, now: () => NOW, dataDir: folder }).open(clock)
  }

  it('市场环境走势、短线情绪逐日计算之间让出事件循环；市场环境走势算过的日子不再算', { timeout: 120_000 }, async () => {
    const source = await openArchive()
    const signal = new AbortController().signal
    const stop = countTurns()
    try {
      const first = await source.query!('cn.regimeHistory', { days: 20 }, signal)
      const days = regimeCalls.length
      expect(days).toBeGreaterThanOrEqual(20)
      expect(new Set(regimeCalls).size).toBe(days)
      const second = await source.query!('cn.regimeHistory', { days: 20 }, signal)
      expect(regimeCalls).toHaveLength(days)
      expect(second.rows).toEqual(first.rows)
      await source.query!('cn.shortTerm', { days: 20 }, signal)
      expect(moodCalls.length).toBeGreaterThanOrEqual(20)
      expect(new Set(moodCalls).size).toBe(moodCalls.length)
    } finally {
      stop()
    }
  })

  it('情绪走势逐日让出，重看走势和打开明细不重算情绪与百日新高家数', { timeout: 120_000 }, async () => {
    const source = await openArchive(NEW_HIGH_DAYS)
    const before = highCountCalls.length
    const signal = new AbortController().signal
    const stop = countTurns()
    try {
      const first = await source.query!('cn.sentimentHistory', { days: 30 }, signal)
      expect(emotionCalls).toHaveLength(30)
      expect(new Set(emotionCalls).size).toBe(30)
      const second = await source.query!('cn.sentimentHistory', { days: 30 }, signal)
      const detail = await source.query!('cn.newHigh', {}, signal)
      expect(detail.rows).toHaveLength(50)
      expect(first.rows.at(-1)?.newHigh100).toBe(detail.rows.length)
      const counted = highCountCalls.slice(before)
      expect(counted).toHaveLength(30)
      expect(new Set(counted).size).toBe(30)
      expect(emotionCalls).toHaveLength(30)
      expect(second.rows).toEqual(first.rows)
    } finally {
      stop()
    }
  })

  it('品种目录逐只算拼音时中途让出（冷启动时它挡在看板前面）', async () => {
    const rows = Array.from({ length: 600 }, (_, i): PackageRow => {
      const code = String(600000 + i)
      return { venue: 'XSHG', code, name: '股', prevClose: 1, open: 1, high: 1, low: 1, close: 1, volume: 1, amount: 1 }
    })
    const stop = countTurns()
    try {
      const { instruments } = await createHeavyQueue().steps(() => directoryOfSteps(rows))
      expect(instruments).toHaveLength(600)
      expect(new Set(pinyinTurns).size).toBeGreaterThanOrEqual(3)
    } finally {
      stop()
    }
  })

  it('分步的活连着算久了中途让出；一件失败不堵住后面的', async () => {
    const queue = createHeavyQueue()
    const seen: number[] = []
    const stop = countTurns()
    try {
      const failed = queue.run(() => {
        throw new Error('boom')
      })
      const stepped = queue.steps(function* () {
        for (let step = 0; step < 4; step++) {
          seen.push(turns)
          spin(60)
          yield
        }
        return 'done'
      })
      await expect(failed).rejects.toThrow('boom')
      await expect(stepped).resolves.toBe('done')
      expect(new Set(seen).size).toBe(4)
    } finally {
      stop()
    }
  })

  it('同一份输入的同一天只算一次，换一份重算，失败的不记', async () => {
    let calls = 0
    const once = oncePerDay(
      createHeavyQueue(),
      () => null,
      (_: object, end: number) => {
        if (++calls === 1) throw new Error('boom')
        return end * 2
      },
    )
    const matrix = {}
    await expect(once(matrix, 1)).rejects.toThrow('boom')
    expect(await Promise.all([once(matrix, 1), once(matrix, 1)])).toEqual([2, 2])
    expect(calls).toBe(2)
    await once({}, 1)
    expect(calls).toBe(3)
  })
})

/** #3465 之前的百日新高判法（先摆出调整系数再扫）：新写法要逐值相同。 */
function newHighBefore(series: Series, end: number): boolean | null {
  if (end - NEW_HIGH_DAYS + 1 < 0) return null
  const factor = adjustment(series, end, NEW_HIGH_DAYS)
  let best = -Infinity
  for (let k = 1; k < NEW_HIGH_DAYS; k++) {
    if (Number.isNaN(factor[k])) return null
    best = Math.max(best, series.close[end - k]! * factor[k]!)
  }
  return series.close[end]! >= best
}

it('百日新高的新写法与旧算法逐值相同（含缺日、除权、平前高）', () => {
  let seed = 11
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const dates = Array.from({ length: 260 }, (_, at) => new Date(Date.UTC(2026, 0, 1 + at)).toISOString().slice(0, 10))
  const refs = Array.from({ length: 200 }, (_, i) => `${600000 + i}.XSHG`)
  const last = refs.map(() => 10)
  const matrix = buildMatrix(
    dates,
    dates.map((date) => ({
      date,
      rows: refs.flatMap((ref, i): DayRow[] => {
        if (random() < 0.002) return []
        // 除权那天昨收不等于上一天的收；价格只取几档，平前高很常见。
        const prev = random() < 0.01 ? last[i]! * 0.7 : last[i]!
        const close = random() < 0.001 ? 0 : Math.round(prev * [0.9, 1, 1, 1.1][Math.floor(random() * 4)]! * 100) / 100
        if (close > 0) last[i] = close
        return [[ref, ref, prev, close, prev, close, prev, 1, 1]]
      }),
    })),
  )
  const results = new Set<boolean | null>()
  for (const series of matrix.series)
    for (let end = 0; end < dates.length; end++) {
      const got = isNewHigh(series, end)
      results.add(got)
      if (got !== newHighBefore(series, end)) expect([series.ref, end, got]).toEqual([series.ref, end, !got])
    }
  expect(results.size).toBe(3)
})

it('首次下载盘后包（目录与日线存档）经分段队列让出事件循环，坏包照常记失败（#3474）', async () => {
  const ymd = '20261120'
  const zip = fakePackage(ymd)
  let broken = false
  const tdx = createProvider({
    name: 'tdx-test',
    gapMs: 0,
    fetch: async () => new Response(Buffer.from(broken ? [1, 2, 3] : zip), { status: 200 }),
  })
  const base = createHeavyQueue()
  const stepCounts: number[] = []
  const heavy: HeavyQueue = {
    run: base.run,
    steps: (job) =>
      base.steps(function* () {
        const inner = job()
        let yields = 0
        let next = inner.next()
        while (!next.done) {
          yields++
          yield
          next = inner.next()
        }
        stepCounts.push(yields)
        return next.value
      }),
  }

  const packages = createPackageSource({ tdx, heavy, now: () => NOW })
  const day = await packages.latest()
  expect(day.rows.length).toBeGreaterThan(0)

  const fetchDay = createDayPackageFetcher(tdx, undefined, heavy)
  const fetched = await fetchDay('2026-11-20')
  expect(fetched).toEqual(day.rows)
  expect(stepCounts).toHaveLength(2)
  expect(stepCounts[0]).toBeGreaterThanOrEqual(3)
  expect(stepCounts[1]).toBeGreaterThanOrEqual(3)

  broken = true
  await expect(fetchDay('2026-11-19')).rejects.toThrow(UpstreamError)
  expect(tdx.health().failures).toBe(1)
})

it('日线存档分段读出来的天数不少、次序不乱', { timeout: 60_000 }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'heavy-read-'))
  try {
    const store = createDayBarsStore({ dataDir: folder, now: () => NOW })
    const dates = wantedDays(latestPackageDay(NOW)).slice(0, 45).reverse()
    for (const date of dates) await store.write({ date, rows: [['600000.XSHG', 'a', 1, 1, 1, 1, 1, 1, 1]] })
    expect((await store.readFrom(dates[1]!)).map((file) => file.date)).toEqual(dates.slice(1))
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {})
  }
})
