// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, readdir, rm, type FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BookGap, BookGapReason } from '@katanaview/market/wire/book-archive'
import type { LockProblem } from '@katanaview/market/wire/trade-archive'
import {
  BOOK_FLAG_PRECEDED_BY_GAP,
  BOOK_FLAG_SNAPSHOT_START,
  BOOK_FRAME_HEADER_LEN,
  BOOK_FRAME_MAGIC,
  decodeBookFrame,
  decodeBookFrameHeader,
  encodeBookFrame,
  type BookEventRow,
  type BookFrameHeader,
  type DecodedBookFrame,
} from './book-frames.ts'
import { appendFrames, readAt, truncateTo, withFile, writeWhole } from './file.ts'
import { dataDir, safeSegment, tmpDir, unsafeSegment } from './layout.ts'

// 本地仓库的盘口存储（#4040）：warehouse/data/books/<品种>/<UTC 日>.book.zst。
// 与 K 线、逐笔共用同一个仓库目录与写入锁；崩溃残尾在下次追加前自动截断，坏帧跳过并重写文件，绝不编造假数据填补断档。

const DAY = 86_400_000
const BOOK_EXT = '.book.zst'
const MAX_FRAME_LEVELS = 25_000

export type BookRun = {
  from: number
  to: number
}

type StoredBookFrame = {
  header: BookFrameHeader
  offset: number
  end: number
}

type DayBookFile = {
  day: number
  path: string
  goodEnd: number
  frames: StoredBookFrame[]
}

export type BooksStore = {
  readonly readOnly: boolean
  readonly lockProblem?: LockProblem
  instruments(): Promise<string[]>
  /** 已落盘的连续录制段与显式缺口，按时间升序。 */
  summary(instrument: string): Promise<{ runs: BookRun[]; gaps: BookGap[] }>
  /** 追加一批盘口事件（按 UTC 日自动切分文件）。 */
  append(input: {
    instrument: string
    decimals: number
    events: readonly BookEventRow[]
    precededByGap?: { from: number; reason: BookGapReason }
  }): Promise<void>
  /**
   * 顺序读覆盖 [from, to] 的帧，从不晚于 from 的最近一个带整本快照的起点帧开始（保证调用方可重建 from 时刻完整盘口）。
   */
  read(instrument: string, from: number, to: number, visit: (frame: DecodedBookFrame) => void): Promise<void>
  days(): Promise<{ instrument: string; day: number; bytes: number }[]>
  dropDay(instrument: string, day: number): Promise<void>
  forget(): void
  idle(): Promise<void>
}

const dayKey = (day: number) => new Date(day * DAY).toISOString().slice(0, 10)
const bookFilePath = (dir: string, instrument: string, day: number) =>
  join(dataDir(dir), 'books', safeSegment(instrument), `${dayKey(day)}${BOOK_EXT}`)

export function createBooksStore(options: {
  dir: string
  readOnly: () => boolean
  lockProblem?: () => LockProblem | undefined
  log?: (message: string, error?: unknown) => void
}): BooksStore {
  const { dir, readOnly, log } = options
  const root = join(dataDir(dir), 'books')
  let indexes = new Map<string, Promise<Map<number, DayBookFile>>>()
  let tail: Promise<unknown> = Promise.resolve()

  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = tail.then(run, run)
    tail = next.catch(() => {})
    return next
  }

  async function scanDayFile(handle: FileHandle, size: number): Promise<{ frames: StoredBookFrame[]; torn: boolean }> {
    const frames: StoredBookFrame[] = []
    let at = 0
    while (at < size) {
      const headBuf = await readAt(handle, BOOK_FRAME_HEADER_LEN, at)
      if (headBuf.length < BOOK_FRAME_HEADER_LEN) return { frames, torn: true }
      const header = decodeBookFrameHeader(headBuf)
      if (!header) {
        // 向前找下一个魔数以便只丢坏帧、保住后面的完好帧
        const rest = await readAt(handle, Math.min(size - at - 1, 2 * 1024 * 1024), at + 1)
        const next = rest.indexOf(BOOK_FRAME_MAGIC)
        if (next < 0) return { frames, torn: true }
        at = at + 1 + next
        continue
      }
      const end = at + BOOK_FRAME_HEADER_LEN + header.dataLen
      if (end > size) return { frames, torn: true }
      frames.push({ header, offset: at, end })
      at = end
    }
    return { frames, torn: false }
  }

  async function loadDay(path: string, day: number): Promise<DayBookFile | null> {
    const scanned = await withFile(path, scanDayFile)
    if (!scanned) return null
    const { frames, torn } = scanned
    if (frames.length === 0) {
      if (torn && !readOnly()) await rm(path, { force: true }).catch(() => {})
      return null
    }
    const goodEnd = frames.at(-1)!.end
    if (torn && !readOnly()) {
      log?.(`盘口文件末尾残缺，截回最后一个完整帧：${path}`)
      await truncateTo(path, goodEnd).catch(() => {})
    }
    return { day, path, goodEnd, frames }
  }

  function index(instrument: string): Promise<Map<number, DayBookFile>> {
    let found = indexes.get(instrument)
    if (!found) {
      found = (async () => {
        const folder = join(root, safeSegment(instrument))
        const map = new Map<number, DayBookFile>()
        for (const name of await readdir(folder).catch(() => [] as string[])) {
          if (!/^\d{4}-\d{2}-\d{2}\.book\.zst$/.test(name)) continue
          const day = Date.parse(name.slice(0, 10)) / DAY
          const loaded = await loadDay(join(folder, name), day)
          if (loaded) map.set(day, loaded)
        }
        return map
      })()
      indexes.set(instrument, found)
      found.catch(() => indexes.delete(instrument))
    }
    return found
  }

  return {
    get readOnly() {
      return readOnly()
    },
    get lockProblem() {
      return options.lockProblem?.()
    },
    async instruments() {
      return (await readdir(root).catch(() => [] as string[])).map(unsafeSegment)
    },
    async summary(instrument) {
      const days = [...(await index(instrument)).values()].sort((a, b) => a.day - b.day)
      const runs: BookRun[] = []
      const gaps: BookGap[] = []
      for (const file of days) {
        for (const { header } of file.frames) {
          const hasGap = (header.flags & BOOK_FLAG_PRECEDED_BY_GAP) !== 0
          const prev = runs.at(-1)
          if (hasGap) {
            const gapFrom = header.gapFrom > 0 ? header.gapFrom : (prev?.to ?? header.firstTime)
            if (header.firstTime > gapFrom) {
              gaps.push({
                from: gapFrom,
                to: header.firstTime,
                reason: header.gapReason ?? 'disconnect',
              })
            }
            runs.push({ from: header.firstTime, to: header.lastTime })
          } else if (prev) {
            prev.to = Math.max(prev.to, header.lastTime)
          } else {
            runs.push({ from: header.firstTime, to: header.lastTime })
          }
        }
      }
      return { runs, gaps }
    },
    append({ instrument, decimals, events, precededByGap }) {
      if (readOnly() || events.length === 0) return Promise.resolve()
      return serial(async () => {
        const days = await index(instrument)
        let pendingGap = precededByGap
        for (let from = 0; from < events.length;) {
          const day = Math.floor(events[from].time / DAY)
          let to = from + 1
          let levels = events[from].levels.length
          while (
            to < events.length &&
            Math.floor(events[to].time / DAY) === day &&
            levels + events[to].levels.length <= MAX_FRAME_LEVELS
          ) {
            levels += events[to].levels.length
            to++
          }
          const slice = events.slice(from, to)
          from = to
          const bytes = encodeBookFrame({ decimals, events: slice, precededByGap: pendingGap })
          pendingGap = undefined
          const header = decodeBookFrameHeader(bytes)!
          const existing = days.get(day)
          if (existing) {
            await appendFrames(existing.path, existing.goodEnd, bytes)
            const offset = existing.goodEnd
            existing.goodEnd += bytes.length
            existing.frames.push({ header, offset, end: existing.goodEnd })
          } else {
            const path = bookFilePath(dir, instrument, day)
            await mkdir(dirname(path), { recursive: true, mode: 0o700 })
            await writeWhole(tmpDir(dir), path, bytes)
            days.set(day, {
              day,
              path,
              goodEnd: bytes.length,
              frames: [{ header, offset: 0, end: bytes.length }],
            })
          }
        }
      })
    },
    async read(instrument, from, to, visit) {
      if (to < from) return
      const days = [...(await index(instrument)).values()].sort((a, b) => a.day - b.day)
      // 展平全部帧以便向前回溯到不晚于 from 的最近一个快照起点（且不能跨过缺口）
      const all: { file: DayBookFile; frame: StoredBookFrame }[] = []
      for (const file of days) {
        for (const frame of file.frames) all.push({ file, frame })
      }
      if (all.length === 0) return

      // 找到第一个 lastTime >= from 的帧
      let firstRelevant = all.findIndex(({ frame }) => frame.header.lastTime >= from)
      if (firstRelevant < 0) return
      // 从它往回找到最近一个 SNAPSHOT_START 帧（如果遇到 PRECEDED_BY_GAP 说明前面已经断档，停在断档之后）
      let startIdx = firstRelevant
      while (startIdx > 0) {
        const cur = all[startIdx].frame.header
        if ((cur.flags & BOOK_FLAG_SNAPSHOT_START) !== 0) break
        if ((cur.flags & BOOK_FLAG_PRECEDED_BY_GAP) !== 0) break
        startIdx--
      }

      // 按文件分组顺序读取并回调
      let i = startIdx
      while (i < all.length && all[i].frame.header.firstTime <= to) {
        const file = all[i].file
        const batch: StoredBookFrame[] = []
        while (i < all.length && all[i].file === file && all[i].frame.header.firstTime <= to) {
          batch.push(all[i].frame)
          i++
        }
        await withFile(file.path, async (handle) => {
          for (const item of batch) {
            const data = await readAt(handle, item.header.dataLen, item.offset + BOOK_FRAME_HEADER_LEN)
            try {
              visit(decodeBookFrame(item.header, data))
            } catch (error) {
              log?.(`盘口帧校验失败，已跳过：${file.path}`, error)
            }
          }
        })
      }
    },
    async days() {
      await tail
      const out: { instrument: string; day: number; bytes: number }[] = []
      for (const instrument of await this.instruments()) {
        for (const file of (await index(instrument)).values()) {
          out.push({ instrument, day: file.day, bytes: file.goodEnd })
        }
      }
      return out.sort((a, b) => a.day - b.day || a.instrument.localeCompare(b.instrument))
    },
    dropDay(instrument, day) {
      if (readOnly()) return Promise.resolve()
      return serial(async () => {
        const days = await index(instrument)
        const file = days.get(day)
        if (!file) return
        await rm(file.path, { force: true, maxRetries: 5 })
        days.delete(day)
      })
    },
    forget() {
      indexes = new Map()
    },
    async idle() {
      await tail
    },
  }
}
