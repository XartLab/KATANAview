// SPDX-License-Identifier: AGPL-3.0-only
import { readdir, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import type { LockProblem } from '@katanaview/market/wire/trade-archive'
import { INDEX_FRAME_LEN, INDEX_PATTERN, decodeIndex, encodeFileHead } from './dbn.ts'
import { appendFrames, readAt, withFile, writeWhole } from './file.ts'
import { dataDir, filePath, tmpDir, unsafeSegment } from './layout.ts'
import {
  TRADE_EXT_HEAD,
  decodeTradeFrame,
  decodeTradeIds,
  encodeTradeFrame,
  recordCount,
  sameAsWritten,
  type TradeColumnsRaw,
  type TradeRow,
} from './trade-frames.ts'

// 仓库里的逐笔（决策记录 0045「逐笔」一节，#1786）：data/trades/<品种>/<UTC 日>.dbn.zst，一帧是一段首尾相接的成交号（trade-frames.ts）。
// 与 K 线同一个目录、同一把写入锁、同一套帧与文件原语；不同在两点：
// - 有没有缺口按成交号认：两段的号接得上才算连续，不按时间猜；
// - 可以删：按保留天数与容量上限整天删最旧的（K 线不自动删）。
// 磁盘是真相，内存里是各帧的索引（打开时扫一遍，之后随写更新）。坏帧丢掉、前后完好的留下：丢掉的能从交易所公开接口重取，对应的号随之变成缺口，哪一天丢过由 takeDamaged 告诉存档去补。

/** 一帧最多多少行：同 K 线（warehouse.ts 的 FRAME_ROWS，依据 #1621：逐笔的帧切多细对体积几乎没有影响）。 */
const FRAME_ROWS = 20_000
/** zstd 帧的魔数：文件开头是它。 */
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const DAY = 86_400_000

/** 文件头（一个 zstd 帧，RFC 8878 第 3.1.1 节）在哪儿结束：第一个索引帧就该从那儿开始。 */
function headEnd(bytes: Buffer): number {
  const flags = bytes[4]
  const single = (flags >> 5) & 1
  let at = 5 + (single ? 0 : 1) + [0, 1, 2, 4][flags & 3] + [single, 2, 4, 8][flags >> 6]
  for (let last = false; !last && at + 3 <= bytes.length;) {
    const block = bytes.readUIntLE(at, 3)
    last = (block & 1) === 1
    // 类型 1 是一个字节重复若干次，只占一个字节。
    at += 3 + (((block >> 1) & 3) === 1 ? 1 : block >> 3)
  }
  return at + (flags & 4 ? 4 : 0)
}

/** 一段首尾相接的成交：号与时间都是闭区间。 */
export type TradeRun = { firstId: number; lastId: number; from: number; to: number }

type Frame = TradeRun & {
  rows: number
  indexOffset: number
  dataOffset: number
  dataLen: number
  end: number
  qtyDecimals: number
}
type DayFile = { path: string; goodEnd: number; frames: Frame[] }

export type TradesStore = {
  readonly readOnly: boolean
  /** 只读是因为写入锁建不了（write-lock.ts）；没有就是别的进程占着。 */
  readonly lockProblem?: LockProblem
  /** 有逐笔的品种。 */
  instruments(): Promise<string[]>
  /** 连续的段，按号升序；接得上的帧已经并在一起。 */
  runs(instrument: string): Promise<TradeRun[]>
  /** 存一批首尾相接的成交（按 UTC 日分文件）；和已存的号重叠抛错，由调用方先裁好。 */
  append(input: { instrument: string; source: string; decimals: number; rows: readonly TradeRow[] }): Promise<void>
  /**
   * 按号的顺序读时间在 [from, to] 里的成交；一帧给一次（帧里可能有几行在范围外，调用方按 time 再看）。
   * 回真：有坏帧，已经丢掉，这次给的缺了它们；runs 变了，调用方要重读。
   */
  read(instrument: string, from: number, to: number, visit: (columns: TradeColumnsRaw) => void): Promise<boolean>
  /** 每个品种每天占多少字节，日期升序；排着的写完了才算。 */
  days(): Promise<{ instrument: string; day: number; bytes: number }[]>
  dropDay(instrument: string, day: number): Promise<void>
  /** 丢过坏帧、还没报过的是哪几天；取走就清掉。 */
  takeDamaged(): { instrument: string; day: number }[]
  /** 目录被整个清掉了（设置里清空本地历史）：忘掉内存里的索引。 */
  forget(): void
  /** 写完排着的。 */
  idle(): Promise<void>
}

export function mergeRuns(runs: readonly TradeRun[]): TradeRun[] {
  const out: TradeRun[] = []
  for (const run of [...runs].sort((a, b) => a.firstId - b.firstId)) {
    const last = out.at(-1)
    if (last && run.firstId <= last.lastId + 1) {
      last.lastId = Math.max(last.lastId, run.lastId)
      last.from = Math.min(last.from, run.from)
      last.to = Math.max(last.to, run.to)
    } else out.push({ firstId: run.firstId, lastId: run.lastId, from: run.from, to: run.to })
  }
  return out
}

const headOf = (instrument: string, start: number) =>
  encodeFileHead('trades', instrument.slice(instrument.lastIndexOf('.') + 1), instrument, msToNs(start))
const dayKey = (day: number) => new Date(day * DAY).toISOString().slice(0, 10)

/** 内容解不开就是 null。 */
function decoded<T>(run: () => T): T | null {
  try {
    return run()
  } catch {
    return null
  }
}

export function createTradesStore(options: {
  dir: string
  /** 现在能不能写：写入锁可能过一会儿才拿到（warehouse.ts 的接手）。 */
  readOnly: () => boolean
  lockProblem?: () => LockProblem | undefined
  now: () => number
  log?: (message: string, error?: unknown) => void
}): TradesStore {
  const { dir, readOnly, log } = options
  const root = join(dataDir(dir), 'trades')
  let indexes = new Map<string, Promise<Map<number, DayFile>>>()
  let tail: Promise<unknown> = Promise.resolve()
  /** 改文件的一律排队：追加、截断、重写、删除互不穿插。 */
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = tail.then(run, run)
    tail = next.catch(() => {})
    return next
  }

  /** 丢过坏帧的那几天。 */
  let damaged: { instrument: string; day: number }[] = []

  /** from 起（含）下一个索引帧在哪儿，没有是 -1。只在文件坏了的时候用：一天的文件几十 MB，整段读进来找。 */
  async function nextIndex(handle: FileHandle, size: number, from: number): Promise<number> {
    const found = from < size ? (await readAt(handle, size - from, from)).indexOf(INDEX_PATTERN) : -1
    return found < 0 ? -1 : from + found
  }

  /** at 处的那一帧；索引、长度、成交号有一样不是写下时的样子就是 null。 */
  async function frameAt(handle: FileHandle, size: number, at: number): Promise<Frame | null> {
    // 盘读不出来（EIO 之类）照样往外抛，这次不认，下次再读；只有读到的内容不对才算坏帧，坏帧是要删掉重取的。
    const raw = await readAt(handle, INDEX_FRAME_LEN, at)
    const index = decoded(() => decodeIndex(raw))
    if (!index) return null
    const dataOffset = at + INDEX_FRAME_LEN
    const end = dataOffset + index.dataLen + index.extLen
    if (end > size) return null
    const head = await readAt(handle, TRADE_EXT_HEAD, dataOffset + index.dataLen)
    const ids = decoded(() => (sameAsWritten(raw, head) ? decodeTradeIds(head) : null))
    if (!ids) return null
    return {
      ...ids,
      from: Number(index.first / 1_000_000n),
      to: Number(index.last / 1_000_000n),
      rows: index.rows,
      indexOffset: at,
      dataOffset,
      dataLen: index.dataLen,
      end,
      qtyDecimals: index.qtyDecimals,
    }
  }

  /** 扫出完好的帧，按文件里的次序。中间坏了的只跳过那一帧：往后找下一个索引帧接着扫。 */
  async function framesOf(handle: FileHandle, size: number): Promise<{ frames: Frame[]; broken: boolean }> {
    // 文件头坏了整个不要：连它是不是我们写的都说不准。
    if (!(await readAt(handle, 4, 0)).equals(ZSTD_MAGIC)) return { frames: [], broken: true }
    const frames: Frame[] = []
    const probe = await readAt(handle, Math.min(size, 4096), 0)
    let at = probe.indexOf(INDEX_PATTERN, 4)
    // 第一个索引帧不紧跟着文件头：前面还有一帧，它的索引坏了。
    let broken = at !== headEnd(probe)
    if (at < 0) at = await nextIndex(handle, size, 4)
    while (at >= 0 && at < size) {
      const frame = await frameAt(handle, size, at)
      if (frame) {
        frames.push(frame)
        at = frame.end
      } else {
        broken = true
        at = await nextIndex(handle, size, at + 1)
      }
    }
    return { frames, broken }
  }

  /** 整个文件重写成文件头加这几帧；一帧都不剩就删掉文件。 */
  async function rewrite(path: string, instrument: string, frames: readonly Frame[]): Promise<DayFile | null> {
    if (frames.length === 0) {
      await rm(path, { force: true, maxRetries: 5 })
      return null
    }
    const kept = [...frames].sort((a, b) => a.indexOffset - b.indexOffset)
    const parts = [headOf(instrument, kept[0].from)]
    await withFile(path, async (handle) => {
      for (const frame of kept) parts.push(await readAt(handle, frame.end - frame.indexOffset, frame.indexOffset))
    })
    await writeWhole(tmpDir(dir), path, Buffer.concat(parts))
    let at = parts[0].length
    const moved = kept.map((frame): Frame => {
      const by = at - frame.indexOffset
      at = frame.end + by
      return { ...frame, indexOffset: frame.indexOffset + by, dataOffset: frame.dataOffset + by, end: at }
    })
    return { path, goodEnd: at, frames: moved.sort((a, b) => a.firstId - b.firstId) }
  }

  async function scanDay(path: string, instrument: string, day: number): Promise<DayFile | null> {
    const found = await withFile(path, framesOf)
    if (!found) return null
    const { frames, broken } = found
    if (broken) {
      log?.(`逐笔文件有读不懂的部分，只丢那一截，重新取：${path}`)
      if (!readOnly()) {
        const file = await rewrite(path, instrument, frames)
        damaged.push({ instrument, day })
        return file
      }
    }
    if (frames.length === 0) return null
    return { path, goodEnd: frames.at(-1)!.end, frames: frames.sort((a, b) => a.firstId - b.firstId) }
  }

  function index(instrument: string): Promise<Map<number, DayFile>> {
    let found = indexes.get(instrument)
    if (!found) {
      found = (async () => {
        const folder = join(filePath(dir, 'trades', instrument, 'x'), '..')
        const days = new Map<number, DayFile>()
        for (const name of await readdir(folder).catch(() => [] as string[])) {
          if (!/^\d{4}-\d{2}-\d{2}\.dbn\.zst$/.test(name)) continue
          const day = Date.parse(name.slice(0, 10)) / DAY
          const file = await scanDay(join(folder, name), instrument, day)
          if (file) days.set(day, file)
        }
        return days
      })()
      indexes.set(instrument, found)
      found.catch(() => indexes.delete(instrument))
    }
    return found
  }

  async function instruments() {
    return (await readdir(root).catch(() => [] as string[])).map(unsafeSegment)
  }

  /** 读的时候校验不过的帧：整个文件重写、去掉它们，它们的号变成缺口等着重取。 */
  const dropFrames = (instrument: string, day: number, bad: readonly Frame[]) =>
    serial(async () => {
      const days = await index(instrument)
      const file = days.get(day)
      if (!file || !file.frames.some((frame) => bad.includes(frame))) return
      const fresh = await rewrite(
        file.path,
        instrument,
        file.frames.filter((frame) => !bad.includes(frame)),
      )
      damaged.push({ instrument, day })
      if (fresh) days.set(day, fresh)
      else days.delete(day)
    })

  return {
    get readOnly() {
      return readOnly()
    },
    get lockProblem() {
      return options.lockProblem?.()
    },
    instruments,
    async runs(instrument) {
      const runs: TradeRun[] = []
      for (const file of (await index(instrument)).values()) runs.push(...file.frames)
      return mergeRuns(runs)
    },
    append({ instrument, source, decimals, rows }) {
      if (readOnly() || rows.length === 0) return Promise.resolve()
      return serial(async () => {
        const days = await index(instrument)
        for (let from = 0; from < rows.length;) {
          const day = Math.floor(rows[from].time / DAY)
          let to = from + 1
          while (to < rows.length && to - from < FRAME_ROWS && Math.floor(rows[to].time / DAY) === day) to++
          const part = rows.slice(from, to)
          from = to
          const firstId = part[0].id - part[0].count + 1
          const lastId = part.at(-1)!.id
          const file = days.get(day)
          if (file?.frames.some((frame) => frame.firstId <= lastId && frame.lastId >= firstId))
            throw new RangeError(`这一段成交已经存过：${instrument} ${firstId}–${lastId}`)
          const bytes = encodeTradeFrame({
            instrument,
            source,
            fetchedAt: msToNs(options.now()),
            decimals,
            rows: part,
          })
          const path = file?.path ?? filePath(dir, 'trades', instrument, dayKey(day))
          let base: number
          if (file) {
            await appendFrames(path, file.goodEnd, bytes)
            base = file.goodEnd
          } else {
            const head = headOf(instrument, part[0].time)
            await writeWhole(tmpDir(dir), path, Buffer.concat([head, bytes]))
            base = head.length
          }
          const indexLen = bytes.readUInt32LE(4) + 8
          const dataLen = bytes.readUInt32LE(32)
          let low = Infinity
          let high = -Infinity
          for (const row of part) {
            low = Math.min(low, row.time)
            high = Math.max(high, row.time)
          }
          const frame: Frame = {
            firstId,
            lastId,
            from: low,
            to: high,
            rows: recordCount(part),
            indexOffset: base,
            dataOffset: base + indexLen,
            dataLen,
            end: base + bytes.length,
            qtyDecimals: decimals,
          }
          if (file) {
            file.goodEnd = frame.end
            file.frames.push(frame)
            file.frames.sort((a, b) => a.firstId - b.firstId)
          } else days.set(day, { path, goodEnd: frame.end, frames: [frame] })
        }
      })
    },
    async read(instrument, from, to, visit) {
      const days = await index(instrument)
      let broken = false
      for (const day of [...days.keys()].sort((a, b) => a - b)) {
        if ((day + 1) * DAY <= from || day * DAY > to) continue
        const file = days.get(day)
        if (!file) continue
        const wanted = file.frames.filter((frame) => frame.to >= from && frame.from <= to)
        if (wanted.length === 0) continue
        const bad: Frame[] = []
        await withFile(file.path, async (handle) => {
          for (const frame of wanted) {
            const length = frame.end - frame.dataOffset
            const bytes = await readAt(handle, length, frame.dataOffset)
            let columns: TradeColumnsRaw
            try {
              if (bytes.length !== length) throw new Error('trade frame is shorter than its index says')
              columns = decodeTradeFrame(bytes, frame)
            } catch (error) {
              log?.(`逐笔的一帧校验不过，丢掉重新取：${file.path}`, error)
              bad.push(frame)
              continue
            }
            visit(columns)
          }
        })
        if (bad.length === 0) continue
        broken = true
        if (!readOnly()) await dropFrames(instrument, day, bad)
      }
      return broken
    },
    days: () =>
      serial(async () => {
        const out: { instrument: string; day: number; bytes: number }[] = []
        for (const instrument of await instruments())
          for (const [day, file] of await index(instrument)) out.push({ instrument, day, bytes: file.goodEnd })
        return out.sort((a, b) => a.day - b.day)
      }),
    dropDay: (instrument, day) =>
      serial(async () => {
        const days = await index(instrument)
        const file = days.get(day)
        if (!file) return
        await rm(file.path, { force: true, maxRetries: 5 })
        days.delete(day)
      }),
    takeDamaged() {
      const out = damaged
      damaged = []
      return out
    },
    forget() {
      indexes = new Map()
      damaged = []
    },
    async idle() {
      await tail
    },
  }
}
