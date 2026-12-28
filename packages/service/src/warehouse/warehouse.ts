// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { OHLCV_INTERVAL_NS, type OhlcvSchemaName, type RecordOf } from '@katanaview/market/wire/standard/records'
import { UINT64_MAX, msToNs } from '@katanaview/market/wire/standard/fixed'
import {
  FRAME_OPEN,
  concatColumns,
  columnsToRecords,
  emptyColumns,
  encodeFileHead,
  encodeFrame,
  lowerBound,
  minQtyDecimals,
  sliceColumns,
  sortedUnique,
  type OhlcvColumns,
} from './dbn.ts'
import {
  appendFrames,
  readFrame,
  scanFile,
  truncateTo,
  withFile,
  writeWhole,
  type FrameRef,
  type Scan,
} from './file.ts'
import {
  FILE_EXTENSION,
  LAYOUT_VERSION,
  dataDir,
  filePath,
  partitionRange,
  partitionsIn,
  tmpDir,
  unsafeSegment,
} from './layout.ts'
import { classifyEmpty } from './calendar.ts'
import { OUTCOME_SUFFIX, encodeOutcome, readOutcome, type FetchRecord, type RecordedOutcome } from './fetch-outcome.ts'
import { acquireLock, NoHardLinksError, type WarehouseLock } from './lock.ts'
import { createTradesStore, type TradesStore } from './trades-store.ts'

// 本地数据仓库（决策记录 0045，#1623）：行情落在数据目录下的 DBN 文件里，服务读它、写它，断网也能看已存的。
// 这里是 K 线（ohlcv-*），逐笔在 trades-store.ts（同一个目录、同一把锁），盘口以后。磁盘上的文件是唯一的真相：覆盖区间（取过哪些时间段，含「取过但没有数据」）、
// 缺口、最后一根的位置全从各帧的索引帧里读出来，内存里的只是缓存，丢了可以重建。
//
// 读分两条路：readColumns 是快路径，按帧解压后直接读成 TypedArray（列式），不给每条记录造 bigint 或对象，图表、回放、批量回补、缺口检测走它；
// read 把列换成 bigint 记录，只给对外的 request / subscribe 接口、一致性套件与账目边界。
// 写只有一个写入方（服务进程，持 warehouse/.lock）；进程内按文件路径串行。拿不到锁就是只读：读照常，写什么也不做。

/** 帧最多多少行。#1621 的 1 分钟线帧是 20,000 行，帧切多细对体积几乎没有影响（逐笔 1000 行一帧 31.77 MB、整天一帧 31.67 MB）。 */
const FRAME_ROWS = 20_000
/** 一根 K 线收盘后再等多久才当它定下来（交易所的历史接口会晚几秒落库）：同 packages/market 历史块缓存的 settleMs 默认值。 */
export const DEFAULT_SETTLE_MS = 120_000

export type Interval = { from: bigint; to: bigint }
export type Series = { schema: OhlcvSchemaName; instrument: string }
export type ListedSeries = Series & { /** 最近一个覆盖帧记的来源。 */ source: string | undefined }

export type PutInput = Series & {
  /** 数据来源编号（写进索引帧）。 */
  source: string
  /** 升序、不重复，ts_event 都在 [from, to) 里；可以为空（这段时间没有数据）。 */
  records: readonly RecordOf<OhlcvSchemaName>[]
  /** 这次请求覆盖的区间 [from, to)（纳秒）。 */
  from: bigint
  to: bigint
  /** 数量刻度的下限（品种定义的 x_qty_increment 换来的小数位数）；数据比它细时自动加细，写进索引帧，不截断。 */
  qtyDecimals?: number
  /** 暂定：最后一根可能没收完，不算覆盖，下次更新整帧换掉。from 与 to 取同一个边界。 */
  open?: boolean
  /**
   * 重取（#2787，数据体检的「批量重取」）：这段已经覆盖过也照样追加一个闭合帧，读的时候同一时间点后写的替换先写的。
   * 只追加、不改已写的帧（0045 的不变量不变）；不给就是平常的「已覆盖的不再写」。
   */
  refresh?: boolean
}

/** 一个闭合帧的索引（#2787 体检用：哪一段是什么时候、从哪个来源取的）。 */
export type StoredFrame = {
  coverFrom: bigint
  coverTo: bigint
  rows: number
  /** 取得时间（毫秒，墙钟）。 */
  fetchedAt: number
  source: string
}

export type UpdateInput = Series & {
  source: string
  /** 取 [from, to) 的记录（升序）；失败就抛，不回空数组冒充。 */
  fetch(from: bigint, to: bigint): Promise<readonly RecordOf<OhlcvSchemaName>[]>
  /** 仓库里还没有这个序列时从哪儿开始取。 */
  start?: bigint
  /**
   * 从已存的最后一个闭合覆盖的末尾接着取，但不早于它。图表请求最新一块时给这一块的开头：仓库很久没更新过（几个月没开软件）时，
   * 不为了「接着取」一口气补上整段空白，更早的空白留作缺口，由回补按块补（单次请求不会因此拖得很长）。
   */
  floor?: bigint
  qtyDecimals?: number
  settleMs?: number
}

export type UpdateResult = {
  fetched: number
  from: bigint
  to: bigint
  replacedOpen: boolean
  /** 这次更新后闭合覆盖到哪（纳秒）；它之后（到 to）是暂定的最后几根。 */
  settled: bigint
}

export type Warehouse = {
  /** 拿不到写入锁：只读。占着锁的进程退出后会接手，那时变成假。 */
  readonly readOnly: boolean
  /** 只读是因为数据目录所在的磁盘不支持硬链接、建不了写入锁（lock.ts），不是别的进程占着。 */
  readonly noHardLinks: boolean
  /**
   * 拿着写入锁做一次写：close() 等它做完才放锁，放锁以后接手的进程不会再被它盖掉。
   * 没拿着锁、或已经在关：不做，返回 undefined。仓库自己以外、写同一个数据目录又要跟着这把锁的存档走这里。
   */
  writeWhileLocked<T>(task: () => Promise<T>): Promise<T | undefined>
  /** 这个目录以前没有仓库（刚建的）：调用方据此清掉旧的历史缓存。 */
  readonly firstStart: boolean
  /** 逐笔（#1786）：同一个仓库目录与写入锁。 */
  readonly trades: TradesStore
  readColumns(query: Series & { start: bigint; end: bigint }): Promise<OhlcvColumns>
  read(query: Series & { start: bigint; end: bigint }): Promise<RecordOf<OhlcvSchemaName>[]>
  /** 取过的区间（并集，升序，不含暂定帧）。 */
  coverage(series: Series): Promise<Interval[]>
  /** 这个序列的闭合帧，按写入的先后（同一时间点读出来的是后面那帧的值）。只读索引，不解压数据。 */
  frames(series: Series): Promise<StoredFrame[]>
  isCovered(series: Series, from: bigint, to: bigint): Promise<boolean>
  put(input: PutInput): Promise<{ written: boolean }>
  update(input: UpdateInput): Promise<UpdateResult>
  /**
   * 记下这个序列一次取数的结果（#1632）：涉及的每个分区各写一份 <分区>.fetch.json，盖掉上一份（只留最近一次）。
   * 诊断记录，尽力而为：写不进去只记日志，不影响取数；只读时什么也不做。
   */
  recordFetch(series: Series, record: FetchRecord): Promise<void>
  /** 这个序列各分区最近一次取数的结果（升序；读不懂的当没有）。只读打开也能读。 */
  fetchOutcomes(series: Series): Promise<RecordedOutcome[]>
  /** 仓库里有哪些序列。 */
  list(): Promise<ListedSeries[]>
  /** 数据占的字节数（data/ 下所有文件）。 */
  usedBytes(): Promise<number>
  /**
   * 清空所有数据（设置里的「清空历史缓存」）。仓库不自动淘汰，这是用户手动的清理；以后有用户导入的数据时，这里要放过它们（索引帧里有来源）。
   * 只读时什么也不做。
   */
  clear(): Promise<void>
  close(): Promise<void>
}

export type OpenOptions = {
  /** <数据目录>/warehouse */
  dir: string
  /** 墙钟（毫秒；测试注入）。 */
  now?: () => number
  /**
   * 显式只读（体检命令用，决策记录 0046）：不建目录、不写 VERSION、不清 tmp/、不拿 .lock，读到坏帧也不重写文件；目录不存在就是空仓库。
   * 与「拿不到锁的只读」同一套读路径，区别是它从不碰磁盘上的任何东西，所以服务正开着、写着的时候也能读。
   */
  readOnly?: boolean
  /** 拿不到锁时多久再试一次（毫秒；测试注入）。 */
  takeOverMs?: number
  log?: (message: string, error?: unknown) => void
}

/** 占着锁的进程退出后多久内接手：10 秒，只读一个几十字节的文件。 */
const TAKE_OVER_MS = 10_000

export class WarehouseVersionError extends Error {
  constructor(found: string) {
    super(`warehouse layout version ${found} is not ${LAYOUT_VERSION}; refusing to open (no migration)`)
    this.name = 'WarehouseVersionError'
  }
}

export const isClosed = (frame: FrameRef) => (frame.flags & FRAME_OPEN) === 0

export function mergeIntervals(intervals: readonly Interval[]): Interval[] {
  const sorted = intervals.filter((i) => i.to > i.from).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
  const out: Interval[] = []
  for (const interval of sorted) {
    const last = out[out.length - 1]
    if (last && interval.from <= last.to) {
      if (interval.to > last.to) last.to = interval.to
    } else out.push({ ...interval })
  }
  return out
}

export const covers = (intervals: readonly Interval[], from: bigint, to: bigint) =>
  to <= from || intervals.some((i) => i.from <= from && i.to >= to)

const venueOf = (instrument: string) => instrument.slice(instrument.lastIndexOf('.') + 1)

export async function openWarehouse(options: OpenOptions): Promise<Warehouse> {
  const { dir, log } = options
  const now = options.now ?? (() => Date.now())
  const explicitReadOnly = options.readOnly === true
  if (!explicitReadOnly) await mkdir(join(dir, 'data'), { recursive: true, mode: 0o700 })

  const versionPath = join(dir, 'VERSION')
  const found = await readFile(versionPath, 'utf8').then(
    (text) => text.trim(),
    () => null,
  )
  if (found !== null && found !== LAYOUT_VERSION) throw new WarehouseVersionError(found)

  let noHardLinks = false
  /** 抢一次写入锁。磁盘不支持硬链接的，记下原因，当没拿到。 */
  const tryLock = () =>
    acquireLock(join(dir, '.lock'), (message) => log?.(message)).catch((error: unknown) => {
      if (!(error instanceof NoHardLinksError)) throw error
      noHardLinks = true
      log?.(error.message)
      return null
    })
  let lock: WarehouseLock | null = explicitReadOnly ? null : await tryLock()
  let readOnly = lock === null
  if (readOnly) {
    if (!explicitReadOnly && !noHardLinks)
      log?.(
        `仓库的写入锁被别的进程占着，这个进程只读：${join(dir, '.lock')}（确认没有别的本机服务开着的话，可以删掉这个文件）`,
      )
  } else {
    // 只有写入方清 tmp/：里面是整文件写到一半被杀留下的临时文件
    await rm(tmpDir(dir), { recursive: true, force: true })
    if (found === null) await writeFile(versionPath, `${LAYOUT_VERSION}\n`, { mode: 0o600 })
  }

  // 进程内按文件路径串行写
  const tails = new Map<string, Promise<unknown>>()
  const serial = <T>(path: string, run: () => Promise<T>): Promise<T> => {
    const next = (tails.get(path) ?? Promise.resolve()).then(run, run)
    const tail = next.catch(() => {})
    tails.set(path, tail)
    void tail.then(() => {
      if (tails.get(path) === tail) tails.delete(path)
    })
    return next
  }

  // 索引的内存缓存：按（大小，修改时间纳秒）校验，文件变了就重扫。缓存丢了或错了只是慢，不会读错数据。
  const scans = new Map<string, { size: bigint; mtimeNs: bigint; scan: Scan }>()
  async function withScan<T>(
    path: string,
    run: (handle: import('node:fs/promises').FileHandle, scan: Scan) => Promise<T>,
  ): Promise<T | null> {
    return withFile(path, async (handle, size) => {
      const info = await handle.stat({ bigint: true })
      const cached = scans.get(path)
      let scan: Scan
      if (cached && cached.size === info.size && cached.mtimeNs === info.mtimeNs) scan = cached.scan
      else {
        scan = await scanFile(handle, size)
        scans.set(path, { size: info.size, mtimeNs: info.mtimeNs, scan })
      }
      return run(handle, scan)
    })
  }

  const trades = createTradesStore({ dir, readOnly: () => readOnly, noHardLinks: () => noHardLinks, now, log })

  // 占着锁的进程退出了就接手（同一数据目录开过两个服务、先开的先关）：从此由这个进程写。
  let taking: Promise<void> | null = null
  const takeOver = async () => {
    const got = await tryLock().catch(() => null)
    if (noHardLinks) clearInterval(takeOverTimer)
    if (!got) return
    lock = got
    clearInterval(takeOverTimer)
    await rm(tmpDir(dir), { recursive: true, force: true }).catch(() => {})
    // 那个进程写过的，内存里的逐笔索引不知道：重新扫。K 线的索引按文件大小与时间校验，不用管。
    trades.forget()
    readOnly = false
    log?.(`占着仓库写入锁的进程退出了，由这个进程接着写：${dir}`)
  }
  const takeOverTimer =
    readOnly && !explicitReadOnly && !noHardLinks
      ? setInterval(() => {
          taking ??= takeOver().finally(() => (taking = null))
        }, options.takeOverMs ?? TAKE_OVER_MS)
      : undefined
  takeOverTimer?.unref()

  const seriesDir = ({ schema, instrument }: Series) => filePath(dir, schema, instrument, 'x').replace(/[^/\\]+$/, '')
  async function partitionFiles(series: Series): Promise<string[]> {
    const names = await readdir(seriesDir(series)).catch(() => [] as string[])
    return names.filter((n) => n.endsWith(FILE_EXTENSION)).sort()
  }

  const outcomePath = (series: Series, key: string) =>
    filePath(dir, series.schema, series.instrument, key).slice(0, -FILE_EXTENSION.length) + OUTCOME_SUFFIX

  async function recordFetch(series: Series, record: FetchRecord) {
    if (readOnly || record.to <= record.from) return
    const at = now()
    for (const key of partitionsIn(series.schema, record.from, record.to)) {
      const [low, high] = partitionRange(series.schema, key)
      const path = outcomePath(series, key)
      try {
        await serial(path, () =>
          writeWhole(
            tmpDir(dir),
            path,
            Buffer.from(
              encodeOutcome({
                ...record,
                at,
                from: record.from > low ? record.from : low,
                to: record.to < high ? record.to : high,
              }),
            ),
          ),
        )
      } catch (error) {
        log?.(`取数结果写不进仓库（不影响取数）：${path}`, error)
      }
    }
  }

  async function fetchOutcomes(series: Series): Promise<RecordedOutcome[]> {
    const names = (await readdir(seriesDir(series)).catch(() => [] as string[])).filter((n) =>
      n.endsWith(OUTCOME_SUFFIX),
    )
    const out: RecordedOutcome[] = []
    for (const name of names.sort()) {
      const outcome = await readOutcome(join(seriesDir(series), name))
      if (outcome) out.push({ partition: name.slice(0, -OUTCOME_SUFFIX.length), outcome })
    }
    return out
  }

  async function quarantine(path: string) {
    const target = `${path}.corrupt-${now()}`
    log?.(`仓库文件读不懂，已隔离（这段会当缺口重取）：${target}`)
    scans.delete(path)
    await rename(path, target)
  }

  /** 丢掉读不出来的帧：整个文件重写（临时文件加 rename），那些帧的覆盖区间随之变成缺口。 */
  async function dropFrames(path: string, bad: ReadonlySet<number>) {
    await serial(path, async () => {
      const kept = await withScan(path, async (handle, scan) => {
        const head = Buffer.alloc(scan.frames[0].indexOffset)
        await handle.read(head, 0, head.length, 0)
        const parts = [head]
        for (const frame of scan.frames) {
          if (bad.has(frame.indexOffset)) continue
          const bytes = Buffer.alloc(frame.end - frame.indexOffset)
          await handle.read(bytes, 0, bytes.length, frame.indexOffset)
          parts.push(bytes)
        }
        return Buffer.concat(parts)
      })
      if (kept) {
        await writeWhole(tmpDir(dir), path, kept)
        scans.delete(path)
      }
    })
  }

  async function readColumns(query: Series & { start: bigint; end: bigint }): Promise<OhlcvColumns> {
    const { schema, instrument, start, end } = query
    if (end <= start) return emptyColumns()
    const parts: OhlcvColumns[] = []
    for (const key of partitionsIn(schema, start, end)) {
      const path = filePath(dir, schema, instrument, key)
      const bad = new Set<number>()
      await withScan(path, async (handle, scan) => {
        // 中间读不懂（不是残尾）：它之前的完整帧照读，下次写之前整个文件隔离
        if (scan.state === 'corrupt') log?.(`仓库文件有读不懂的部分，只读它之前的帧：${path}`)
        for (const frame of scan.frames) {
          if (frame.rows === 0 || frame.last < start || frame.first >= end) continue
          try {
            parts.push(await readFrame(handle, schema, frame))
          } catch (error) {
            log?.(`仓库的一帧读不出来（校验不对），丢掉这一帧，对应区间会当缺口重取：${path}`, error)
            bad.add(frame.indexOffset)
          }
        }
      })
      if (bad.size && !readOnly) await dropFrames(path, bad)
    }
    if (!parts.length) return emptyColumns()
    const all = sortedUnique(concatColumns(parts))
    return sliceColumns(all, lowerBound(all.ts, start), lowerBound(all.ts, end))
  }

  async function closedIntervals(series: Series, from = 0n, to = UINT64_MAX): Promise<Interval[]> {
    const intervals: Interval[] = []
    for (const name of await partitionFiles(series)) {
      const key = name.slice(0, -FILE_EXTENSION.length)
      const [low, high] = partitionRange(series.schema, key)
      if (high <= from || low >= to) continue
      await withScan(join(seriesDir(series), name), async (_handle, scan) => {
        for (const frame of scan.frames)
          if (isClosed(frame)) intervals.push({ from: frame.coverFrom, to: frame.coverTo })
      })
    }
    return mergeIntervals(intervals)
  }

  function check(input: PutInput) {
    const { records, from, to } = input
    if (input.open ? from !== to : to <= from) throw new RangeError('bad cover')
    let previous = -1n
    for (const record of records) {
      const ts = record.hd.ts_event
      if (record.hd.instrument !== input.instrument) throw new RangeError('record belongs to another instrument')
      if (ts <= previous) throw new RangeError('records must be ascending and unique')
      if (input.open ? ts < from : ts < from || ts >= to) throw new RangeError('record outside the covered interval')
      previous = ts
    }
  }

  async function putPartition(input: PutInput, key: string, from: bigint, to: bigint, records: PutInput['records']) {
    const { schema, instrument } = input
    const path = filePath(dir, schema, instrument, key)
    return serial(path, async () => {
      let scan = await withScan(path, async (_handle, s) => s)
      if (scan?.state === 'corrupt') {
        await quarantine(path)
        scan = null
      }
      if (
        scan &&
        !input.open &&
        !input.refresh &&
        covers(
          mergeIntervals(scan.frames.filter(isClosed).map((f) => ({ from: f.coverFrom, to: f.coverTo }))),
          from,
          to,
        )
      )
        return false
      const qtyDecimals = Math.max(
        input.qtyDecimals ?? 0,
        minQtyDecimals(
          records.flatMap((r) => (r.x_buy_volume === undefined ? [r.volume] : [r.volume, r.x_buy_volume])),
        ),
      )
      const fetchedAt = msToNs(now())
      const frames: Buffer[] = []
      for (let at = 0; at === 0 || at < records.length; at += FRAME_ROWS) {
        const chunk = records.slice(at, at + FRAME_ROWS)
        const last = at + FRAME_ROWS >= records.length
        frames.push(
          encodeFrame(schema, {
            records: chunk,
            coverFrom: at === 0 ? from : chunk[0].hd.ts_event,
            coverTo: last ? to : records[at + FRAME_ROWS].hd.ts_event,
            fetchedAt,
            source: input.source,
            flags: input.open ? FRAME_OPEN : 0,
            qtyDecimals,
          }),
        )
      }
      const bytes = Buffer.concat(frames)
      if (!scan) {
        const head = encodeFileHead(schema, venueOf(instrument), instrument, records[0]?.hd.ts_event ?? from)
        await writeWhole(tmpDir(dir), path, Buffer.concat([head, bytes]))
      } else {
        // 末尾的暂定帧（上次留下的最后一根）和残尾一起截掉：新的数据会重取它们
        let base = scan.goodEnd
        for (let i = scan.frames.length - 1; i >= 0 && !isClosed(scan.frames[i]); i--) base = scan.frames[i].indexOffset
        await appendFrames(path, base, bytes)
      }
      scans.delete(path)
      return true
    })
  }

  async function put(input: PutInput): Promise<{ written: boolean }> {
    if (readOnly) return { written: false }
    check(input)
    let written = false
    const keys = partitionsIn(input.schema, input.from, input.open ? input.from + 1n : input.to)
    for (const key of keys) {
      const [low, high] = partitionRange(input.schema, key)
      const from = input.from > low ? input.from : low
      const to = input.open ? input.to : input.to < high ? input.to : high
      const records = input.records.filter((r) => r.hd.ts_event >= low && r.hd.ts_event < high)
      if (await putPartition(input, key, from, to, records)) written = true
    }
    return { written }
  }

  async function dropOpenFrames(series: Series) {
    const files = await partitionFiles(series)
    const name = files[files.length - 1]
    if (!name) return false
    const path = join(seriesDir(series), name)
    return serial(path, async () => {
      const scan = await withScan(path, async (_handle, s) => s)
      if (!scan || scan.state !== 'ok') return false
      let base = scan.goodEnd
      for (let i = scan.frames.length - 1; i >= 0 && !isClosed(scan.frames[i]); i--) base = scan.frames[i].indexOffset
      if (base === scan.goodEnd) return false
      await truncateTo(path, base)
      scans.delete(path)
      return true
    })
  }

  async function update(input: UpdateInput): Promise<UpdateResult> {
    const { schema, instrument } = input
    const closed = await closedIntervals(input)
    const last = closed.length ? closed[closed.length - 1].to : input.start
    if (last === undefined) throw new RangeError('nothing stored for this series and no start given')
    const resume = input.floor !== undefined && last < input.floor ? input.floor : last
    const interval = OHLCV_INTERVAL_NS[schema]
    const nowNs = msToNs(now())
    const settled = ((nowNs - msToNs(input.settleMs ?? DEFAULT_SETTLE_MS)) / interval) * interval
    if (nowNs <= resume) return { fetched: 0, from: resume, to: resume, replacedOpen: false, settled: resume }
    const series = { schema, instrument }
    let fetched: readonly RecordOf<OhlcvSchemaName>[]
    try {
      fetched = await input.fetch(resume, nowNs)
    } catch (error) {
      await recordFetch(series, {
        source: input.source,
        result: 'failed',
        from: resume,
        to: nowNs,
        reason: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
    // 取成功了才动文件：取失败什么都不改
    const replacedOpen = readOnly ? false : await dropOpenFrames(input)
    const byTs = new Map(fetched.map((r) => [r.hd.ts_event, r]))
    const rows = [...byTs.values()].filter((r) => r.hd.ts_event >= resume && r.hd.ts_event < nowNs)
    rows.sort((a, b) => (a.hd.ts_event < b.hd.ts_event ? -1 : 1))
    const base = { schema, instrument, source: input.source, qtyDecimals: input.qtyDecimals }
    // 闭合段一行都没取到：日历上该有数据的不记覆盖（下次接着从 resume 取），本来没有交易的才记成确认无数据
    const closedRows = rows.filter((r) => r.hd.ts_event < settled)
    if (
      settled > resume &&
      (closedRows.length > 0 || classifyEmpty(instrument, resume, settled) === 'confirmed-no-data')
    )
      await put({ ...base, records: closedRows, from: resume, to: settled })
    const open = rows.filter((r) => r.hd.ts_event >= settled)
    const boundary = settled > resume ? settled : resume
    if (open.length) await put({ ...base, records: open, from: boundary, to: boundary, open: true })
    await recordFetch(series, {
      source: input.source,
      result: rows.length > 0 ? 'rows' : classifyEmpty(instrument, resume, nowNs),
      from: resume,
      to: nowNs,
      ...(rows.length > 0 ? { rows: rows.length } : {}),
    })
    return { fetched: fetched.length, from: resume, to: nowNs, replacedOpen, settled: boundary }
  }

  async function sizeOf(path: string): Promise<number> {
    let total = 0
    for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
      const child = join(path, entry.name)
      total += entry.isDirectory() ? await sizeOf(child) : (await stat(child)).size
    }
    return total
  }

  /** writeWhileLocked 还没做完的；放锁前等它们。 */
  const writes = new Set<Promise<unknown>>()
  let closing = false

  return {
    get readOnly() {
      return readOnly
    },
    get noHardLinks() {
      return noHardLinks
    },
    async writeWhileLocked<T>(task: () => Promise<T>) {
      if (readOnly || closing) return undefined
      const run = task()
      const done = run.catch(() => {})
      writes.add(done)
      void done.then(() => writes.delete(done))
      return run
    },
    firstStart: found === null,
    trades,
    readColumns,
    async read(query) {
      return columnsToRecords(query.schema, query.instrument, await readColumns(query))
    },
    coverage: (series) => closedIntervals(series),
    async frames(series) {
      const out: StoredFrame[] = []
      for (const name of await partitionFiles(series))
        await withScan(join(seriesDir(series), name), async (_handle, scan) => {
          for (const frame of scan.frames)
            if (isClosed(frame))
              out.push({
                coverFrom: frame.coverFrom,
                coverTo: frame.coverTo,
                rows: frame.rows,
                fetchedAt: Number(frame.fetchedAt / 1_000_000n),
                source: frame.source,
              })
        })
      return out
    },
    async isCovered(series, from, to) {
      return covers(await closedIntervals(series, from, to), from, to)
    },
    put,
    update,
    recordFetch,
    fetchOutcomes,
    async list() {
      const out: ListedSeries[] = []
      for (const schema of await readdir(dataDir(dir)).catch(() => [] as string[])) {
        if (!(schema in OHLCV_INTERVAL_NS)) continue
        for (const segment of await readdir(join(dataDir(dir), schema)).catch(() => [] as string[])) {
          const series = { schema: schema as OhlcvSchemaName, instrument: unsafeSegment(segment) }
          const files = await partitionFiles(series)
          // 只有取数记录、没有数据文件的目录（第一次取就失败）不算序列
          if (files.length === 0) continue
          const latest = await withScan(
            join(seriesDir(series), files[files.length - 1]),
            async (_h, scan) => scan.frames.filter(isClosed).at(-1)?.source,
          )
          out.push({ ...series, source: latest ?? undefined })
        }
      }
      return out
    },
    usedBytes: () => sizeOf(dataDir(dir)),
    async clear() {
      if (readOnly) return
      await Promise.all(tails.values())
      await trades.idle()
      await rm(dataDir(dir), { recursive: true, force: true })
      await mkdir(dataDir(dir), { recursive: true, mode: 0o700 })
      scans.clear()
      trades.forget()
    },
    async close() {
      closing = true
      clearInterval(takeOverTimer)
      await taking
      await Promise.all(writes)
      await Promise.all(tails.values())
      await trades.idle()
      await lock?.release()
    },
  }
}
