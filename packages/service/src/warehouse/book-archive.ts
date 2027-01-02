// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthLevel, DepthSnapshot } from '@katanaview/market/wire/datafeed'
import type {
  BookArchiveInput,
  BookArchiveItem,
  BookArchiveStatus,
  BookCoverage,
  BookGap,
  BookGapReason,
} from '@katanaview/market/wire/book-archive'
import type { Text } from '@katanaview/market/wire/message'
import {
  BOOK_EVENT_GAP_BOUNDARY,
  BOOK_EVENT_SNAPSHOT,
  type BookEventRow,
  type BookLevelRow,
  type DecodedBookFrame,
} from './book-frames.ts'
import type { BookSettings, BookSettingsData } from './book-settings.ts'
import type { BookRun, BooksStore } from './books-store.ts'

// 盘口存档（#4040）：服务开着时把选中的永续盘口持续录进本地仓库（books-store.ts）。
// - 断线、序号跳号、校验失败、重启都显式记成缺口，绝不跨缺口拿旧盘口伪造连续性。
// - 每隔 KEYFRAME_MS 写一次完整快照帧，回放与热力查询任意时刻都能快速重建盘口而不必从当天 0 点重放。
// - 按保留天数与磁盘上限整天删最旧的（不删今天正在录的）。

const DAY = 86_400_000
/** 多久强制落盘一次（被强杀时最多丢这段内存缓冲）。 */
export const BOOK_FLUSH_MS = 30_000
/** 缓冲攒到多少档位变更即落盘。 */
const BOOK_FLUSH_LEVELS = 20_000
/** 每隔多久插入一次完整快照关键帧，便于随机回放定位。 */
export const BOOK_KEYFRAME_MS = 60_000
/** 多久巡检一次落盘与容量清理。 */
const TIDY_MS = 15_000
/** 只读（另一进程持写锁）时等待接手的轮询间隔。 */
const TAKE_OVER_MS = 10_000

export type BookPortEvent =
  | { kind: 'book'; time: number; seq: number; snapshot: boolean; levels: BookLevelRow[] }
  | { kind: 'gap'; time: number; reason: BookGapReason }

export type BookArchivePort = {
  source: string
  describe(instrument: string): Promise<{ decimals: number } | { refused: Text }>
  subscribe(
    instrument: string,
    decimals: number,
    depthLimit: number,
    onEvent: (event: BookPortEvent) => void,
  ): () => void
}

/** 回放与「墙的一生」读取的标准盘口事件流（带显式缺口边界）。 */
export type RecordedBookEvent =
  | { kind: 'book'; time: number; seq: number; snapshot: boolean; bids: DepthLevel[]; asks: DepthLevel[] }
  | { kind: 'gap'; from: number; to: number; reason: BookGapReason }

export type DepthHistoryQuery = {
  instrument: string
  start: number
  end: number
  step: number
  group?: number
  depth?: number
}

export type BookArchive = {
  attach(port: BookArchivePort): void
  coverage(instrument: string, start: number, end: number): Promise<BookCoverage | null>
  /** 按 [start, end] 顺序返回重建后的事件流（首条在连续段内自带完整快照，缺口处显式返回 gap 事件）。 */
  events(
    instrument: string,
    start: number,
    end: number,
  ): Promise<{ coverage: BookCoverage; events: RecordedBookEvent[] } | null>
  /** 按步长抽样 [start, end] 内的盘口快照；未录制区间与显式缺口区间跳过，不编造假盘口。 */
  depthHistory(query: DepthHistoryQuery): Promise<DepthSnapshot[]>
  status(): Promise<BookArchiveStatus>
  set(input: BookArchiveInput): Promise<BookArchiveStatus>
  clear(wipe: () => Promise<void>): Promise<void>
  close(): Promise<void>
}

type BufferedBatch = {
  decimals: number
  events: BookEventRow[]
  precededByGap?: { from: number; reason: BookGapReason }
}

type BookTape = {
  instrument: string
  decimals: number
  depthLimit: number
  stop: () => void
  /** 当前内存维护的实盘盘口（priceFixed -> sizeScaled），用于生成定期关键帧。 */
  bids: Map<number, number>
  asks: Map<number, number>
  hasBook: boolean
  lastTime: number
  lastKeyframeAt: number
  /** 待写入下一帧的缺口标记（断线、跳号、重启后置位，收到下一帧快照后清除）。 */
  pendingGap: { from: number; reason: BookGapReason } | null
  /** 尚未落盘的事件批（按缺口拆段，便于立刻可读且落盘保留精确缺口）。 */
  pending: BufferedBatch[]
  pendingLevels: number
  writing: BufferedBatch[]
  lastFlushedAt: number
  recording: boolean
  refused: boolean
  error: Text | null
  ready: boolean
}

const newTape = (instrument: string, depthLimit: number): BookTape => ({
  instrument,
  decimals: 0,
  depthLimit,
  stop: () => {},
  bids: new Map(),
  asks: new Map(),
  hasBook: false,
  lastTime: 0,
  lastKeyframeAt: 0,
  pendingGap: null,
  pending: [],
  pendingLevels: 0,
  writing: [],
  lastFlushedAt: 0,
  recording: false,
  refused: false,
  error: null,
  ready: false,
})

function trimSide(map: Map<number, number>, side: 0 | 1, limit: number): BookLevelRow[] {
  const entries = [...map.entries()].sort((a, b) => (side === 0 ? b[0] - a[0] : a[0] - b[0])).slice(0, limit)
  return entries.map(([priceFixed, sizeScaled]) => ({ priceFixed, sizeScaled, side }))
}

function applyLevelsToMap(
  bids: Map<number, number>,
  asks: Map<number, number>,
  snapshot: boolean,
  levels: readonly BookLevelRow[],
) {
  if (snapshot) {
    bids.clear()
    asks.clear()
  }
  for (const row of levels) {
    const map = row.side === 0 ? bids : asks
    if (row.sizeScaled === 0) map.delete(row.priceFixed)
    else map.set(row.priceFixed, row.sizeScaled)
  }
}

function snapshotFromMaps(
  bids: Map<number, number>,
  asks: Map<number, number>,
  decimals: number,
  time: number,
  group: number | undefined,
  depth: number,
): DepthSnapshot {
  const unit = 10 ** decimals
  const build = (map: Map<number, number>, desc: boolean): DepthLevel[] => {
    if (group && group > 0) {
      const grouped = new Map<number, number>()
      for (const [pxFixed, szScaled] of map) {
        if (szScaled <= 0) continue
        const px = pxFixed / 1e9
        const bucket = desc ? Math.floor(px / group) * group : Math.ceil(px / group) * group
        const key = Number(bucket.toPrecision(12))
        grouped.set(key, (grouped.get(key) ?? 0) + szScaled / unit)
      }
      return [...grouped.entries()]
        .sort((a, b) => (desc ? b[0] - a[0] : a[0] - b[0]))
        .slice(0, depth)
        .map(([price, amount]) => ({ price, amount }))
    }
    return [...map.entries()]
      .filter(([, sz]) => sz > 0)
      .sort((a, b) => (desc ? b[0] - a[0] : a[0] - b[0]))
      .slice(0, depth)
      .map(([pxFixed, szScaled]) => ({ price: pxFixed / 1e9, amount: szScaled / unit }))
  }
  return { time, bids: build(bids, true), asks: build(asks, false) }
}

function mergeRunsAndGaps(
  stored: { runs: BookRun[]; gaps: BookGap[] },
  extra: readonly BufferedBatch[],
): { runs: BookRun[]; gaps: BookGap[] } {
  const runs = stored.runs.map((r) => ({ ...r }))
  const gaps = stored.gaps.map((g) => ({ ...g }))
  for (const batch of extra) {
    if (batch.events.length === 0) continue
    const first = batch.events[0].time
    const last = batch.events.at(-1)!.time
    const prev = runs.at(-1)
    if (batch.precededByGap) {
      const from = batch.precededByGap.from > 0 ? batch.precededByGap.from : (prev?.to ?? first)
      if (first > from) gaps.push({ from, to: first, reason: batch.precededByGap.reason })
      runs.push({ from: first, to: last })
    } else if (prev) {
      prev.to = Math.max(prev.to, last)
    } else {
      runs.push({ from: first, to: last })
    }
  }
  return { runs, gaps }
}

/** 选出按天数与容量上限需要删除的旧文件；不删今天（today）正在录的。 */
export function expiredBookFiles(
  files: readonly { instrument: string; day: number; bytes: number }[],
  settings: Pick<BookSettingsData, 'days' | 'capBytes'>,
  today: number,
): { instrument: string; day: number; bytes: number }[] {
  const oldestAllowed = today - settings.days + 1
  const drop: { instrument: string; day: number; bytes: number }[] = []
  const keep: { instrument: string; day: number; bytes: number }[] = []
  for (const file of files) {
    if (file.day < oldestAllowed && file.day < today) drop.push(file)
    else keep.push(file)
  }
  let used = keep.reduce((sum, f) => sum + f.bytes, 0)
  // keep 已按 day 升序，超容量时先删最旧的非当日文件
  for (const file of keep) {
    if (used <= settings.capBytes) break
    if (file.day >= today) continue
    drop.push(file)
    used -= file.bytes
  }
  return drop
}

export type BookArchiveOptions = {
  store: BooksStore
  settings: BookSettings
  now?: () => number
  flushMs?: number
  keyframeMs?: number
  log?: (message: string, error?: unknown) => void
}

export function createBookArchive(options: BookArchiveOptions): BookArchive {
  const { store, settings, log } = options
  const now = options.now ?? (() => Date.now())
  const flushMs = options.flushMs ?? BOOK_FLUSH_MS
  const keyframeMs = options.keyframeMs ?? BOOK_KEYFRAME_MS

  let port: BookArchivePort | null = null
  let closed = false
  let wiping = false
  const tapes = new Map<string, BookTape>()
  const flushes = new Map<string, Promise<void>>()

  function pushToPending(tape: BookTape, ev: BookEventRow) {
    const gap = tape.pendingGap
    if (gap) {
      tape.pendingGap = null
      tape.pending.push({ decimals: tape.decimals, events: [ev], precededByGap: gap })
    } else {
      const last = tape.pending.at(-1)
      if (last && last.decimals === tape.decimals && !ev.snapshot) {
        last.events.push(ev)
      } else {
        tape.pending.push({ decimals: tape.decimals, events: [ev] })
      }
    }
    tape.pendingLevels += ev.levels.length
  }

  function flushTape(tape: BookTape): Promise<void> {
    if (wiping || store.readOnly || tape.pending.length === 0) return flushes.get(tape.instrument) ?? Promise.resolve()
    const prev = flushes.get(tape.instrument) ?? Promise.resolve()
    const run = prev.then(async () => {
      if (wiping || store.readOnly || tape.pending.length === 0) return
      const batches = tape.pending
      tape.pending = []
      tape.pendingLevels = 0
      tape.writing = batches
      try {
        for (const batch of batches) {
          await store.append({
            instrument: tape.instrument,
            decimals: batch.decimals,
            events: batch.events,
            precededByGap: batch.precededByGap,
          })
        }
        tape.lastFlushedAt = now()
      } catch (error) {
        log?.(`盘口落盘失败：${tape.instrument}`, error)
        // 放回队首等待重试，不丢数据
        tape.pending = [...batches, ...tape.pending]
        tape.pendingLevels += batches.reduce((sum, b) => sum + b.events.reduce((s, e) => s + e.levels.length, 0), 0)
      } finally {
        tape.writing = []
      }
    })
    flushes.set(tape.instrument, run)
    return run
  }

  function handlePortEvent(tape: BookTape, ev: BookPortEvent) {
    if (closed || wiping) return
    if (ev.kind === 'gap') {
      // 缺口前先把已有缓冲落盘，并清空内存盘口，绝不让旧盘口跨越断档
      const gapFrom = tape.lastTime > 0 ? tape.lastTime : ev.time
      if (!tape.pendingGap) tape.pendingGap = { from: gapFrom, reason: ev.reason }
      tape.bids.clear()
      tape.asks.clear()
      tape.hasBook = false
      void flushTape(tape)
      return
    }

    // 还没收到有效整本前的孤立增量直接丢弃
    if (!ev.snapshot && !tape.hasBook) return

    applyLevelsToMap(tape.bids, tape.asks, ev.snapshot, ev.levels)
    tape.hasBook = true
    tape.lastTime = Math.max(tape.lastTime, ev.time)
    tape.recording = true

    const needKeyframe = ev.snapshot || ev.time - tape.lastKeyframeAt >= keyframeMs
    if (needKeyframe) {
      const levels = [...trimSide(tape.bids, 0, tape.depthLimit), ...trimSide(tape.asks, 1, tape.depthLimit)]
      pushToPending(tape, { time: ev.time, seq: ev.seq, snapshot: true, levels })
      tape.lastKeyframeAt = ev.time
    } else if (ev.levels.length > 0) {
      pushToPending(tape, { time: ev.time, seq: ev.seq, snapshot: false, levels: ev.levels })
    }

    if (tape.pendingLevels >= BOOK_FLUSH_LEVELS || now() - tape.lastFlushedAt >= flushMs) {
      void flushTape(tape)
    }
  }

  async function startTape(instrument: string, depthLimit: number) {
    if (!port || closed || store.readOnly) return
    let tape = tapes.get(instrument)
    if (tape && tape.depthLimit === depthLimit && tape.ready) return
    if (tape) {
      tape.stop()
      await flushTape(tape)
    }
    tape = newTape(instrument, depthLimit)
    tapes.set(instrument, tape)

    const desc = await port.describe(instrument).catch((err: unknown) => {
      log?.(`查询盘口录制规格失败：${instrument}`, err)
      return null
    })
    if (!desc || closed || tapes.get(instrument) !== tape) return
    if ('refused' in desc) {
      tape.refused = true
      tape.error = desc.refused
      tape.ready = true
      return
    }
    tape.decimals = desc.decimals

    // 重启后若磁盘已有更早录制段，首帧显式标记 restart 缺口
    const stored = await store.summary(instrument).catch(() => ({ runs: [], gaps: [] }))
    const lastRun = stored.runs.at(-1)
    if (lastRun) {
      tape.pendingGap = { from: lastRun.to, reason: 'restart' }
    }
    tape.lastFlushedAt = now()
    tape.ready = true
    tape.stop = port.subscribe(instrument, tape.decimals, depthLimit, (ev) => handlePortEvent(tape!, ev))
  }

  async function stopTape(instrument: string) {
    const tape = tapes.get(instrument)
    if (!tape) return
    tape.stop()
    tape.recording = false
    await flushTape(tape)
    tapes.delete(instrument)
  }

  async function sync() {
    if (closed || store.readOnly || !port) return
    const cfg = settings.get()
    const want = cfg.enabled ? new Set(cfg.instruments) : new Set<string>()
    for (const inst of Array.from(tapes.keys())) {
      if (!want.has(inst)) await stopTape(inst)
    }
    for (const inst of want) {
      await startTape(inst, cfg.depthLimit)
    }
  }

  async function prune() {
    if (closed || wiping || store.readOnly || !settings.trusted) return
    const files = await store.days()
    const drop = expiredBookFiles(files, settings.get(), Math.floor(now() / DAY))
    for (const item of drop) {
      await store.dropDay(item.instrument, item.day)
    }
  }

  const timer = setInterval(() => {
    if (closed || wiping || store.readOnly) return
    for (const tape of tapes.values()) {
      if (tape.pending.length > 0 && now() - tape.lastFlushedAt >= flushMs) {
        void flushTape(tape)
      }
    }
    void prune()
  }, TIDY_MS)
  timer.unref?.()

  let takeoverTimer: ReturnType<typeof setInterval> | null = null

  async function allSummary(instrument: string) {
    const stored = await store.summary(instrument)
    const tape = tapes.get(instrument)
    if (!tape) return stored
    return mergeRunsAndGaps(stored, [...tape.writing, ...tape.pending])
  }

  async function iterateDecoded(
    instrument: string,
    start: number,
    end: number,
    visitEvent: (ev: {
      time: number
      seq: number
      snapshot: boolean
      gapBoundary: boolean
      gapFrom: number
      gapReason: BookGapReason | null
      decimals: number
      levels: BookLevelRow[]
    }) => void,
  ) {
    const emitDecodedFrame = (frame: DecodedBookFrame) => {
      let lvlOff = 0
      const { header } = frame
      for (let i = 0; i < header.eventCount; i++) {
        const count = frame.eventLevelCounts[i]
        const levels: BookLevelRow[] = new Array(count)
        for (let k = 0; k < count; k++) {
          const idx = lvlOff + k
          levels[k] = {
            priceFixed: frame.pricesFixed[idx],
            sizeScaled: frame.sizesScaled[idx],
            side: frame.sides[idx] as 0 | 1,
          }
        }
        lvlOff += count
        const evFlag = frame.eventFlags[i]
        visitEvent({
          time: frame.eventTimes[i],
          seq: frame.eventSeqs[i],
          snapshot: (evFlag & BOOK_EVENT_SNAPSHOT) !== 0,
          gapBoundary: (evFlag & BOOK_EVENT_GAP_BOUNDARY) !== 0,
          gapFrom: header.gapFrom,
          gapReason: header.gapReason,
          decimals: header.qtyDecimals,
          levels,
        })
      }
    }

    await store.read(instrument, start, end, emitDecodedFrame)

    const tape = tapes.get(instrument)
    if (tape) {
      for (const batch of [...tape.writing, ...tape.pending]) {
        for (let i = 0; i < batch.events.length; i++) {
          const ev = batch.events[i]
          if (ev.time > end) break
          visitEvent({
            time: ev.time,
            seq: ev.seq,
            snapshot: ev.snapshot,
            gapBoundary: i === 0 && Boolean(batch.precededByGap),
            gapFrom: batch.precededByGap?.from ?? 0,
            gapReason: batch.precededByGap?.reason ?? null,
            decimals: batch.decimals,
            levels: [...ev.levels],
          })
        }
      }
    }
  }

  return {
    attach(nextPort) {
      port = nextPort
      if (!store.readOnly) {
        void sync()
      } else if (!takeoverTimer) {
        takeoverTimer = setInterval(() => {
          if (closed) {
            if (takeoverTimer) clearInterval(takeoverTimer)
            takeoverTimer = null
            return
          }
          if (!store.readOnly) {
            if (takeoverTimer) clearInterval(takeoverTimer)
            takeoverTimer = null
            void settings.reload().then(() => sync())
          }
        }, TAKE_OVER_MS)
        takeoverTimer.unref?.()
      }
    },

    async coverage(instrument, start, end) {
      const cfg = settings.get()
      const tape = tapes.get(instrument)
      const { runs, gaps } = await allSummary(instrument)
      const tracked = cfg.enabled && cfg.instruments.includes(instrument) && !tape?.refused
      if (!tracked && runs.length === 0) return null
      const clippedGaps: BookGap[] = []
      for (const g of gaps) {
        const from = Math.max(g.from, start)
        const to = Math.min(g.to, end)
        if (to > from) clippedGaps.push({ from, to, reason: g.reason })
      }
      const from = runs.length > 0 ? runs[0].from : end
      const to = runs.length > 0 ? runs.at(-1)!.to : start
      return { from, to, recording: Boolean(tape?.recording), gaps: clippedGaps }
    },

    async events(instrument, start, end) {
      const cov = await this.coverage(instrument, start, end)
      if (!cov) return null
      const bids = new Map<number, number>()
      const asks = new Map<number, number>()
      let hasBook = false
      let seededStart = false
      let lastDecimals = 0
      const out: RecordedBookEvent[] = []

      await iterateDecoded(instrument, start, end, (ev) => {
        lastDecimals = ev.decimals
        if (ev.gapBoundary) {
          bids.clear()
          asks.clear()
          hasBook = false
          if (ev.time >= start && ev.gapFrom <= end) {
            const gFrom = Math.max(ev.gapFrom, start)
            const gTo = Math.min(ev.time, end)
            if (gTo > gFrom) {
              out.push({ kind: 'gap', from: gFrom, to: gTo, reason: ev.gapReason ?? 'disconnect' })
            }
          }
        }
        if (ev.time < start) {
          if (ev.snapshot || hasBook) {
            applyLevelsToMap(bids, asks, ev.snapshot, ev.levels)
            hasBook = true
          }
          return
        }
        if (ev.time > end) return
        if (!seededStart && hasBook && !ev.snapshot) {
          const snap = snapshotFromMaps(bids, asks, lastDecimals, start, undefined, 400)
          out.push({ kind: 'book', time: start, seq: ev.seq, snapshot: true, bids: snap.bids, asks: snap.asks })
          seededStart = true
        }
        if (!ev.snapshot && !hasBook) return
        applyLevelsToMap(bids, asks, ev.snapshot, ev.levels)
        hasBook = true
        seededStart = true
        const unit = 10 ** ev.decimals
        const evBids: DepthLevel[] = []
        const evAsks: DepthLevel[] = []
        for (const row of ev.levels) {
          const item = { price: row.priceFixed / 1e9, amount: row.sizeScaled / unit }
          if (row.side === 0) evBids.push(item)
          else evAsks.push(item)
        }
        out.push({ kind: 'book', time: ev.time, seq: ev.seq, snapshot: ev.snapshot, bids: evBids, asks: evAsks })
      })

      return { coverage: cov, events: out }
    },

    async depthHistory({ instrument, start, end, step, group, depth = 50 }) {
      if (end < start || step <= 0) return []
      const bids = new Map<number, number>()
      const asks = new Map<number, number>()
      let hasBook = false
      let decimals = 0
      let nextSample = start
      const out: DepthSnapshot[] = []

      await iterateDecoded(instrument, start, end, (ev) => {
        // 先把上一个有效连续状态采样到当前事件（若遇缺口则只采样到缺口起点，绝不跨缺口伪造）
        const sampleLimit = ev.gapBoundary && ev.gapFrom > 0 ? Math.min(ev.gapFrom, end) : Math.min(ev.time, end)
        while (hasBook && nextSample <= sampleLimit && nextSample < ev.time) {
          out.push(snapshotFromMaps(bids, asks, decimals, nextSample, group, depth))
          nextSample += step
        }
        if (ev.gapBoundary) {
          // 跳过缺口区间，不输出假快照
          bids.clear()
          asks.clear()
          hasBook = false
          if (nextSample < ev.time) {
            const skipped = Math.ceil((ev.time - nextSample) / step)
            nextSample += skipped * step
          }
        }
        decimals = ev.decimals
        if (!ev.snapshot && !hasBook) return
        applyLevelsToMap(bids, asks, ev.snapshot, ev.levels)
        hasBook = true
        if (ev.time >= nextSample && ev.time <= end) {
          while (nextSample <= ev.time && nextSample <= end) {
            out.push(snapshotFromMaps(bids, asks, decimals, nextSample, group, depth))
            nextSample += step
          }
        }
      })

      return out
    },

    async status() {
      const cfg = settings.get()
      const dayFiles = await store.days()
      const byInst = new Map<string, number>()
      let usedBytes = 0
      for (const f of dayFiles) {
        usedBytes += f.bytes
        byInst.set(f.instrument, (byInst.get(f.instrument) ?? 0) + f.bytes)
      }
      const symbols = new Set<string>([...cfg.instruments, ...byInst.keys()])
      const items: BookArchiveItem[] = []
      for (const symbol of symbols) {
        const tape = tapes.get(symbol)
        const { runs, gaps } = await allSummary(symbol)
        items.push({
          symbol,
          recording: Boolean(tape?.recording),
          ...(tape?.error ? { error: tape.error } : {}),
          from: runs.length > 0 ? runs[0].from : null,
          to: runs.length > 0 ? runs.at(-1)!.to : null,
          gaps,
          bytes: byInst.get(symbol) ?? 0,
        })
      }
      return {
        available: true,
        readOnly: store.readOnly,
        ...(store.lockProblem ? { lockProblem: store.lockProblem } : {}),
        enabled: cfg.enabled,
        days: cfg.days,
        capBytes: cfg.capBytes,
        depthLimit: cfg.depthLimit,
        usedBytes,
        items,
      }
    },

    async set(input) {
      if (store.readOnly) throw new Error('另一个本机服务正在录盘口，到它那边改')
      await settings.set(input)
      await sync()
      await prune()
      return this.status()
    },

    async clear(wipe) {
      if (store.readOnly) return wipe()
      wiping = true
      try {
        for (const tape of tapes.values()) {
          tape.stop()
          tape.pending = []
          tape.pendingLevels = 0
          tape.bids.clear()
          tape.asks.clear()
          tape.hasBook = false
        }
        await Promise.all(flushes.values())
        await wipe()
        store.forget()
      } finally {
        wiping = false
      }
      await sync()
    },

    async close() {
      if (closed) return
      closed = true
      clearInterval(timer)
      if (takeoverTimer) clearInterval(takeoverTimer)
      for (const tape of tapes.values()) {
        tape.stop()
        tape.recording = false
      }
      await Promise.all([...tapes.values()].map((t) => flushTape(t)))
      await store.idle()
    },
  }
}
