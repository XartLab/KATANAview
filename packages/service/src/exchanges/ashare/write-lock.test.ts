// SPDX-License-Identifier: AGPL-3.0-only
// 数据目录的写权限只来自「这个进程拿着写入锁」（#2374）：每日存档（含竞价挂单）与日序列存档都问它，仓库开没开成不算数。
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import type * as Fs from 'node:fs'
import type * as FsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { openLake } from '@katanaview/data-engine'
import { createServiceHistoryCache, type ServiceHistoryCache } from '../../warehouse/service-cache.ts'
import { createDerivativesStore } from '../derivatives-store.ts'
import { createArchive } from './archive.ts'
import { AUCTION_QUEUE_PREFIX } from './auction-queue.ts'
import { createBoardIntradayStore } from './board-intraday.ts'
import { createDayBarsStore } from './day-bars.ts'
import { createSeriesStore } from './day-series.ts'

/** main、probe：接下来几次 link 到锁文件本身、换名字再试各报什么错；noEngine：当作没装数据引擎（找不到 .node 文件）。 */
const link = vi.hoisted(() => ({ main: [] as string[], probe: [] as string[], noEngine: false }))
vi.mock('node:fs', async (original) => {
  const real = await original<typeof Fs>()
  return {
    ...real,
    existsSync: (path: Fs.PathLike) => !(link.noEngine && String(path).endsWith('.node')) && real.existsSync(path),
  }
})
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>()
  return {
    ...real,
    link: async (...args: Parameters<typeof real.link>) => {
      const to = String(args[1])
      const code = to.endsWith('.lock') ? link.main.shift() : to.endsWith('.new.link') ? link.probe.shift() : undefined
      if (code) throw Object.assign(new Error(code), { code })
      return real.link(...args)
    },
  }
})

const DAY = '2026-12-28'
const LIMIT_UP = 'cn.limitUp'
const QUEUE = `${AUCTION_QUEUE_PREFIX}0925`
const table = (by: string): DatasetTable => ({
  dataset: LIMIT_UP,
  asOf: 1,
  availableAt: 1,
  source: { provider: by, fallback: false },
  rows: [],
})
const failure = (key: string, reason: string) => ({ date: DAY, key, at: 1, reason, attempts: 1 })

let folder: string
let opened: ServiceHistoryCache[]
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'write-lock-'))
  Object.assign(link, { main: [], probe: [], noEngine: false })
  opened = []
})
afterEach(async () => {
  for (const history of opened) await history.close()
  await rm(folder, { recursive: true, force: true })
})

/** 一个服务进程：历史缓存加上跟着它的写权限走的两份存档。 */
async function service(dataDir: string | undefined = folder) {
  const logs: string[] = []
  const history = createServiceHistoryCache(dataDir, (message) => logs.push(message), {
    backfill: false,
    takeOverMs: 10,
  })
  opened.push(history)
  const warehouse = await history.warehouse
  const writer = history.writeLock
  const archive = createArchive({ dataDir, writer })
  const series = createSeriesStore({ dataDir, writer })
  return {
    history,
    warehouse,
    logs,
    archive,
    series,
    save: async (by: string) => {
      await archive.write(DAY, LIMIT_UP, table(by))
      await archive.write(DAY, QUEUE, table(by))
      await series.put(DAY, 'cn.breadth', { fetchedAt: 1, table: table(by) })
    },
    seen: async () =>
      [
        await archive.read(DAY, LIMIT_UP),
        await archive.read(DAY, QUEUE),
        (await series.get(DAY, 'cn.breadth'))?.table,
      ].map((found) => found?.source.provider),
  }
}

/** 磁盘上那三份各是谁写的；没有的是 null。 */
const onDisk = async () => {
  const by = (text: string) => (JSON.parse(text) as DatasetTable).source.provider
  const root = join(folder, 'ashare')
  return [
    await readFile(join(root, 'archive', DAY, `${LIMIT_UP}.json`), 'utf8').then(by, () => null),
    await readFile(join(root, 'archive', DAY, `${QUEUE}.json`), 'utf8').then(by, () => null),
    await readFile(join(root, 'day-series', DAY, 'cn.breadth.json.gz')).then(
      (raw) => (JSON.parse(gunzipSync(raw).toString('utf8')) as { table: DatasetTable }).table.source.provider,
      () => null,
    ),
  ]
}
const all = (by: string | null) => [by, by, by]

describe('写数据目录的权限只看有没有拿着写入锁', () => {
  // 审查反例（#2374）：建锁报意外的错，仓库打不开，存档却当成能写，盖掉了持锁那个服务的文件。
  it.each([
    ['EIO', { main: ['EIO'] }],
    ['ENOTSUP、换名字再试报 EBUSY', { main: ['ENOTSUP'], probe: ['EBUSY'] }],
  ])('别的服务拿着锁，这个服务头一次建锁报 %s：写的只留在自己内存里；接过锁以后才写盘', async (_name, faults) => {
    const a = await service()
    await a.save('A')
    expect(await onDisk()).toEqual(all('A'))

    Object.assign(link, faults)
    const b = await service()
    expect([...link.main, ...link.probe]).toEqual([])
    expect(b.warehouse?.readOnly).toBe(true)
    expect(b.history.writeLock.held()).toBe(false)
    await b.save('B')
    expect(await onDisk()).toEqual(all('A'))
    expect(await b.seen()).toEqual(all('B'))
    expect(b.logs.filter((message) => message.includes('写入锁建不了'))).toHaveLength(1)

    await a.history.close()
    await expect.poll(() => b.history.writeLock.held()).toBe(true)
    await b.save('B 接手')
    expect(await onDisk()).toEqual(all('B 接手'))
    // 没锁时留在内存里的那份不再挡着新写的。
    expect(await b.seen()).toEqual(all('B 接手'))
  })

  it('没有别的服务，头一次建锁报 EIO：先只读，过一会儿拿到锁，仓库和存档都恢复写', async () => {
    link.main = ['EIO', 'EIO', 'EIO']
    const only = await service()
    expect(only.warehouse?.readOnly).toBe(true)
    await expect.poll(() => only.warehouse?.readOnly).toBe(false)
    expect(only.logs.filter((message) => message.includes('EIO'))).toHaveLength(1)
    await only.save('A')
    expect(await onDisk()).toEqual(all('A'))
    expect((await readFile(join(folder, 'warehouse', 'VERSION'), 'utf8')).trim()).not.toBe('')
  })

  it('仓库因别的原因打不开（VERSION 不认识）：拿着锁的照旧写存档，没拿着的不写', async () => {
    await mkdir(join(folder, 'warehouse'))
    await writeFile(join(folder, 'warehouse', 'VERSION'), '99\n')
    const a = await service()
    expect(a.warehouse).toBeNull()
    await a.save('A')
    expect(await onDisk()).toEqual(all('A'))
    const b = await service()
    await b.save('B')
    expect(await onDisk()).toEqual(all('A'))
    await a.history.close()
    await expect.poll(() => b.history.writeLock.held()).toBe(true)
    await b.save('B')
    expect(await onDisk()).toEqual(all('B'))
  })

  it('没装数据引擎：仓库打得开，存档照旧写', async () => {
    link.noEngine = true
    await expect((async () => openLake(join(folder, 'lake')))()).rejects.toThrow('No prebuilt data engine')
    const only = await service()
    expect(only.warehouse?.readOnly).toBe(false)
    await only.save('A')
    expect(await onDisk()).toEqual(all('A'))
  })

  it('没有数据目录：只存在自己内存里', async () => {
    const history = createServiceHistoryCache(undefined)
    opened.push(history)
    expect(await history.warehouse).toBeNull()
    const archive = createArchive({ writer: history.writeLock })
    await archive.write(DAY, LIMIT_UP, table('A'))
    expect(await archive.read(DAY, LIMIT_UP)).toEqual(table('A'))
    expect(await readdir(folder)).toEqual([])
  })

  it('没取到的记录：接过锁以后写，别的服务先前记的都留着', async () => {
    const a = await service()
    const b = await service()
    await a.series.fail(failure('cn.boards.concept', 'A 早'))
    expect(await b.series.failures()).toEqual([failure('cn.boards.concept', 'A 早')])
    // 这条在 B 读过一遍以后才有。
    await a.series.fail(failure('cn.breadth', 'A 晚'))
    await b.series.fail(failure('cn.snapshot', 'B 没锁时'))
    const kept = async () =>
      (
        JSON.parse(await readFile(join(folder, 'ashare', 'day-series', 'failures.json'), 'utf8')) as {
          reason: string
        }[]
      )
        .map((item) => item.reason)
        .toSorted()
    expect(await kept()).toEqual(['A 早', 'A 晚'])
    expect((await b.series.failures()).map((item) => item.reason).toSorted()).toEqual(['A 早', 'A 晚', 'B 没锁时'])
    await a.history.close()
    await expect.poll(() => b.history.writeLock.held()).toBe(true)
    await Promise.all([
      b.series.fail(failure('cn.fundFlow.concept', 'B')),
      b.series.clearFailure(DAY, 'cn.boards.concept'),
    ])
    expect(await kept()).toEqual(['A 晚', 'B'])
  })

  it('板块盘中快照、日线缺失表、衍生品存档统一问 history.writeLock：只读进程不写不删盘，接过锁后再写不盖旧记录（#3478）', async () => {
    const a = await service()
    const b = await service()
    const snap = (code: string) => ({
      time: 1_700_000_000_000,
      capturedAt: 1_700_000_000_000,
      rows: [{ code, name: code, changePercent: 1, netInflow: 10, turnover: 100 }],
    })

    const boardA = createBoardIntradayStore({ dataDir: folder, writer: a.history.writeLock })
    const boardB = createBoardIntradayStore({ dataDir: folder, writer: b.history.writeLock })
    const dayBarsA = createDayBarsStore({ dataDir: folder, writer: a.history.writeLock })
    const dayBarsB = createDayBarsStore({ dataDir: folder, writer: b.history.writeLock })
    const derivDir = join(folder, 'derivatives')
    const derivA = createDerivativesStore(derivDir, undefined, () => 100, a.history.writeLock)
    const derivB = createDerivativesStore(derivDir, undefined, () => 200, b.history.writeLock)

    // A 持锁写入三处存档
    await boardA.append('2026-12-25', 'concept', snap('A1'))
    await boardA.append('2026-12-28', 'concept', snap('A2'))
    await dayBarsA.markMissing('2028-01-01', 'A 休市')
    await derivA.merge('funding', 'BTCUSDT-PERP.OKX', [{ time: 1, fundingRate: 0.01 }])
    await derivA.close()

    // B 没拿锁：写、删都不动磁盘
    await boardB.append('2026-12-28', 'concept', snap('B 只读'))
    expect(await boardB.prune(1)).toEqual([])
    await dayBarsB.markMissing('2028-01-02', 'B 只读')
    await derivB.merge('funding', 'BTCUSDT-PERP.OKX', [{ time: 2, fundingRate: 0.02 }])
    await derivB.close()
    await derivB.clear()

    const boardFile = join(folder, 'ashare', 'board-intraday', '2026-12-28', 'concept.ndjson')
    expect((await readFile(boardFile, 'utf8')).trim().split('\n')).toHaveLength(1)
    expect(await readdir(join(folder, 'ashare', 'board-intraday'))).toEqual(['2026-12-25', '2026-12-28'])
    const missingFile = join(folder, 'ashare', 'day-bars', 'missing.json')
    expect(JSON.parse(await readFile(missingFile, 'utf8'))).toEqual({ '2028-01-01': 'A 休市' })
    const derivFile = join(derivDir, 'funding', 'BTCUSDT-PERP~2eOKX.json')
    expect(JSON.parse(await readFile(derivFile, 'utf8'))).toEqual([{ time: 1, fundingRate: 0.01 }])

    // A 退出后 B 接过锁：写盘生效且保留 A 先前记下的缺失表与衍生品数据
    await a.history.close()
    await expect.poll(() => b.history.writeLock.held()).toBe(true)

    await boardB.append('2026-12-28', 'concept', snap('B 接手'))
    expect((await readFile(boardFile, 'utf8')).trim().split('\n')).toHaveLength(2)
    expect(await boardB.prune(1)).toEqual(['2026-12-25'])
    expect(await readdir(join(folder, 'ashare', 'board-intraday'))).toEqual(['2026-12-28'])

    await dayBarsB.markMissing('2028-01-03', 'B 接手')
    expect(JSON.parse(await readFile(missingFile, 'utf8'))).toEqual({
      '2028-01-01': 'A 休市',
      '2028-01-03': 'B 接手',
    })

    await derivB.merge('funding', 'BTCUSDT-PERP.OKX', [{ time: 3, fundingRate: 0.03 }])
    await derivB.close()
    expect(JSON.parse(await readFile(derivFile, 'utf8'))).toEqual([
      { time: 1, fundingRate: 0.01 },
      { time: 3, fundingRate: 0.03 },
    ])
  })
})
