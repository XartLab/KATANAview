// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import type { Bar, PriceVolume, Trade, TradeCoverage, TradeEdge } from '@katanaview/market/wire/datafeed'
import type { TradeArchiveInput, TradeArchiveItem, TradeArchiveStatus } from '@katanaview/market/wire/trade-archive'
import type { Text } from '@katanaview/market/wire/message'
import { runInBackground } from '../priority.ts'
import type { TradeColumnsRaw, TradeRow } from './trade-frames.ts'
import { addToProfile, mergeProfile, profileRows, tallyTimeBars, type Profile } from './trade-tally.ts'
import { mergeRuns, type TradeRun, type TradesStore } from './trades-store.ts'
import { RECENT_DAYS, type TradeSettings, type TradeSettingsData } from './trade-settings.ts'

// 逐笔存档（#1786）：服务开着时把选中的永续的公开逐笔持续存进仓库（trades-store.ts），缺的从交易所的历史接口按限频往回补。
// 连不连续只看成交号：相邻两段的号接得上才算连续，断线、重启、丢推送都自然变成两段之间的缺口，不需要另外记「什么时候断过」。
// 补的次序只有一条规则：从最新那一段往回接，接上前一段就并成一段，再接着往回，直到要补到的那一刻（target）；所以最近的总是先有。
// 更早的成交取回来了也不存，并记下「这一段从 target 起就全了」（heads）：第一笔几乎不会正好落在整点上，光看时间会以为还没补到头，一直重取。
// 补不回来的（交易所已经不给了）记下来、如实报，跳过它接着补更早的。
// 与交易所的往来都在 TradeArchivePort 后面（OKX 的在 exchanges/okx/trade-port.ts），这里不认交易所。

const DAY = 86_400_000
const HOUR = 3_600_000
/** 收到的成交多久落一次盘：被强行结束时最多丢这么久，重启后按成交号补回来（BTC 永续 5 分钟约 1.6 万笔、160 页，按限频约 18 秒）。 */
export const FLUSH_MS = 5 * 60_000
/** 攒到这么多行也落一次：同一帧的上限（trades-store.ts 的 FRAME_ROWS）。 */
const FLUSH_ROWS = 20_000
/** 往回补一批最多几页：一批约 9000 笔、按限频约 10 秒，被强行结束时最多白取这一批。 */
const PAGES = 90
/** 同时在路上的页：2026-12-26 实测一次来回约 0.14 秒，限频是每秒 9 次，两路就能喂满，多一路留给来回变慢时。 */
const LANES = 3
/** 交易所的历史接口会晚几秒落库：新于这个的空号先不当「本来就没有」。同历史块缓存的 settleMs（决策记录 0045）。 */
const SETTLE_MS = 120_000
/** 失败后先等一个限频窗口（2 秒），之后翻倍，最多一分钟。 */
const RETRY_MIN = 2_000
const RETRY_MAX = 60_000
/** 用户正在看的品种先补多久：界面补的时候每隔几秒问一次，停了这么久就当没人看了。 */
const FOCUS_MS = 60_000
/** 占到上限的这个比例就不再往更早补（只补中间的缺口），留出来给接着录的；到了上限删最旧的一天。 */
const FILL_SHARE = 0.95
/** 仓库只读（写入锁在别的进程手里）时多久看一次能不能接手：同仓库自己试锁的间隔（warehouse.ts 的 TAKE_OVER_MS）。 */
const TAKE_OVER_MS = 10_000
/** 多久看一次要不要删旧的、要不要落盘。 */
const TIDY_MS = 60_000
/** 已经过完的一天按价位的汇总留在内存里几份：3 个品种各 30 天（默认设置）加一点。一份几千到几万个价位。 */
const PROFILES = 100

/** 一个数据源怎么录：订阅、断线通知、往回取一页。 */
export type TradeArchivePort = {
  source: string
  /** 这个品种的数量最多几位小数；这个品种录不了就回 refused（原因给人看，不再重试），没问到抛错（会重试）。 */
  describe(instrument: string): Promise<{ decimals: number } | { refused: Text }>
  /** 实时成交；不保证不重、不保证不漏，这边按成交号认。 */
  subscribe(instrument: string, decimals: number, on: (rows: TradeRow[]) => void): () => void
  onLink(listener: (up: boolean) => void): () => void
  linkUp(): boolean
  /** 成交号小于 before 的最近一页，升序，一笔一行（count 是 1）；空数组是没有更早的了。 */
  page(instrument: string, decimals: number, before: number): Promise<TradeRow[]>
  pageRows: number
}

export const TRADE_WINDOW_MAX_ROWS = 100_000
export const TRADE_WINDOW_MAX_MS = 7 * DAY
export class TradeWindowLimit extends Error {}
export type TradeWindow = { trades: Trade[]; coverage: TradeCoverage | null }

export type TradeArchive = {
  attach(port: TradeArchivePort): void
  /** 这个品种在录（或还没造好）就回覆盖情况，不在录回 null。 */
  coverage(instrument: string, start: number, end: number): Promise<TradeCoverage | null>
  timeBars(request: {
    instrument: string
    ms: number
    tickSize: number
    start: number
    /** 不给就到最新一笔。 */
    end?: number
  }): Promise<(TradeCoverage & { bars: Bar[]; edge: TradeEdge }) | null>
  volumeAtPrice(instrument: string, start: number, end: number, group: number): Promise<PriceVolume[] | null>
  /** 时间在 [start, end] 里存着的成交，升序。 */
  trades(instrument: string, start: number, end: number): Promise<Trade[]>
  /** 执行分析只看同一存档的逐笔；没有可读存档回 null，连续性不足保留逐笔、覆盖回 null。 */
  window(instrument: string, start: number, end: number): Promise<TradeWindow | null>
  /**
   * 各品种最新一段从哪一刻起一笔不缺（回放撮合认它，#394）：from 往后取整到小时，补的时候不会每一批都变；to 是 null 就是正录着、一直到现在。
   */
  kept(): { instrument: string; from: number; to: number | null }[]
  /** kept 变了就通知；返回取消函数。 */
  watch(listener: () => void): () => void
  status(): Promise<TradeArchiveStatus>
  set(input: TradeArchiveInput): Promise<TradeArchiveStatus>
  /** 用户清空本地历史：停下写，清（wipe），再从头录起。 */
  clear(wipe: () => Promise<void>): Promise<void>
  close(): Promise<void>
}

type Segment = TradeRun & { rows: TradeRow[] }

type Tape = {
  instrument: string
  decimals: number
  stop: () => void
  /** 收到了、还没落盘的；writing 是正在落盘的（读的时候两边都看）。 */
  segments: Segment[]
  writing: Segment[]
  stored: TradeRun[]
  /** 从某一刻起一笔不缺的那一段：键是它的 firstId，值是那一刻（早于它的第一笔）。只在内存里，重启后再取一两页就又知道了。 */
  heads: Map<number, number>
  /** 这次连上以后收到过成交：最新一段一直到「现在」都算有。 */
  live: boolean
  /** 补不回来的缺口：它上沿那一段的 firstId。 */
  lost: Set<number>
  /** 用户在看：先补到 start。 */
  focus: { start: number; until: number } | null
  waitUntil: number
  error: Text | null
  ready: boolean
  /** 录不了（价格存不准、不是正向永续）：不再试，读的时候当没有在录。 */
  refused: boolean
  /** 往回补连着失败几次；落盘连着失败几次、再试不早于哪一刻。 */
  failures: number
  flushFailures: number
  flushAt: number
}

const newTape = (instrument: string): Tape => ({
  instrument,
  decimals: 0,
  stop: () => {},
  segments: [],
  writing: [],
  stored: [],
  heads: new Map(),
  live: false,
  lost: new Set(),
  focus: null,
  waitUntil: 0,
  error: null,
  ready: false,
  refused: false,
  failures: 0,
  flushFailures: 0,
  flushAt: 0,
})

export type TradeArchiveOptions = {
  store: TradesStore
  settings: TradeSettings
  now?: () => number
  log?: (message: string, error?: unknown) => void
  /** 等一会儿（测试注入）；signal 提前叫醒。 */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

const sleepFor = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(resolve, ms)
    timer.unref()
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true })
  })

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
/** 连着失败 n 次以后等多久。 */
const backoff = (failures: number) => Math.min(RETRY_MAX, RETRY_MIN * 2 ** (failures - 1))

function segmentOf(rows: TradeRow[]): Segment {
  let from = Infinity
  let to = -Infinity
  for (const row of rows) {
    from = Math.min(from, row.time)
    to = Math.max(to, row.time)
  }
  return { firstId: rows[0].id - rows[0].count + 1, lastId: rows.at(-1)!.id, from, to, rows }
}

/** 一段里还没存上的部分：写到一半失败时，已经写进去的按成交号裁掉，剩下的各成一段。 */
function unsaved(segment: Segment, stored: readonly TradeRun[]): Segment[] {
  const out: TradeRow[][] = []
  let open = false
  for (const row of segment.rows) {
    if (stored.some((run) => run.firstId <= row.id && run.lastId >= row.id)) open = false
    else if (open) out.at(-1)!.push(row)
    else {
      out.push([row])
      open = true
    }
  }
  return out.map(segmentOf)
}

type DayFile = { instrument: string; day: number; bytes: number }
/** 按这份设置，现在该删哪几个日文件；files 按日期升序。今天的不删：正在录的比旧的要紧，上限的下限（wire/trade-archive.ts）保证装得下。 */
function expiredFiles(files: readonly DayFile[], limits: Pick<TradeSettingsData, 'days' | 'capBytes'>, today: number) {
  let used = files.reduce((sum, file) => sum + file.bytes, 0)
  let evicted: number | null = null
  const drop: DayFile[] = []
  for (const file of files) {
    const expired = file.day < today - limits.days
    if (!expired && (used <= limits.capBytes || file.day >= today)) continue
    drop.push(file)
    used -= file.bytes
    if (!expired) evicted = Math.max(evicted ?? 0, file.day)
  }
  return { drop, used, evicted }
}

/** 会删的这些文件的指纹：用户确认的是这一批，多一个文件、哪个文件变大了都对不上。 */
const tokenOf = (drop: readonly DayFile[]) =>
  createHash('sha256')
    .update(JSON.stringify(drop.map((file) => [file.instrument, file.day, file.bytes])))
    .digest('hex')

/** 内存里的几行换成列，跟盘上读出来的一个形状。 */
function columnsOf(rows: readonly TradeRow[], decimals: number): TradeColumnsRaw {
  return {
    rows: rows.length,
    id: Float64Array.from(rows, (row) => row.id),
    time: Float64Array.from(rows, (row) => row.time),
    price: Float64Array.from(rows, (row) => row.price),
    size: Float64Array.from(rows, (row) => row.size),
    buy: Uint8Array.from(rows, (row) => (row.side === 'buy' ? 1 : 0)),
    decimals,
  }
}

/** 一页：问的是「成交号小于 before 的最近几笔」，rows 升序、一笔一行。 */
export type TradePage = { before: number; rows: readonly TradeRow[] }

/**
 * 取回来的几页（从新到旧，第一页的 before 就是要接上的那一段的头）整理成可以落盘的一段，号都大于 floor，顶上正好接着 before、中间不缺。
 * - 一页答的是 [它最早一笔, before) 这一段：里面没有的号是交易所本来就没有，算在它后面那一笔名下；还新的话可能只是没落库，整段先不要（null）。
 *   新不新看空号后面那一笔的时间：空号最晚就是那一刻的；顶上的空号后面那一笔是要接上的那一段的第一笔（topTime）。
 * - 某一页少给了、跟下一页接不上：只要接得上的那几页，剩下的下一轮再取。
 * 同一毫秒、同一价位、同一方向连着的几笔并成一行：跟实时推送一个口径（每张吃单每个价位一条），笔数在两边才对得上，也省一半地方。
 */
export function sealPages(
  pages: readonly TradePage[],
  floor: number,
  settled: number,
  topTime: number,
): TradeRow[] | null {
  const top = pages[0]?.before ?? 0
  const byId = new Map<number, TradeRow>()
  let bottom = top
  for (const page of pages) {
    if (page.rows.length === 0 || page.before < bottom) break
    for (const row of page.rows) if (row.id > floor && row.id < top) byId.set(row.id, row)
    bottom = Math.min(bottom, page.rows[0].id)
    if (bottom <= floor) break
  }
  const sorted = [...byId.values()].sort((a, b) => a.id - b.id)
  if (sorted.length === 0) return null
  const out: TradeRow[] = []
  let previous = Math.max(floor, bottom - 1)
  for (const row of sorted) {
    const missing = row.id - previous - 1
    if (missing > 0 && row.time > settled) return null
    const last = out.at(-1)
    if (last && missing === 0 && last.time === row.time && last.price === row.price && last.side === row.side) {
      last.id = row.id
      last.count += 1
      last.size += row.size
    } else out.push({ ...row, count: missing + 1 })
    previous = row.id
  }
  const newest = out.at(-1)!
  const missing = top - 1 - newest.id
  if (missing > 0) {
    if (topTime > settled) return null
    newest.id += missing
    newest.count += missing
  }
  return out
}

export function createTradeArchive(options: TradeArchiveOptions): TradeArchive {
  const { store, settings, log } = options
  const now = options.now ?? (() => Date.now())
  const sleep = options.sleep ?? sleepFor
  const tapes = new Map<string, Tape>()
  const profiles = new Map<string, Profile>()
  let port: TradeArchivePort | null = null
  let closed = false
  let problem: string | null = null
  let used = 0
  /** 有新活了（新品种、新的断口、有人在看）：叫醒补数据的循环。 */
  let wake = new AbortController()
  const poke = () => {
    wake.abort()
    wake = new AbortController()
  }
  /** 往回补连着失败几次（不分品种）：限频、断网时一起等。 */
  let streak = 0
  /** 交易所的连接又通了：叫醒因为失败在歇的那一次。 */
  let relink = new AbortController()
  let looping: Promise<void> | null = null
  let filling: Promise<void> = Promise.resolve()
  let wiping = false
  /** 正等用户确认要不要删：before 以前的会被删，这会儿先不往那里补，不然确认的时候会删的又多了。 */
  let asking: { before: number; until: number } | null = null
  const askedBefore = () => (asking && asking.until > now() ? asking.before : 0)
  let stopLink = () => {}

  const known = (tape: Tape): TradeRun[] => mergeRuns([...tape.stored, ...tape.writing, ...tape.segments])
  /** 最早要补到哪一刻：保留天数（只补最近的就是 RECENT_DAYS）的头，按 UTC 日取整；容量不够删过旧的就不早于删到的那天。 */
  const target = () => {
    const { days, backfill, evicted } = settings.get()
    const depth = backfill === 'all' ? days : Math.min(days, RECENT_DAYS)
    return Math.max((Math.floor(now() / DAY) - depth) * DAY, evicted === null ? 0 : (evicted + 1) * DAY)
  }
  /** 正在改设置：从算会删哪些到删完，别的不往仓库里写，不然删掉的比问的多。几次改动排队。 */
  let changing: Promise<void> | null = null
  const exclusive = async (run: () => Promise<void>) => {
    while (changing) await changing
    const done = run()
    const gate = done.catch(() => {}).then(() => void (changing = null))
    changing = gate
    await done
  }
  /** 写入锁不是一开始就在手里的，拿到以后要先重读设置：占着锁的那个进程可能改过。读不出来的每次再试。 */
  let owned = !store.readOnly
  const own = async () => {
    if (owned && settings.trusted) return
    await settings.reload()
    owned = true
  }
  /**
   * 第 i 段前面缺的那一截碰不碰到这一天。上沿最晚在下一天：再晚的多半是那几天没开，不为了一帧把几天都补回来。
   */
  const gapIn = (runs: readonly TradeRun[], i: number, day: number) =>
    runs[i].from >= day * DAY && runs[i].from < (day + 2) * DAY && (i === 0 || runs[i - 1].to < (day + 1) * DAY)
  /** 还留着的最早是哪一天：天数以内，也不早于因为装不下删到的那天。 */
  const oldestKept = () => {
    const { days, evicted } = settings.get()
    return Math.max(Math.floor(now() / DAY) - days, (evicted ?? -1) + 1)
  }
  /** 第 i 段往回要补到哪一刻：一般是 target；它前面缺的那一段碰到丢过坏帧的一天，就补到那一天的头，不管多早。 */
  const goalOf = (tape: Tape, runs: readonly TradeRun[], i: number) => {
    const { damaged } = settings.get()
    const oldest = oldestKept()
    let goal = target()
    for (const { instrument, day } of damaged) {
      if (instrument === tape.instrument && day >= oldest && gapIn(runs, i, day)) goal = Math.min(goal, day * DAY)
    }
    return goal
  }
  /** 这一段从哪一刻起一笔不缺。它的第一毫秒里可能还有更早的几笔没取到，所以没记过头的从下一毫秒算起。 */
  const wholeFrom = (tape: Tape, run: TradeRun) => tape.heads.get(run.firstId) ?? run.from + 1

  // ---- 收 ----
  const extend = (segment: Segment, row: TradeRow) => {
    segment.rows.push(row)
    segment.lastId = row.id
    segment.from = Math.min(segment.from, row.time)
    segment.to = Math.max(segment.to, row.time)
  }
  function accept(tape: Tape, rows: readonly TradeRow[]) {
    let opened = false
    for (const row of rows) {
      const firstId = row.id - row.count + 1
      const last = tape.segments.at(-1)
      if (last && last.lastId + 1 === firstId) {
        extend(last, row)
        continue
      }
      // 重推的、已经补过的：号有一点重叠就不收（只重叠一部分的，剩下的几号当缺口补）。
      if (known(tape).some((run) => run.firstId <= row.id && run.lastId >= firstId)) continue
      const next = tape.segments.findIndex((segment) => segment.firstId > row.id)
      const at = next < 0 ? tape.segments.length : next
      const left = tape.segments[at - 1]
      if (left && left.lastId + 1 === firstId) {
        extend(left, row)
      } else {
        tape.segments.splice(at, 0, { firstId, lastId: row.id, from: row.time, to: row.time, rows: [row] })
        opened = true
      }
    }
    if (rows.length > 0 && !tape.live) {
      tape.live = true
      opened = true
    }
    if (tape.segments.reduce((sum, segment) => sum + segment.rows.length, 0) >= FLUSH_ROWS) void flush(tape)
    if (opened) poke()
  }

  const flushes = new Map<Tape, Promise<void>>()
  /** 落盘；刚失败过的等退避过了再试（force 是关的时候，不等）。 */
  function flush(tape: Tape, force = false): Promise<void> {
    const running = flushes.get(tape)
    if (running) return running
    if (!force && now() < tape.flushAt) return Promise.resolve()
    if (tape.segments.length === 0 || wiping) return Promise.resolve()
    const batch = tape.segments
    tape.segments = []
    tape.writing = batch
    const done = (async () => {
      try {
        for (const segment of batch) {
          while (changing) await changing
          await save(tape, segment.rows)
        }
        tape.writing = []
        tape.flushFailures = 0
        tape.flushAt = 0
        problem = null
      } catch (error) {
        // 存不进去（磁盘满、文件被占）：先留在内存里，隔一会儿再写；一段可能写进去了一半，已经在盘上的按成交号裁掉。
        problem = messageOf(error)
        log?.(`逐笔写不进仓库，先留在内存里：${tape.instrument}`, error)
        tape.flushFailures += 1
        tape.flushAt = now() + backoff(tape.flushFailures)
        tape.segments = [...batch.flatMap((segment) => unsaved(segment, tape.stored)), ...tape.segments]
        tape.writing = []
      } finally {
        flushes.delete(tape)
      }
    })()
    flushes.set(tape, done)
    return done
  }

  async function save(tape: Tape, rows: readonly TradeRow[]) {
    try {
      await store.append({
        instrument: tape.instrument,
        source: port!.source,
        decimals: tape.decimals,
        rows,
      })
    } catch (error) {
      // 可能已经写进去了一部分：盘上有什么以盘上为准，不然下次整段再写会和它重叠，永远存不进。
      tape.stored = await store.runs(tape.instrument).catch(() => tape.stored)
      throw error
    }
    tape.stored = mergeRuns([...tape.stored, segmentOf([...rows])])
  }

  // ---- 坏帧 ----
  /** 仓库丢过坏帧的那几天记下来，去补。 */
  async function noteDamage() {
    if (store.readOnly) return
    const { damaged } = settings.get()
    const found = store.takeDamaged()
    const fresh = found.filter(
      (item, i) =>
        ![...damaged, ...found.slice(0, i)].some(
          ({ instrument, day }) => instrument === item.instrument && day === item.day,
        ),
    )
    if (fresh.length > 0) await settings.note({ damaged: [...damaged, ...fresh] })
  }
  /** 补齐了的（或再也补不回来的、已经过期的）不用再记着。 */
  async function settleDamage() {
    const { damaged, days } = settings.get()
    const left = damaged.filter(({ instrument, day }) => {
      if (day < Math.floor(now() / DAY) - days) return false
      const tape = tapes.get(instrument)
      const runs = tape?.ready ? known(tape) : []
      if (!tape || runs.length === 0) return true
      return runs.some(
        (run, i) =>
          gapIn(runs, i, day) &&
          !tape.lost.has(run.firstId) &&
          wholeFrom(tape, run) > day * DAY &&
          goalOf(tape, runs, i) <= day * DAY,
      )
    })
    if (left.length < damaged.length) await settings.note({ damaged: left })
  }

  // ---- 删旧 ----
  async function tidy() {
    if (store.readOnly) return
    await own()
    const plan = expiredFiles(await store.days(), settings.get(), Math.floor(now() / DAY))
    await noteDamage()
    // 设置没读出来：不知道用户要留几天，一个也不删。
    if (settings.trusted) await remove(plan)
  }
  async function remove({ drop, used: left, evicted }: ReturnType<typeof expiredFiles>) {
    /** 每个动过的品种删到哪一刻。 */
    const touched = new Map<string, number>()
    for (const file of drop) {
      await store.dropDay(file.instrument, file.day)
      touched.set(file.instrument, (file.day + 1) * DAY)
    }
    used = left
    if (evicted !== null) {
      log?.(`逐笔到了容量上限，删到 ${new Date(evicted * DAY).toISOString().slice(0, 10)}`)
      await settings.note({ evicted })
    }
    if (touched.size > 0) profiles.clear()
    for (const [instrument, until] of touched) {
      const tape = tapes.get(instrument)
      if (!tape) continue
      const before = tape.stored
      tape.stored = await store.runs(instrument)
      // 从连着的一段中间切开的，剩下的从切口起一笔不缺：不用再去问交易所。
      const first = tape.stored[0]
      if (first && before.some((run) => run.firstId < first.firstId && run.lastId >= first.firstId))
        tape.heads.set(first.firstId, until)
    }
  }

  // ---- 往回补 ----
  /** 补 floor 之后、before 之前的；edge 是 before 那一笔的时刻，早于 limit 的不要。 */
  type Job = { tape: Tape; before: number; floor: number; edge: number; limit: number }

  /** 这个品种接下来该补哪儿：最新一段往回，碰到补不回来的缺口就从它前面那段接着。没有要补的是 null。 */
  function jobOf(tape: Tape, notBefore = 0): { job: Job; reached: number } | null {
    const runs = known(tape)
    for (let i = runs.length - 1; i >= 0; i--) {
      const run = runs[i]
      const limit = Math.max(goalOf(tape, runs, i), notBefore)
      if (wholeFrom(tape, run) <= limit) continue
      if (tape.lost.has(run.firstId)) continue
      const previous = runs[i - 1]
      if (!previous && used >= settings.get().capBytes * FILL_SHARE) return null
      return {
        job: { tape, before: run.firstId, floor: previous?.lastId ?? 0, edge: run.from, limit },
        reached: run.from,
      }
    }
    return null
  }

  function nextJob(): Job | null {
    let best: { job: Job; score: number } | null = null
    const at = now()
    for (const tape of tapes.values()) {
      if (!tape.ready || tape.waitUntil > at) continue
      const found = jobOf(tape, askedBefore())
      if (!found) continue
      // 有人在看、还没补到他要的那一刻的排最前；其余谁补得最浅谁先，几个品种齐头往回走。
      const watched = tape.focus && tape.focus.until > at && found.reached > tape.focus.start
      // 刚失败过的往后排：一个品种一直取不到，不耽误别的。
      const score = found.reached + (watched ? 1e15 : 0) - tape.failures * 1e16
      if (!best || score > best.score) best = { job: found.job, score }
    }
    return best?.job ?? null
  }

  async function fill(job: Job) {
    const { tape, before, floor, limit } = job
    const source = port!
    const pages = Math.min(PAGES, Math.ceil((before - floor) / source.pageRows))
    const found: (TradeRow[] | undefined)[] = Array.from({ length: pages })
    let next = 0
    // 成交号连着，所以每一页从哪儿起事先就知道，可以几路一起取。
    let failure: { error: unknown } | null = null
    /** 已经翻到 limit 以前、或者再没有更早的了：剩下的页不用取。 */
    let reached = false
    const lane = async () => {
      while (next < pages && !closed && !failure && !reached) {
        const i = next++
        try {
          const rows = await source.page(tape.instrument, tape.decimals, before - i * source.pageRows)
          found[i] = rows
          if (rows.length === 0 || rows[0].time < limit) reached = true
        } catch (error) {
          failure ??= { error }
        }
      }
    }
    await runInBackground(() => Promise.all(Array.from({ length: Math.min(LANES, pages) }, lane)))
    if (closed || tapes.get(tape.instrument) !== tape) return
    // 中途失败（限频、断网）的：头上连着取到的几页照存，不白取，再按失败的退避走。
    const missing = found.findIndex((rows) => rows === undefined)
    const got = found
      .slice(0, missing < 0 ? pages : missing)
      .map((rows, i): TradePage => ({ before: before - i * source.pageRows, rows: rows! }))
    if (got.length > 0) {
      while (changing) await changing
      await keep(job, got)
      // 有进展就不算连着失败：限频按 IP 算，同一台机器上还有别的程序在用时隔几页就会被挡一次，歇最短的那一档就够。
      streak = 0
      tape.failures = 0
    }
    if (failure) throw (failure as { error: unknown }).error
  }

  async function keep({ tape, before, floor, edge, limit: wantedFrom }: Job, got: TradePage[]) {
    // 取的这一会儿设置可能改过：刚删掉的不写回去，正在问的先不写。
    const limit = Math.max(wantedFrom, askedBefore(), oldestKept() * DAY)
    const first = got[0].rows
    const settled = now() - SETTLE_MS
    // 第一页就空、或整页都在接缝那边：这几号交易所没有。缺口到 edge 为止，刚发生的可能只是还没落库，过一会儿再问；
    // 够老了还没有，就记成补不回来的缺口，跳过它接着往前补。
    if (first.length === 0 || first.at(-1)!.id <= floor) {
      if (edge <= settled) tape.lost.add(before)
      else tape.waitUntil = now() + RETRY_MIN
      return
    }
    const rows = sealPages(got, floor, settled, edge)
    if (!rows) {
      tape.waitUntil = now() + RETRY_MIN
      return
    }
    // 一批停在半路上：最早那一行同一毫秒、同价、同向的可能还有几笔在下一批里，留给下一批一起并，不然一行记成两笔。
    // 到头了的（接上了前一段、再没有更早的）没有下一批；整批只有这一行的照存，不然走不动。
    const whole = rows[0].id - rows[0].count === floor || got.at(-1)!.rows.length === 0
    if (!whole && rows.length > 1 && rows[0].time >= limit) rows.shift()
    // 从第一笔不早于 limit 的起留；前面的不存，并记下从 limit 起就全了。
    const start = rows.findIndex((row) => row.time >= limit)
    const wanted = start < 0 ? [] : rows.slice(start)
    if (wanted.length > 0) await save(tape, wanted)
    if (start !== 0) tape.heads.set(wanted.length > 0 ? wanted[0].id - wanted[0].count + 1 : before, limit)
  }

  const kept: TradeArchive['kept'] = () =>
    [...tapes.values()].flatMap((tape) => {
      const newest = known(tape).at(-1)
      if (!tape.ready || !newest) return []
      const from = Math.ceil(wholeFrom(tape, newest) / HOUR) * HOUR
      const to = tape.live && port?.linkUp() ? null : newest.to
      return from <= (to ?? now()) ? [{ instrument: tape.instrument, from, to }] : []
    })
  const watchers = new Set<() => void>()
  let told = '[]'
  /** 正录着的 to 不算变；断着的时候没有新的一笔，to 也不动。 */
  const tell = () => {
    const state = JSON.stringify(kept())
    if (state === told) return
    told = state
    for (const listener of watchers) listener()
  }

  async function loop() {
    let tidied = 0
    while (!closed) {
      const signal = wake.signal
      if (now() - tidied >= TIDY_MS) {
        tidied = now()
        await tidy().catch((error: unknown) => log?.('逐笔删旧的没删成', error))
      }
      await settleDamage().catch((error: unknown) => log?.('逐笔存档的设置写不进去', error))
      tell()
      const job = wiping ? null : nextJob()
      if (!job) {
        const waits = [...tapes.values()].map((tape) => tape.waitUntil - now()).filter((ms) => ms > 0)
        await sleep(Math.min(TIDY_MS, ...waits), signal)
        continue
      }
      try {
        const run = fill(job)
        filling = run.catch(() => {})
        await run
        streak = 0
        job.tape.failures = 0
        job.tape.error = null
      } catch (error) {
        if (closed) return
        streak += 1
        job.tape.failures += 1
        job.tape.error = messageOf(error)
        const wait = backoff(Math.max(streak, job.tape.failures))
        log?.(`补逐笔失败，${wait / 1000} 秒后再试：${job.tape.instrument}`, error)
        // 不听 wake：限频的时候新来的活也得等；只有断线又连上才提前起来。
        await sleep(wait, relink.signal)
      }
    }
  }
  const neverWakes = new AbortController()

  // ---- 开关品种 ----
  async function open(instrument: string) {
    if (tapes.has(instrument) || !port || store.readOnly) return
    const tape = newTape(instrument)
    tapes.set(instrument, tape)
    for (let failures = 0; !closed && tapes.get(instrument) === tape; failures++) {
      try {
        tape.stored = await store.runs(instrument)
        await noteDamage()
        const found = await port.describe(instrument)
        if (closed || tapes.get(instrument) !== tape) return
        if ('refused' in found) {
          tape.refused = true
          tape.error = found.refused
          return
        }
        tape.decimals = found.decimals
        tape.stop = port.subscribe(instrument, tape.decimals, (rows) => accept(tape, rows))
        tape.error = null
        tape.ready = true
        poke()
        return
      } catch (error) {
        tape.error = messageOf(error)
        log?.(`这个品种的逐笔录不起来，稍后再试：${instrument}`, error)
        await sleep(backoff(failures + 1), neverWakes.signal)
      }
    }
  }

  async function shut(tape: Tape) {
    tapes.delete(tape.instrument)
    tape.stop()
    await flushes.get(tape)
    await flush(tape, true)
  }

  const sync = async () => {
    const { enabled, instruments } = settings.get()
    const wanted = new Set(enabled ? instruments : [])
    for (const tape of tapes.values()) if (!wanted.has(tape.instrument)) await shut(tape)
    for (const instrument of wanted) void open(instrument)
  }

  const timer = setInterval(() => {
    for (const tape of tapes.values()) void flush(tape)
  }, FLUSH_MS)
  timer.unref()

  // ---- 读 ----
  /** 按成交号的次序走一遍 [from, to] 里存着的成交（盘上的加内存里的），不重。回真：碰到坏帧、已经丢掉，走过的缺了那一截，要准就再走一遍。 */
  async function scan(
    tape: Tape,
    from: number,
    to: number,
    visit: (columns: TradeColumnsRaw, start: number) => void,
    repair = true,
  ) {
    // 先记下内存里的，再读盘：中间落了盘的两边都有，按号去重；反过来会漏。
    const memory = [...tape.writing, ...tape.segments]
      .filter((segment) => segment.to >= from && segment.from <= to)
      .map((segment) => ({ firstId: segment.firstId, columns: columnsOf(segment.rows, tape.decimals) }))
      .sort((a, b) => a.firstId - b.firstId)
    let last = 0
    const give = (columns: TradeColumnsRaw) => {
      let start = 0
      while (start < columns.rows && columns.id[start] <= last) start++
      if (start === columns.rows) return
      last = columns.id[columns.rows - 1]
      if (columns.decimals !== tape.decimals) {
        // 交易所改过下单步长：换到现在的刻度。
        const scale = 10 ** (tape.decimals - columns.decimals)
        for (let i = 0; i < columns.rows; i++) columns.size[i] *= scale
        columns.decimals = tape.decimals
      }
      visit(columns, start)
    }
    const broken = await store.read(tape.instrument, from, to, (columns) => {
      while (memory.length > 0 && memory[0].firstId < columns.id[0]) give(memory.shift()!.columns)
      give(columns)
    })
    for (const part of memory) give(part.columns)
    if (broken) {
      // 丢掉的变成缺口，连续段按盘上的重来，汇总作废。只读分析不叫醒补录循环。
      tape.stored = await store.runs(tape.instrument)
      if (repair) await noteDamage()
      for (const key of profiles.keys()) if (key.startsWith(`${tape.instrument}\0`)) profiles.delete(key)
      if (repair) poke()
    }
    return broken
  }

  /** 与成交前价格共用同一批逐笔。区间分析不调 watch/coverageOf，不提升补录优先级，也不把在线状态当作覆盖证明。 */
  async function readRows(
    instrument: string,
    start: number,
    end: number,
    purpose: 'trades' | 'window',
  ): Promise<TradeWindow | null> {
    const tape = tapes.get(instrument)
    if (closed || wiping || !settings.get().enabled) return null
    if (!tape && !(await store.instruments()).includes(instrument)) return null
    const window = purpose === 'window'
    const runs = window ? await store.runs(instrument) : []
    const trades: Trade[] = []
    const collect = (columns: TradeColumnsRaw, at: number) => {
      const unit = 10 ** columns.decimals
      for (let i = at; i < columns.rows; i++) {
        const time = columns.time[i]
        if (time < start || time > end) continue
        if (window && trades.length >= TRADE_WINDOW_MAX_ROWS) throw new TradeWindowLimit()
        trades.push({
          id: String(columns.id[i]),
          time,
          price: columns.price[i] / 1e9,
          amount: columns.size[i] / unit,
          side: columns.buy[i] ? 'buy' : 'sell',
        })
      }
    }
    const broken = tape
      ? await scan(tape, start, end, collect, !window)
      : await store.read(instrument, start, end, (columns) => collect(columns, 0))
    if (!window) {
      if (broken && !tape) {
        await noteDamage()
        return null
      }
      return { trades, coverage: null }
    }
    if (closed || wiping || !settings.get().enabled || (!runs.length && !trades.length)) return null
    // runs 使用每行的 count 合并相接的成交号。聚合逐笔的一行可能覆盖多个号，不能按行号差判缺口。
    // 头一笔恰在 start 时，同毫秒更早的成交仍可能丢失；末端至少要有一笔到达 end。
    const coveringRun = (known: TradeRun[]) => {
      const intersect = known.filter((run) => run.from <= end && run.to >= start)
      const only = intersect.length === 1 ? intersect[0] : null
      return only && only.from < start && only.to >= end ? only : null
    }
    const before = coveringRun(runs)
    // 读取时可能恰逢按留存期清理或补录。前后都能证明同一段且成交号范围未变，才采用本次快照。
    const after = !broken && before ? coveringRun(await store.runs(instrument)) : null
    if (closed || wiping || !settings.get().enabled) return null
    const complete =
      before &&
      after &&
      before.firstId === after.firstId &&
      before.lastId === after.lastId &&
      trades.every(
        (trade) =>
          Number(trade.id) >= before.firstId &&
          Number(trade.id) <= before.lastId &&
          Number.isFinite(trade.price) &&
          trade.price > 0 &&
          Number.isFinite(trade.amount) &&
          trade.amount > 0,
      )
    trades.sort((a, b) => a.time - b.time)
    return { trades, coverage: complete ? { from: start, rest: 'complete', gaps: [] } : null }
  }

  /** 要的这段从 end 往回连续到哪儿，为什么停在那儿。 */
  function coverageOf(tape: Tape, start: number, end: number): TradeCoverage {
    const runs = known(tape)
    const limit = target()
    const goals = runs.map((_, i) => goalOf(tape, runs, i))
    const newest = runs.length - 1
    const streaming = tape.live && port !== null && port.linkUp()
    const full = used >= settings.get().capBytes * FILL_SHARE
    /** 第 i 段前面不会再补了：交易所给不出，或已经到了要补到的那一刻；最早那段还有容量快满了的时候。 */
    const settled = (i: number) => {
      const run = runs[i]
      return tape.lost.has(run.firstId) || wholeFrom(tape, run) <= goals[i] || (i === 0 && full)
    }
    const gaps: TradeCoverage['gaps'] = []
    let at = -1
    // 断着、或者刚连上还没有新的一笔：最后一笔到现在也是一段还没有的，写出来，界面才知道先画它前面的。
    if (newest >= 0 && !streaming && runs[newest].to < end)
      gaps.push({ from: Math.max(start, runs[newest].to), to: end, lost: false })
    for (let i = newest; i >= 0; i--) {
      const until = i === newest && streaming ? Infinity : runs[i].to
      if (runs[i].from <= end && until >= end) at = i
      const above = runs[i + 1]
      if (above && runs[i].to <= end && above.from >= start)
        gaps.unshift({ from: Math.max(start, runs[i].to), to: Math.min(end, above.from), lost: settled(i + 1) })
    }
    // 停在第 stop 段的头上（runs.length 是还没有的将来）：前面还有就是中间缺一段，没有就是到头了。
    const why = (stop: number): Pick<TradeCoverage, 'rest' | 'lost'> => {
      if (stop === runs.length || !settled(stop)) return { rest: 'filling' }
      return stop === 0 ? { rest: 'end' } : { rest: 'lost', lost: { from: runs[stop - 1].to, to: runs[stop].from } }
    }
    if (at < 0) {
      const above = runs.findIndex((run) => run.from > end)
      return {
        from: end + 1,
        ...(end < limit && above <= 0 ? { rest: 'end' } : why(above < 0 ? runs.length : above)),
        gaps,
      }
    }
    const from = Math.max(start, runs[at].from < start ? start : wholeFrom(tape, runs[at]))
    return from <= start ? { from: start, rest: 'complete', gaps } : { from, ...why(at), gaps }
  }

  function watch(instrument: string, start: number): Tape | null {
    const tape = tapes.get(instrument)
    if (!tape || tape.refused) return null
    const at = now()
    const before = tape.focus && tape.focus.until > at ? tape.focus.start : Infinity
    tape.focus = { start: Math.min(before, start), until: at + FOCUS_MS }
    return tape
  }

  async function dayProfile(tape: Tape, day: number): Promise<Profile> {
    const key = `${tape.instrument}\0${day}`
    const cached = profiles.get(key)
    if (cached) {
      profiles.delete(key)
      profiles.set(key, cached)
      return cached
    }
    const from = day * DAY
    const to = from + DAY - 1
    const profile: Profile = new Map()
    await scan(tape, from, to, (columns, start) => addToProfile(profile, columns, start, from, to))
    // 只留已经过完、也补全了的一天：别的还会变。
    if (to < now() - SETTLE_MS && coverageOf(tape, from, to).rest === 'complete') {
      profiles.set(key, profile)
      if (profiles.size > PROFILES) profiles.delete(profiles.keys().next().value!)
    }
    return profile
  }

  async function status(): Promise<TradeArchiveStatus> {
    if (!store.readOnly) await own()
    const files = await store.days()
    used = files.reduce((sum, file) => sum + file.bytes, 0)
    const { enabled, instruments, days, capBytes, backfill } = settings.get()
    const limit = target()
    const items = instruments.map((symbol): TradeArchiveItem => {
      const tape = tapes.get(symbol)
      const runs = tape ? known(tape) : []
      const coverage = tape && runs.length > 0 ? coverageOf(tape, limit, now()) : null
      const newest = runs.at(-1)
      const recording = tape?.ready === true && tape.live && port?.linkUp() === true
      return {
        symbol,
        recording,
        ...(tape?.error ? { error: tape.error } : {}),
        reached: newest ? newest.from : null,
        to: newest ? newest.to : null,
        filling: tape?.ready === true && jobOf(tape) !== null,
        gaps: coverage?.gaps ?? [],
        bytes: files.filter((file) => file.instrument === symbol).reduce((sum, file) => sum + file.bytes, 0),
      }
    })
    return {
      available: true,
      readOnly: store.readOnly,
      ...(store.lockProblem ? { lockProblem: store.lockProblem } : {}),
      enabled,
      days,
      capBytes,
      backfill,
      usedBytes: used,
      target: limit,
      ...(problem ? { error: problem } : {}),
      items,
    }
  }

  const archive: TradeArchive = {
    attach(next) {
      if (port) throw new Error('trade archive already has a source')
      port = next
      stopLink = next.onLink((up) => {
        // 断过之后要等新的一笔到了才算又接上；缺口由成交号自己露出来。
        if (!up) {
          for (const tape of tapes.values()) tape.live = false
          tell()
          return
        }
        // 失败多半就是因为断着：不等这一次歇完，从头算起。
        streak = 0
        for (const tape of tapes.values()) {
          tape.failures = 0
          if (tape.ready) tape.error = null
        }
        relink.abort()
        relink = new AbortController()
        poke()
      })
      looping = (async () => {
        // 写入锁在别的进程手里：它在录，这个进程不录也不答（界面走原来的路：直接问交易所）；它退出、仓库接手以后从这里接着录。
        while (!closed && store.readOnly) await sleep(TAKE_OVER_MS, neverWakes.signal)
        if (closed) return
        await own()
        void sync()
        await loop()
      })()
    },
    async coverage(instrument, start, end) {
      const tape = watch(instrument, start)
      return tape ? coverageOf(tape, start, end) : null
    },
    async timeBars(request) {
      const { instrument, ms, tickSize, start, end: until } = request
      const tape = watch(instrument, start)
      if (!tape) return null
      const end = until ?? Math.max(now(), known(tape).at(-1)?.to ?? 0)
      const coverage = coverageOf(tape, start, end)
      // 只给整根都有的柱：起点落在一根中间的，那一根不给。
      const day = Math.floor(coverage.from / DAY) * DAY
      const from =
        coverage.from <= start ? start : Math.min(day + Math.ceil((coverage.from - day) / ms) * ms, day + DAY)
      if (from > end) return { ...coverage, from, bars: [], edge: { time: end, ids: [], order: null } }
      const tally = tallyTimeBars(ms, tickSize, from, end)
      // 读到坏帧就按丢掉以后的覆盖重算，不拿缺了一截的当完整的给。
      if (await scan(tape, from, end, (columns, at) => tally.push(columns, at))) return archive.timeBars(request)
      return { ...coverage, from, bars: tally.bars(), edge: tally.edge() }
    },
    async volumeAtPrice(instrument, start, end, group) {
      const tape = watch(instrument, start)
      if (!tape) return null
      const total: Profile = new Map()
      for (let day = Math.floor(start / DAY); day * DAY <= end; day++) {
        const from = day * DAY
        const to = from + DAY - 1
        if (from >= start && to <= end) mergeProfile(total, await dayProfile(tape, day))
        else {
          const lo = Math.max(start, from)
          const hi = Math.min(end, to)
          await scan(tape, lo, hi, (columns, at) => addToProfile(total, columns, at, lo, hi))
        }
      }
      return profileRows(total, group)
    },
    async trades(instrument, start, end) {
      return (await readRows(instrument, start, end, 'trades'))?.trades ?? []
    },
    window(instrument, start, end) {
      return readRows(instrument, start, end, 'window')
    },
    kept,
    watch(listener) {
      watchers.add(listener)
      return () => void watchers.delete(listener)
    },
    status,
    async set({ confirm, ...input }) {
      if (store.lockProblem === 'no_hard_links') throw new Error('数据目录所在的磁盘不支持硬链接，录不了')
      if (store.lockProblem) throw new Error('仓库的写入锁建不了，现在录不了，每隔一会儿自动再试')
      if (store.readOnly) throw new Error('另一个本机服务正在录，到它那边改')
      await own()
      for (const instrument of input.instruments ?? []) {
        if (settings.get().instruments.includes(instrument)) continue
        // 没问到（断网）就先加上，录的时候会再问。
        const found = await port?.describe(instrument).catch(() => null)
        if (found && 'refused' in found) return { ...(await status()), refused: found.refused }
      }
      let confirming: { days: number; bytes: number; token: string } | null = null
      await exclusive(async () => {
        const before = settings.get()
        const next = { days: input.days ?? before.days, capBytes: input.capBytes ?? before.capBytes }
        const tighter = next.days < before.days || next.capBytes < before.capBytes
        // 设置没读出来的，不知道用户原来留几天：当成调小了，先问。
        const plan =
          tighter || !settings.trusted ? expiredFiles(await store.days(), next, Math.floor(now() / DAY)) : null
        if (plan && plan.drop.length > 0) {
          const { drop } = plan
          const token = tokenOf(drop)
          if (confirm !== token) {
            asking = { before: (drop.at(-1)!.day + 1) * DAY, until: now() + FOCUS_MS }
            const days = new Set(drop.map((file) => file.day)).size
            confirming = { days, bytes: drop.reduce((sum, file) => sum + file.bytes, 0), token }
            return
          }
        }
        // 上限调大了，之前因为装不下删掉的可以再补回来。
        const roomier = next.capBytes > before.capBytes
        await settings.set({ ...input, ...(roomier ? { evicted: null } : {}) })
        if (!plan) return
        asking = null
        // 只删用户确认过的那一批。
        await remove(plan)
      })
      if (confirming) return { ...(await status()), confirm: confirming }
      await sync()
      poke()
      return status()
    },
    async clear(wipe) {
      // 写入锁在别的进程手里：清不了，也不能拿这边旧的设置盖掉它的。
      if (store.readOnly) return wipe()
      await own()
      // 清的时候别有一段正写到一半、写完又冒出来：先停下补的那一路，等在写的写完。
      wiping = true
      try {
        await filling
        for (const pending of flushes.values()) await pending
        await wipe()
        profiles.clear()
        used = 0
        await settings.note({ evicted: null, damaged: [] })
        for (const tape of tapes.values()) {
          tape.stored = []
          tape.heads.clear()
          tape.segments = []
          tape.lost.clear()
        }
      } finally {
        wiping = false
        poke()
      }
    },
    async close() {
      if (closed) return
      closed = true
      clearInterval(timer)
      stopLink()
      wake.abort()
      relink.abort()
      neverWakes.abort()
      await looping
      for (const tape of tapes.values()) await shut(tape)
      await store.idle()
    },
  }
  return archive
}
