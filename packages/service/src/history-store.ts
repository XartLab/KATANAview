// SPDX-License-Identifier: AGPL-3.0-only
// 历史行情块的磁盘存储（#394 的 PR 5）：packages/market 的 withHistoryCache 的持久化一侧。只在服务进程里，数据只来自交易所公开 REST，
// 不连任何数据库。做法：
// - 一块一个文件：<目录>/<数据源>/<品种>/<bars-周期 | trades>/<段起点 UTC>.bin。路径只用校验过的数据源 id、编码过的品种和数字时间拼，
//   不拼任何原样的用户字符串（品种里除字母数字下划线连字符外的每个字节都编成 ~XX，所以不会出现 / 与 ..，也不会两个品种撞同一个名字）。
// - 文件 = 一行 JSON 头 + 换行 + 正文（归一化后的记录，二进制，gzip）。头里有格式版本、数据源、品种、数据集、周期、段、行数、正文字节数和正文 sha256。
//   读到版本不认识、头与要的块对不上、长度或校验不对、解出来的行数不对，一律删掉当没有（由缓存重取），不修补。
// - 写：先写临时文件（0600，wx）再 rename，读的一边看不到写了一半的块。目录 0700。
// - 上限（默认 2 GB）：写完超了，按最近读取从旧到新淘汰到上限的 90%；正在读的块与刚写的块不淘汰。启动时扫一遍：删临时文件、头坏了或长度不对的块。
//   （启动只查头与长度，不算 sha256：几个 GB 的校验放到启动里太慢；正文的校验在每次读的时候做。）
// - 设置里能改上限（改小了当场淘汰）、能清空（正在读写的块留着），上限存在数据目录的 history-cache.json（决策记录 0033 的后续）。
// 记录的二进制格式（版本 1，小端）：
//   K 线每行 time open high low close volume 六个 float64 + 1 字节标志（1 = 有 buyVolume）+ 可选的 buyVolume float64；
//   逐笔每行 time price amount 三个 float64 + side（0 买 1 卖 2 不明）+ 标志（1 = 有 before，2 = 有 after）+ id 的 UTF-8 字节数（≤ 255）+ id + 可选的 before、after
//   （各 bid bidSize ask askSize 四个 float64）。id 保持字符串：币安是数字、OKX 的成交编号也按字符串存，不假设是数字。

import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { chmod, mkdir, open, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import {
  createHistoryCache,
  type Bar,
  type HistoryCache,
  type HistoryChunkId,
  type HistoryStore,
  type Trade,
} from '@katanaview/market'
import {
  HISTORY_CACHE_MAX_BYTES,
  HISTORY_CACHE_MIN_BYTES,
  type HistoryCacheControl,
  type HistoryCacheStatus,
} from '@katanaview/market/wire'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

export const HISTORY_FORMAT_VERSION = 1
/** 默认上限：2 GB。这是初值，实测块大小以后再调（#394）。 */
export const DEFAULT_HISTORY_CAP_BYTES = 2 * 1024 ** 3
const EVICT_TO = 0.9
const HEADER_MAX = 2048
const EXTENSION = '.bin'

type Header = {
  v: number
  source: string
  symbol: string
  dataset: 'bars' | 'trades'
  interval: string
  start: number
  end: number
  rows: number
  bytes: number
  sha256: string
}

export type DiskHistoryStoreOptions = {
  /** 缓存目录（<数据目录>/history）。 */
  dir: string
  capBytes?: number
  log?: (message: string, error?: unknown) => void
  /** 读块文件的函数（测试注入，用来把一次读卡住）。 */
  readFile?: (path: string) => Promise<Buffer>
}

export type DiskHistoryStore = HistoryStore & {
  /** 启动清扫做完（读写都会先等它）。 */
  ready: Promise<void>
  /** 现在占多少字节（块文件的总和）。 */
  usedBytes(): number
  capBytes(): number
  /** 改上限：比现在占的小就当场按最近读取从旧到新淘汰到新上限的 90%。 */
  setCap(capBytes: number): Promise<void>
  /** 删掉所有块（正在读写的留着）。 */
  clear(): Promise<void>
}

const SOURCE_SHAPE = /^[a-z0-9-]{1,32}$/
const INTERVAL_SHAPE = /^[A-Za-z0-9]{1,16}$/

/** 品种变成文件名：保留 [A-Za-z0-9_-]，其余的每个 UTF-8 字节编成 ~XX（~ 自己也编），所以一一对应、不含路径分隔符与点。 */
export function safeSegment(text: string): string {
  const encoded = [...Buffer.from(text, 'utf8')]
    .map((byte) => {
      const char = String.fromCharCode(byte)
      return /[A-Za-z0-9_-]/.test(char) ? char : `~${byte.toString(16).padStart(2, '0')}`
    })
    .join('')
  if (encoded.length === 0 || encoded.length > 160) throw new Error('品种名不能当文件名')
  return encoded
}

const stamp = (time: number) =>
  new Date(time)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')

function chunkPath(root: string, id: HistoryChunkId): string {
  if (!SOURCE_SHAPE.test(id.source)) throw new Error(`数据源 id 不合规：${id.source}`)
  if (!Number.isSafeInteger(id.start) || !Number.isSafeInteger(id.end) || id.start < 0 || id.end <= id.start)
    throw new Error('块的时间段不合规')
  let kind = 'trades'
  if (id.dataset === 'bars') {
    if (!INTERVAL_SHAPE.test(id.interval)) throw new Error(`周期不合规：${id.interval}`)
    kind = `bars-${id.interval}`
  }
  return join(root, id.source, safeSegment(id.symbol), kind, `${stamp(id.start)}${EXTENSION}`)
}

// ---- 记录的编码 ----

const SIDES = ['buy', 'sell', 'unknown'] as const

function encodeBars(rows: readonly Bar[]): Buffer {
  const out = Buffer.allocUnsafe(rows.length * 57)
  let at = 0
  for (const bar of rows) {
    for (const value of [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume]) {
      out.writeDoubleLE(value, at)
      at += 8
    }
    if (bar.buyVolume === undefined) out.writeUInt8(0, at++)
    else {
      out.writeUInt8(1, at++)
      out.writeDoubleLE(bar.buyVolume, at)
      at += 8
    }
  }
  return out.subarray(0, at)
}

function decodeBars(body: Buffer, rows: number): Bar[] | null {
  const bars: Bar[] = []
  let at = 0
  try {
    for (let index = 0; index < rows; index += 1) {
      const [time, open, high, low, close, volume] = [0, 1, 2, 3, 4, 5].map((n) => body.readDoubleLE(at + n * 8))
      at += 48
      const flag = body.readUInt8(at++)
      if (flag > 1) return null
      const bar: Bar = { time, open, high, low, close, volume }
      if (flag === 1) {
        bar.buyVolume = body.readDoubleLE(at)
        at += 8
      }
      bars.push(bar)
    }
  } catch {
    return null
  }
  return at === body.length ? bars : null
}

const writeQuote = (out: Buffer, at: number, quote: NonNullable<Trade['before']>) => {
  for (const value of [quote.bid, quote.bidSize, quote.ask, quote.askSize]) {
    out.writeDoubleLE(value, at)
    at += 8
  }
  return at
}

function encodeTrades(rows: readonly Trade[]): Buffer {
  const ids = rows.map((trade) => Buffer.from(trade.id, 'utf8'))
  if (ids.some((id) => id.length > 255)) throw new Error('成交编号太长，存不了')
  const out = Buffer.allocUnsafe(rows.reduce((sum, _trade, index) => sum + 27 + ids[index].length + 64, 0))
  let at = 0
  rows.forEach((trade, index) => {
    for (const value of [trade.time, trade.price, trade.amount]) {
      out.writeDoubleLE(value, at)
      at += 8
    }
    out.writeUInt8(SIDES.indexOf(trade.side), at++)
    out.writeUInt8((trade.before ? 1 : 0) | (trade.after ? 2 : 0), at++)
    out.writeUInt8(ids[index].length, at++)
    at += ids[index].copy(out, at)
    if (trade.before) at = writeQuote(out, at, trade.before)
    if (trade.after) at = writeQuote(out, at, trade.after)
  })
  return out.subarray(0, at)
}

function decodeTrades(body: Buffer, rows: number): Trade[] | null {
  const trades: Trade[] = []
  let at = 0
  const quote = () => {
    const [bid, bidSize, ask, askSize] = [0, 1, 2, 3].map((n) => body.readDoubleLE(at + n * 8))
    at += 32
    return { bid, bidSize, ask, askSize }
  }
  try {
    for (let index = 0; index < rows; index += 1) {
      const [time, price, amount] = [0, 1, 2].map((n) => body.readDoubleLE(at + n * 8))
      at += 24
      const side = SIDES[body.readUInt8(at++)]
      const flags = body.readUInt8(at++)
      const length = body.readUInt8(at++)
      if (!side || flags > 3 || at + length > body.length) return null
      const id = body.toString('utf8', at, at + length)
      at += length
      const trade: Trade = { id, time, price, amount, side }
      if (flags & 1) trade.before = quote()
      if (flags & 2) trade.after = quote()
      trades.push(trade)
    }
  } catch {
    return null
  }
  return at === body.length ? trades : null
}

// ---- 文件 ----

function parseHeader(file: Buffer): { header: Header; body: Buffer } | null {
  const newline = file.indexOf(10, 0)
  if (newline < 0 || newline > HEADER_MAX) return null
  try {
    const header = JSON.parse(file.toString('utf8', 0, newline)) as Partial<Header>
    if (
      header.v !== HISTORY_FORMAT_VERSION ||
      typeof header.source !== 'string' ||
      typeof header.symbol !== 'string' ||
      (header.dataset !== 'bars' && header.dataset !== 'trades') ||
      typeof header.interval !== 'string' ||
      !Number.isSafeInteger(header.start) ||
      !Number.isSafeInteger(header.end) ||
      !Number.isSafeInteger(header.rows) ||
      !Number.isSafeInteger(header.bytes) ||
      typeof header.sha256 !== 'string'
    )
      return null
    return { header: header as Header, body: file.subarray(newline + 1) }
  } catch {
    return null
  }
}

const sameChunk = (header: Header, id: HistoryChunkId) =>
  header.source === id.source &&
  header.symbol === id.symbol &&
  header.dataset === id.dataset &&
  header.interval === id.interval &&
  header.start === id.start &&
  header.end === id.end

export function createDiskHistoryStore(options: DiskHistoryStoreOptions): DiskHistoryStore {
  const { dir, log } = options
  let cap = options.capBytes ?? DEFAULT_HISTORY_CAP_BYTES
  const readChunk = options.readFile ?? ((path: string) => readFile(path))
  /** 块文件 → 大小与最近读取时间。 */
  const entries = new Map<string, { size: number; used: number }>()
  let total = 0
  let lastUsed = 0
  const pinned = new Map<string, number>()

  const touch = () => (lastUsed = Math.max(lastUsed + 1, Date.now()))
  const forget = (path: string) => {
    const entry = entries.get(path)
    if (entry) total -= entry.size
    entries.delete(path)
  }
  const pin = (path: string) => pinned.set(path, (pinned.get(path) ?? 0) + 1)
  const unpin = (path: string) => {
    const left = (pinned.get(path) ?? 1) - 1
    if (left > 0) pinned.set(path, left)
    else pinned.delete(path)
  }
  const drop = async (path: string) => {
    forget(path)
    await rm(path, { force: true }).catch(() => {})
  }

  /** 启动清扫：删临时文件与头坏了、长度不对的块，其余登记进淘汰表（最近读取先用文件的修改时间）。 */
  async function sweep(directory: string): Promise<void> {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, item.name)
      if (item.isDirectory()) {
        await sweep(path)
        continue
      }
      if (!item.isFile()) continue
      if (item.name.endsWith('.tmp')) {
        await rm(path, { force: true })
        continue
      }
      if (!item.name.endsWith(EXTENSION)) continue
      const info = await stat(path)
      const handle = await open(path, 'r')
      let head: Buffer
      try {
        head = Buffer.alloc(Math.min(info.size, HEADER_MAX + 1))
        await handle.read(head, 0, head.length, 0)
      } finally {
        await handle.close()
      }
      const parsed = parseHeader(head)
      const headerLength = head.indexOf(10)
      if (!parsed || info.size !== headerLength + 1 + parsed.header.bytes) {
        await rm(path, { force: true })
        continue
      }
      entries.set(path, { size: info.size, used: info.mtimeMs })
      total += info.size
      lastUsed = Math.max(lastUsed, info.mtimeMs)
    }
  }

  const ready = (async () => {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await chmod(dir, 0o700).catch(() => {})
    await sweep(dir)
  })()
  // 清扫失败不拖垮服务：读写会等到它、拿到同一个错，由缓存记日志后改从数据源取。
  ready.catch((error: unknown) => log?.('历史缓存目录启动清扫失败', error))

  /** 超了上限：按最近读取从旧到新删到上限的 90%；正在读的、刚写的不删。 */
  async function evict(keep: string): Promise<void> {
    if (total <= cap) return
    const target = Math.floor(cap * EVICT_TO)
    const oldest = [...entries].sort((a, b) => a[1].used - b[1].used)
    for (const [path] of oldest) {
      if (total <= target) break
      if (path === keep || pinned.has(path)) continue
      await drop(path)
    }
  }

  return {
    ready,
    usedBytes: () => total,
    capBytes: () => cap,

    async setCap(capBytes) {
      cap = capBytes
      await ready
      await evict('')
    },

    async clear() {
      await ready
      for (const path of entries.keys()) if (!pinned.has(path)) await drop(path)
    },

    async read(id) {
      await ready
      const path = chunkPath(dir, id)
      pin(path)
      try {
        let file: Buffer
        try {
          file = await readChunk(path)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            forget(path)
            return null
          }
          throw error
        }
        const parsed = parseHeader(file)
        if (!parsed || !sameChunk(parsed.header, id) || parsed.body.length !== parsed.header.bytes) {
          await drop(path)
          return null
        }
        if (createHash('sha256').update(parsed.body).digest('hex') !== parsed.header.sha256) {
          log?.(`历史缓存的块校验不对，已删掉重取：${path}`)
          await drop(path)
          return null
        }
        let rows: Bar[] | Trade[] | null = null
        try {
          const raw = await gunzipAsync(parsed.body)
          rows = id.dataset === 'bars' ? decodeBars(raw, parsed.header.rows) : decodeTrades(raw, parsed.header.rows)
        } catch {
          rows = null
        }
        if (!rows) {
          await drop(path)
          return null
        }
        const used = touch()
        const entry = entries.get(path)
        if (entry) entry.used = used
        else {
          entries.set(path, { size: file.length, used })
          total += file.length
        }
        // 重启后接着按这次读的先后淘汰：把修改时间也拨到现在（尽力而为）。
        void utimes(path, new Date(), new Date()).catch(() => {})
        return rows
      } finally {
        unpin(path)
      }
    },

    async write(id, rows) {
      await ready
      const path = chunkPath(dir, id)
      const raw = id.dataset === 'bars' ? encodeBars(rows as readonly Bar[]) : encodeTrades(rows as readonly Trade[])
      const body = await gzipAsync(raw)
      const header: Header = {
        v: HISTORY_FORMAT_VERSION,
        source: id.source,
        symbol: id.symbol,
        dataset: id.dataset,
        interval: id.interval,
        start: id.start,
        end: id.end,
        rows: rows.length,
        bytes: body.length,
        sha256: createHash('sha256').update(body).digest('hex'),
      }
      const file = Buffer.concat([Buffer.from(`${JSON.stringify(header)}\n`, 'utf8'), body])
      pin(path)
      try {
        await mkdir(dirname(path), { recursive: true, mode: 0o700 })
        const temporary = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
        try {
          await writeFile(temporary, file, { mode: 0o600, flag: 'wx' })
          await rename(temporary, path)
        } catch (error) {
          await rm(temporary, { force: true }).catch(() => {})
          throw error
        }
        forget(path)
        entries.set(path, { size: file.length, used: touch() })
        total += file.length
        await evict(path)
      } finally {
        unpin(path)
      }
    },
  }
}

/** 上限存在数据目录的这个文件里（{ capBytes }），没有或读不懂就用默认值。 */
const SETTINGS_FILE = 'history-cache.json'

function savedCap(dataDir: string): number {
  try {
    const value = (JSON.parse(readFileSync(join(dataDir, SETTINGS_FILE), 'utf8')) as { capBytes?: unknown }).capBytes
    return typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= HISTORY_CACHE_MIN_BYTES &&
      value <= HISTORY_CACHE_MAX_BYTES
      ? value
      : DEFAULT_HISTORY_CAP_BYTES
  } catch {
    return DEFAULT_HISTORY_CAP_BYTES
  }
}

async function saveCap(dataDir: string, capBytes: number): Promise<void> {
  const path = join(dataDir, SETTINGS_FILE)
  const temporary = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify({ capBytes })}\n`, { mode: 0o600, flag: 'wx' })
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/**
 * 服务进程里的历史缓存：给了数据目录就把块存在 <数据目录>/history/（和交易模块共用同一个数据目录，不另开一个），
 * 没给就只用内存（行为同样正确，只是重启后重取）。外壳的 child.ts 与开发入口 dev/run.ts 各造一份，交给两个交易所的适配器共用；
 * control 给设置里的「历史缓存」（historyCache.* 这几个 op）。
 */
export function createServiceHistoryCache(
  dataDir: string | undefined,
  log?: (message: string, error?: unknown) => void,
): { cache: HistoryCache; control: HistoryCacheControl } {
  const store = dataDir
    ? createDiskHistoryStore({ dir: join(dataDir, 'history'), capBytes: savedCap(dataDir), log })
    : undefined
  const cache = createHistoryCache({ ...(store ? { store } : {}), log })
  const status = async (): Promise<HistoryCacheStatus> => {
    if (!store) return { persistent: false, usedBytes: 0, capBytes: 0 }
    await store.ready
    return { persistent: true, usedBytes: store.usedBytes(), capBytes: store.capBytes() }
  }
  return {
    cache,
    control: {
      status,
      async setCap(capBytes) {
        if (dataDir && store) {
          await saveCap(dataDir, capBytes)
          await store.setCap(capBytes)
        }
        return status()
      },
      async clear() {
        cache.clearMemory()
        await store?.clear()
        return status()
      },
    },
  }
}
