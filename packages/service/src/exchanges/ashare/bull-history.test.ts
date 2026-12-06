// SPDX-License-Identifier: AGPL-3.0-only
// 历史牛股 cn.bullHistory（#2729）经连接器取：日线存档与涨停原因存档都写在临时数据目录里，上游是本机的假上游（不连外网）。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { ServedSource } from '@katanaview/market/wire/source'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { createArchive } from './archive.ts'
import { createDayBarsStore, latestPackageDay, wantedDays, type DayFile, type DayRow } from './day-bars.ts'
import { ashareAdapter } from './index.ts'

let fake: FakeAshare | undefined
let folder: string | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

const NOW = Date.parse('2026-11-20T20:00:00+08:00')
const clock: ServiceClock = { now: () => NOW, every: () => () => {} }
const signal = new AbortController().signal
const dates = wantedDays(latestPackageDay(NOW)).slice(0, 8).reverse()

const row = (ref: string, close: number, prev: number): DayRow => [
  ref,
  ref,
  prev,
  Math.max(close, prev),
  Math.min(close, prev),
  close,
  prev,
  1e6,
  1e8,
]

/** 600001 先连拉三个涨停（10 → 13.31），回落后再小涨一天；600002 一直平。 */
const CLOSES = [10, 11, 12.1, 13.31, 13, 12.5, 13, 12]
const files: DayFile[] = dates.map((date, at) => ({
  date,
  rows: [row('600001.XSHG', CLOSES[at], CLOSES[Math.max(0, at - 1)]), row('600002.XSHG', 10, 10)],
}))

/** 往临时数据目录的涨停原因存档里写 600001 在 dates[1]、dates[2] 的原因。 */
async function writeReasons(dir: string) {
  const archive = createArchive({ dataDir: dir, now: () => NOW })
  const reasons = (date: string, text: string) =>
    archive.write(date, 'cn.limitUpReasons', {
      dataset: 'cn.limitUpReasons',
      asOf: NOW,
      availableAt: NOW,
      source: { provider: 'ths', fallback: false },
      rows: [{ symbol: '600001.XSHG', name: 'A', reasons: text }],
    })
  await reasons(dates[1], 'AI+算力')
  await reasons(dates[2], '算力')
}

async function connect(withReasons: boolean): Promise<ServedSource> {
  folder = await mkdtemp(join(tmpdir(), 'bull-'))
  const store = createDayBarsStore({ dataDir: folder })
  for (const file of files) await store.write(file)
  if (withReasons) await writeReasons(folder)
  fake = await startFakeAshare({ now: () => NOW })
  return ashareAdapter({ endpoints: fake.endpoints, now: () => NOW, dataDir: folder }).open(clock)
}

describe('历史牛股 cn.bullHistory', () => {
  it('由日线存档回算：段、涨幅、段内涨停与连板（按交易所涨停价判）、题材（涨停原因存档里出现最多的）', async () => {
    const source = await connect(true)
    const table = await source.query!('cn.bullHistory', { days: '10' }, signal)
    expect(table).toMatchObject({ dataset: 'cn.bullHistory', source: { provider: 'tdx' } })
    expect(table.rows).toEqual([
      {
        rank: 1,
        symbol: '600001.XSHG',
        name: '600001.XSHG',
        board: 'main',
        st: false,
        startDate: dates[1],
        peakDate: dates[3],
        changePercent: 33.1,
        limitUps: 3,
        maxStreak: 3,
        theme: '算力',
        ongoing: false,
        archiveFrom: dates[0],
      },
      expect.objectContaining({ rank: 2, startDate: dates[6], peakDate: dates[6], changePercent: 4, theme: null }),
    ])
  })

  it('没有涨停原因存档的段，题材是 null（不问上游、不猜）', async () => {
    const source = await connect(false)
    const table = await source.query!('cn.bullHistory', { days: '10' }, signal)
    expect(table.rows.map((r) => r.theme)).toEqual([null, null])
    expect((fake?.requests ?? []).some((path) => path.includes('limit'))).toBe(false)
  })

  it('涨停原因后补进存档：段照用缓存，题材下一次查就有（#2735 评审）', async () => {
    const source = await connect(false)
    expect((await source.query!('cn.bullHistory', { days: '10' }, signal)).rows[0]?.theme).toBeNull()
    await writeReasons(folder!)
    expect((await source.query!('cn.bullHistory', { days: '10' }, signal)).rows[0]?.theme).toBe('算力')
  })

  it('PIT：回放到往日只用那天及以前，那天还在创新高的段标进行中；没存档的日子写原因', async () => {
    const source = await connect(true)
    const table = await source.query!('cn.bullHistory', { days: '10', date: dates[3] }, signal)
    expect(table.rows.map((r) => [r.startDate, r.peakDate, r.changePercent, r.ongoing])).toEqual([
      [dates[1], dates[3], 33.1, true],
    ])
    await expect(source.query!('cn.bullHistory', { days: '10', date: '2026-01-05' }, signal)).rejects.toThrow(
      /没有全市场日线存档/,
    )
    await expect(source.query!('cn.bullHistory', { days: '30' }, signal)).rejects.toMatchObject({
      code: 'invalid_request',
    })
  })
})
