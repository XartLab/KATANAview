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
import { createArchive } from './archive.ts'
import { AUCTION_QUEUE_PREFIX } from './auction-queue.ts'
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
})
