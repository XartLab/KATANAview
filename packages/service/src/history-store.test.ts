// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { createHistoryCache, type Bar, type HistoryChunkId, type Trade } from '@katanaview/market'
import { createDiskHistoryStore, safeSegment } from './history-store.ts'
import { createServiceHistoryCache } from './warehouse/service-cache.ts'

// 磁盘存储（#394 PR 5）：块的编码、校验、淘汰、权限，以及它接在 withHistoryCache 后面「第二次不发请求」。

const DAY = 86_400_000
const posix = process.platform !== 'win32'
let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-history-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const barId = (start: number, extra: Partial<HistoryChunkId> = {}): HistoryChunkId => ({
  source: 'binance',
  symbol: 'BTCUSDT@binance',
  dataset: 'bars',
  interval: 'M1',
  start,
  end: start + DAY,
  ...extra,
})
const tradeId = (start: number): HistoryChunkId => ({
  source: 'okx',
  symbol: 'BTCUSDT.P@okx',
  dataset: 'trades',
  interval: '-',
  start,
  end: start + 300_000,
})
const bars = (count: number, start = 0): Bar[] =>
  Array.from({ length: count }, (_, index) => ({
    time: start + index * 60_000,
    open: 1.5 + index,
    high: 3,
    low: 0.25,
    close: 2.125,
    volume: 10,
    ...(index % 2 ? { buyVolume: 4.5 } : {}),
  }))
const trades = (count: number, start = 0): Trade[] =>
  Array.from({ length: count }, (_, index) => ({
    id: index % 3 === 0 ? `长编号-${index}` : String(1_000_000 + index),
    time: start + index,
    price: 100.25,
    amount: 0.5,
    side: (['buy', 'sell', 'unknown'] as const)[index % 3],
    ...(index % 4 === 0 ? { before: { bid: 1, bidSize: 2, ask: 3, askSize: 4 } } : {}),
    ...(index % 5 === 0 ? { after: { bid: 5, bidSize: 6, ask: 7, askSize: 8 } } : {}),
  }))

async function files(dir: string): Promise<string[]> {
  const found: string[] = []
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, item.name)
    if (item.isDirectory()) found.push(...(await files(path)))
    else found.push(path)
  }
  return found.sort()
}

describe('块的存取', () => {
  it('K 线与逐笔写进去再读出来，一个字段都不差（含可选字段与非 ASCII 的成交编号）', async () => {
    const store = createDiskHistoryStore({ dir: root })
    await store.write(barId(DAY), bars(50))
    await store.write(tradeId(DAY), trades(40))
    expect(await store.read(barId(DAY))).toEqual(bars(50))
    expect(await store.read(tradeId(DAY))).toEqual(trades(40))
    expect(await store.read(barId(2 * DAY))).toBeNull()
    expect(store.usedBytes()).toBeGreaterThan(0)
  })

  it('路径只由校验过的数据源、编码过的品种和时间拼：品种里的 ../ 与分隔符进不了路径', async () => {
    expect(safeSegment('BTCUSDT.P@okx')).toBe('BTCUSDT~2eP~40okx')
    expect(safeSegment('../../etc')).not.toMatch(/[./\\]/)
    expect(safeSegment('a~b')).not.toBe(safeSegment('a~7eb'))
    const dir = join(root, 'history')
    const store = createDiskHistoryStore({ dir })
    await store.write(barId(DAY, { symbol: '../../escape' }), bars(2))
    expect((await files(dir)).every((path) => path.startsWith(dir))).toBe(true)
    expect(await readdir(root)).toEqual(['history'])
    await expect(store.write(barId(DAY, { source: '../x' }), bars(1))).rejects.toThrow('数据源 id')
    await expect(store.write(barId(DAY, { interval: '../M1' }), bars(1))).rejects.toThrow('周期')
  })

  it('目录 0700、文件 0600；没有残留的临时文件', async () => {
    const dir = join(root, 'history')
    const store = createDiskHistoryStore({ dir })
    await store.write(barId(DAY), bars(3))
    const [file] = await files(dir)
    expect(file).toMatch(/\.bin$/)
    expect((await files(dir)).filter((path) => path.endsWith('.tmp'))).toEqual([])
    if (!posix) return
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    for (let directory = dirname(file); directory.length >= dir.length; directory = dirname(directory))
      expect((await stat(directory)).mode & 0o777).toBe(0o700)
  })
})

describe('损坏的块', () => {
  const flip = async (path: string, from: number) => {
    const file = await readFile(path)
    file[file.length - from] ^= 0xff
    await writeFile(path, file)
  }

  it('改一个字节：读不出来，文件被删掉（不修补），下次重新取', async () => {
    const store = createDiskHistoryStore({ dir: root })
    await store.write(barId(DAY), bars(20))
    const [path] = await files(root)
    await flip(path, 5)
    expect(await store.read(barId(DAY))).toBeNull()
    expect(await files(root)).toEqual([])
    expect(store.usedBytes()).toBe(0)
  })

  it('格式版本不认识、头和要的块对不上、被截短：都删掉', async () => {
    const store = createDiskHistoryStore({ dir: root })
    await store.write(barId(DAY), bars(20))
    const [path] = await files(root)
    const original = await readFile(path)

    await writeFile(path, Buffer.from(original.toString('latin1').replace('"v":1', '"v":9'), 'latin1'))
    expect(await store.read(barId(DAY))).toBeNull()
    expect(await files(root)).toEqual([])

    await store.write(barId(DAY), bars(20))
    await writeFile(
      path,
      Buffer.from(original.toString('latin1').replace('BTCUSDT@binance', 'ETHUSDT@binance'), 'latin1'),
    )
    expect(await store.read(barId(DAY))).toBeNull()

    await store.write(barId(DAY), bars(20))
    await writeFile(path, original.subarray(0, original.length - 3))
    expect(await store.read(barId(DAY))).toBeNull()
    expect(await files(root)).toEqual([])
  })

  it('启动清扫：删临时文件、头坏了的和被截短的块，好的块留着并计入大小', async () => {
    const first = createDiskHistoryStore({ dir: root })
    await first.write(barId(DAY), bars(20))
    await first.write(barId(2 * DAY), bars(20))
    await first.write(barId(3 * DAY), bars(20))
    const [good, truncated, garbage] = await files(root)
    const original = await readFile(truncated)
    await writeFile(truncated, original.subarray(0, original.length - 4))
    await writeFile(garbage, 'not a chunk')
    await writeFile(`${good}.99.abcd.tmp`, 'half written')

    const second = createDiskHistoryStore({ dir: root })
    await second.ready
    expect(await files(root)).toEqual([good])
    expect(second.usedBytes()).toBe((await stat(good)).size)
    expect(await second.read(barId(DAY))).toEqual(bars(20))
  })
})

describe('上限与淘汰', () => {
  async function oneChunkBytes() {
    const probe = createDiskHistoryStore({ dir: join(root, 'probe') })
    await probe.write(barId(0), bars(200))
    return probe.usedBytes()
  }

  it('超了上限：按最近读取淘汰最久没读的，一次淘汰到 90%', async () => {
    const one = await oneChunkBytes()
    const cap = Math.floor(one * 5.5)
    const store = createDiskHistoryStore({ dir: join(root, 'real'), capBytes: cap })
    for (const day of [1, 2, 3, 4, 5]) await store.write(barId(day * DAY), bars(200))
    // 读一下 1：它不再是最久没读的，2 才是。
    expect(await store.read(barId(1 * DAY))).not.toBeNull()
    await store.write(barId(6 * DAY), bars(200))
    // 6 块超了 5.5 块的上限：淘汰到 90%（4.95 块）以内，也就是删两块，不是只删到刚好不超。
    expect(store.usedBytes()).toBeLessThanOrEqual(Math.floor(cap * 0.9))
    expect(store.usedBytes()).toBeGreaterThan(one * 3.5)
    expect(await store.read(barId(2 * DAY))).toBeNull()
    expect(await store.read(barId(3 * DAY))).toBeNull()
    for (const day of [1, 4, 5, 6]) expect(await store.read(barId(day * DAY))).not.toBeNull()
  })

  it('重启后接着按上次的读取先后淘汰（读会更新文件的修改时间）', async () => {
    const one = await oneChunkBytes()
    const dir = join(root, 'real')
    const first = createDiskHistoryStore({ dir })
    for (const day of [1, 2, 3]) await first.write(barId(day * DAY), bars(200))
    const old = new Date(Date.now() - 100_000)
    for (const path of await files(dir)) await utimes(path, old, old)
    // 把 1 读成最近的，2 成了最久没读的。
    await first.read(barId(1 * DAY))
    await new Promise((resolve) => setTimeout(resolve, 50))
    const second = createDiskHistoryStore({ dir, capBytes: Math.floor(one * 3.2) })
    await second.write(barId(4 * DAY), bars(200))
    expect(await second.read(barId(1 * DAY))).not.toBeNull()
    expect(await second.read(barId(2 * DAY))).toBeNull()
  })

  it('正在读的块不淘汰：读被卡住时写别的块超了上限，被卡住的那块（本来最久没读）留下', async () => {
    const one = await oneChunkBytes()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    let stalled = false
    const store = createDiskHistoryStore({
      dir: join(root, 'real'),
      capBytes: Math.floor(one * 2.5),
      readFile: async (path) => {
        if (stalled) await gate
        return readFile(path)
      },
    })
    await store.write(barId(1 * DAY), bars(200))
    await store.write(barId(2 * DAY), bars(200))
    stalled = true
    const reading = store.read(barId(1 * DAY))
    await new Promise((resolve) => setTimeout(resolve, 10))
    await store.write(barId(3 * DAY), bars(200))
    stalled = false
    release()
    expect(await reading).toEqual(bars(200))
    expect(await store.read(barId(2 * DAY))).toBeNull()
    expect(await store.read(barId(3 * DAY))).not.toBeNull()
  })
})

describe('设置里改上限、清空（historyCache.*）', () => {
  it('改小上限当场淘汰最久没读的；清空删掉所有块', async () => {
    const one = await (async () => {
      const probe = createDiskHistoryStore({ dir: join(root, 'probe') })
      await probe.write(barId(0), bars(200))
      return probe.usedBytes()
    })()
    const store = createDiskHistoryStore({ dir: join(root, 'real') })
    for (const day of [1, 2, 3, 4]) await store.write(barId(day * DAY), bars(200))
    await store.read(barId(1 * DAY))
    await store.setCap(Math.floor(one * 2.5))
    expect(store.capBytes()).toBe(Math.floor(one * 2.5))
    expect(store.usedBytes()).toBeLessThanOrEqual(Math.floor(one * 2.5 * 0.9))
    expect(await store.read(barId(2 * DAY))).toBeNull()
    expect(await store.read(barId(1 * DAY))).not.toBeNull()
    await store.clear()
    expect(store.usedBytes()).toBe(0)
    expect(await files(join(root, 'real'))).toEqual([])
  })

  it('上限存在数据目录里，重启还在；清空连内存里的热缓存一起清，之后的读重新向数据源取', async () => {
    const first = createServiceHistoryCache(root)
    expect(await first.control.status()).toMatchObject({ persistent: true, usedBytes: 0, capBytes: 2 * 1024 ** 3 })
    await first.control.setCap(5 * 1024 ** 3)
    if (posix) expect((await stat(join(root, 'history-cache.json'))).mode & 0o777).toBe(0o600)
    expect((await createServiceHistoryCache(root).control.status()).capBytes).toBe(5 * 1024 ** 3)

    let calls = 0
    const feed = createServiceHistoryCache(root)
    const wrapped = feed.cache.wrap(
      {
        getBars: async ({ start = 0, end = 0 }) => {
          calls += 1
          return bars(1440, DAY).filter((bar) => bar.time >= start && bar.time <= end)
        },
        subscribeBars: () => () => {},
      },
      'binance',
    )
    const request = { symbol: 'BTCUSDT@binance', interval: 'M1', start: DAY, end: 2 * DAY - 1, limit: 1440 }
    await wrapped.getBars({ ...request, signal: new AbortController().signal })
    const fetched = calls
    await wrapped.getBars({ ...request, signal: new AbortController().signal })
    expect(calls).toBe(fetched)
    expect((await feed.control.status()).usedBytes).toBeGreaterThan(0)
    expect(await feed.control.clear()).toMatchObject({ usedBytes: 0 })
    await wrapped.getBars({ ...request, signal: new AbortController().signal })
    expect(calls).toBeGreaterThan(fetched)
  })

  it('没有数据目录：只用内存，状态说不落盘，改上限不报错也不生效', async () => {
    const memory = createServiceHistoryCache(undefined)
    expect(await memory.control.setCap(1024 ** 3)).toEqual({ persistent: false, usedBytes: 0, capBytes: 0 })
  })
})

describe('接在 withHistoryCache 后面', () => {
  it('同一段读两次：新的进程（新缓存对象）第二次从磁盘来，不发请求；块里的坏字节被删掉并重取', async () => {
    const WALL = Date.UTC(2026, 9, 25)
    const calls: number[] = []
    const feed = {
      subscribeBars: () => () => {},
      async getBars({ start, end, limit }: { start?: number; end?: number; limit: number }) {
        calls.push(limit)
        const lo = Math.ceil((start ?? 0) / 60_000)
        const hi = Math.floor((end ?? WALL) / 60_000)
        const take = Math.min(limit, hi - lo + 1)
        return Array.from({ length: take }, (_, index) => {
          const minute = hi - take + 1 + index
          return { time: minute * 60_000, open: minute, high: minute, low: minute, close: minute, volume: 1 }
        })
      },
    }
    const day = Date.UTC(2026, 9, 10)
    const request = {
      symbol: 'X',
      interval: 'M1',
      start: day,
      end: day + 3_600_000,
      limit: 100,
      signal: new AbortController().signal,
    }
    const make = () =>
      createHistoryCache({ store: createDiskHistoryStore({ dir: root }), wall: () => WALL }).wrap(feed, 'fake')
    const first = await make().getBars(request)
    expect(calls.length).toBeGreaterThan(0)
    calls.length = 0
    expect(await make().getBars(request)).toEqual(first)
    expect(calls).toHaveLength(0)

    const [path] = await files(root)
    const file = await readFile(path)
    file[file.length - 2] ^= 0xff
    await writeFile(path, file)
    expect(await make().getBars(request)).toEqual(first)
    expect(calls.length).toBeGreaterThan(0)
    // 重取以后块又是好的。
    calls.length = 0
    expect(await make().getBars(request)).toEqual(first)
    expect(calls).toHaveLength(0)
  })
})
