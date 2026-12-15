// SPDX-License-Identifier: AGPL-3.0-only
import {
  extendStart,
  fullBucket,
  splitRange,
  syncWindow,
  takeTokens,
  usedInWindow,
  type Bucket,
  type ExtendUnit,
  type RateSnapshot,
} from '@katanaview/market/dataset-ops'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { CHUNK_DAYS, fillSegment, type BackfillSource } from '../warehouse/backfill.ts'
import { calendarOfInstrument, expectedDays } from '../warehouse/calendar.ts'
import { DEFAULT_SETTLE_MS, type Series, type Warehouse } from '../warehouse/warehouse.ts'

// 数据集操作（#2860，TSP X14 数据页 / X06 令牌桶限流）：「数据」面板每个数据集的立即同步、扩展历史、清除、重算，与它们共用的限频闸。
// 口径参考 tick-stock-panel（MIT，提交 4f4cc5d，2026-12-15 读）的 kline_sync.py（增量）、extend_history.py（往前补）、
// heavy_job_limiter.py（同一时间只放有限个重任务、先来先走、对外给 snapshot 计数）、tickflow/scheduler.py（令牌桶），按我们的架构重写：
// - 闸按来源分：同一个来源的数据集操作排一条队，一次只跑一个（heavy_job_limiter 的做法，容量 1：几个操作同时向同一个来源要历史只会互相拖慢、
//   更容易被限）；每次向来源要数据先过这个来源的令牌桶（每分钟 rpm 个，packages/market 的 takeTokens），连续失败就冷却，排队的都等着。
//   界面「重新取缺口」也走这条队与这个桶，所以手点的操作加在一起也不会把来源打爆。真正发请求还要过各连接器自己的请求口
//   （币安、OKX 的权重限频器，A 股每家上游的串行队列），操作的取数都在后台优先级里发（fillSegment 的 runInBackground），排在图表与实时行情后面。
//   仓库的自动回补（backfill.ts）不走这个闸：它本来就在后台优先级、事件驱动。
// - 计数只读：snapshot 回排队的操作、等令牌的请求、近 1 分钟用量与上限、冷却到几点（「限速排队」一列与它的悬停说明）。
//   闸用墙钟（Date.now）记时：限的是真实的请求节奏，不是行情时钟（测试车道的行情时钟是停住的）。
// - 不做手工改值（决策记录 0046）：同步与扩展都是按序列原来的来源取、写进仓库、记取数结果；清除只删，重算只按仓库重算派生数据。

/** 每分钟几次：照 TSP 自定义数据源的 rpm 默认 60（exchanges/custom/config.ts 同一个默认）。按来源另定的走 rpmOf。 */
export const DEFAULT_RPM = 60
/** 连续失败几次冷却、冷却多久：同 exchanges/http.ts 请求口的熔断默认值（failLimit 3、coolMs 60 秒）。 */
export const FAIL_LIMIT = 3
export const COOL_MS = 60_000
const MINUTE_MS = 60_000
const NS_PER_MS = 1_000_000n
const ms = (ns: bigint) => Number(ns / NS_PER_MS)

const abortable = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const timer = setTimeout(done, ms)
    function done() {
      signal.removeEventListener('abort', stop)
      resolve()
    }
    function stop() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', stop, { once: true })
  })

/** 等 promise，signal 先取消就以它的原因拒绝（promise 本身照样跑完）。 */
const untilAbort = <T>(promise: Promise<T>, signal: AbortSignal) =>
  new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', stop)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', stop)
        reject(error)
      },
    )
  })

export type SourceGate = {
  /** 排进这个来源的操作队列，轮到了才跑 run；onQueued 报前面还有几个（含正在跑的）。取消时退出队列。 */
  enqueue<T>(run: () => Promise<T>, signal: AbortSignal, onQueued?: (ahead: number) => void): Promise<T>
  /** 包一层：每次取数先过令牌桶与冷却，成败计入熔断。 */
  wrap(source: BackfillSource): BackfillSource
  snapshot(): RateSnapshot
}

export type OpsBoardOptions = {
  now?: () => number
  rpmOf?: (source: string) => number
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

function createGate(rpm: number, now: () => number, sleep: NonNullable<OpsBoardOptions['sleep']>): SourceGate {
  let bucket: Bucket = fullBucket(rpm, now())
  let tail: Promise<void> = Promise.resolve()
  let queuedOps = 0
  let runningOps = 0
  let waitingRequests = 0
  let failures = 0
  let coolingUntil = 0
  const grants: number[] = []

  const acquire = async (signal: AbortSignal) => {
    waitingRequests++
    try {
      for (;;) {
        signal.throwIfAborted()
        const cooling = coolingUntil - now()
        if (cooling > 0) {
          await sleep(cooling, signal)
          continue
        }
        const taken = takeTokens(bucket, now())
        bucket = taken.bucket
        if (taken.waitMs === 0) break
        await sleep(Math.ceil(taken.waitMs), signal)
      }
    } finally {
      waitingRequests--
    }
    const at = now()
    grants.push(at)
    while (grants.length > 0 && grants[0] <= at - MINUTE_MS) grants.shift()
  }

  return {
    async enqueue(run, signal, onQueued) {
      signal.throwIfAborted()
      const before = tail
      let release!: () => void
      tail = new Promise<void>((resolve) => (release = resolve))
      queuedOps++
      onQueued?.(queuedOps - 1 + runningOps)
      try {
        await untilAbort(before, signal)
      } catch (error) {
        queuedOps--
        // 退出队列：等前面的走完再把位置让给后面的，顺序不乱
        void before.then(release)
        throw error
      }
      queuedOps--
      runningOps++
      try {
        return await run()
      } finally {
        runningOps--
        release()
      }
    },
    wrap(source) {
      return {
        id: source.id,
        async fetch(series, from, to, signal) {
          await acquire(signal)
          try {
            const records = await source.fetch(series, from, to, signal)
            failures = 0
            return records
          } catch (error) {
            if (!signal.aborted && ++failures >= FAIL_LIMIT) coolingUntil = now() + COOL_MS
            throw error
          }
        },
      }
    },
    snapshot: () => {
      const at = now()
      return {
        at,
        queuedOps,
        runningOps,
        waitingRequests,
        usedLastMinute: usedInWindow(grants, at),
        rpm,
        coolingUntil: coolingUntil > at ? coolingUntil : 0,
      }
    },
  }
}

export type OpsBoard = {
  gate(source: string): SourceGate
  /** 这几个来源的计数；还没有操作过的来源回空闲的计数（上限照样写）。 */
  rates(sources: Iterable<string>): Record<string, RateSnapshot>
}

export function createOpsBoard(options: OpsBoardOptions = {}): OpsBoard {
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? abortable
  const rpmOf = options.rpmOf ?? (() => DEFAULT_RPM)
  const gates = new Map<string, SourceGate>()
  const gate = (source: string) => {
    let found = gates.get(source)
    if (!found) gates.set(source, (found = createGate(rpmOf(source), now, sleep)))
    return found
  }
  return {
    gate,
    rates(sources) {
      const out: Record<string, RateSnapshot> = {}
      for (const source of sources) out[source] = gate(source).snapshot()
      return out
    },
  }
}

/** 一个仓库一块（正式运行只有主范围的仓库；测试车道各有各的仓库，互不串）。 */
const boards = new WeakMap<Warehouse, OpsBoard>()
export function boardOf(warehouse: Warehouse): OpsBoard {
  let found = boards.get(warehouse)
  if (!found) boards.set(warehouse, (found = createOpsBoard()))
  return found
}

// —— 操作本身 ——

export type FillProgress = { done: number; total: number; rows: number; days: number }

export type FillResult = {
  /** 取的区间 [from, to)，毫秒（UTC 日边界）。 */
  from: number
  to: number
  chunks: number
  /** 写进仓库的行数与这些段里的交易日数（按交易日历）。 */
  rows: number
  days: number
  /** 源回 0 行的段：confirmed 交易日历上本来没有交易（已记覆盖），returnedEmpty 该有却回了空（没记覆盖）。 */
  confirmed: number
  returnedEmpty: number
  /** 第一个取不到的段的原因（已记进取数记录，后面的段不再取）；没出错没有这一项。 */
  failed?: string
}

/** 把 [from, to) 按块长一段一段取回来写进仓库（同「重新取」的 refetchRange，多了逐段的进度）。 */
export async function fillRange(
  warehouse: Warehouse,
  source: BackfillSource,
  series: Series,
  range: { from: number; to: number },
  signal: AbortSignal,
  onProgress?: (progress: FillProgress) => void,
  log?: (message: string, error?: unknown) => void,
): Promise<FillResult> {
  const chunks = splitRange(range.from, range.to, CHUNK_DAYS[series.schema])
  const calendar = calendarOfInstrument(series.instrument)
  const result: FillResult = { ...range, chunks: chunks.length, rows: 0, days: 0, confirmed: 0, returnedEmpty: 0 }
  onProgress?.({ done: 0, total: chunks.length, rows: 0, days: 0 })
  const generation = warehouse.generation(series)
  for (const [index, chunk] of chunks.entries()) {
    signal.throwIfAborted()
    const segment = { from: msToNs(chunk.from), to: msToNs(chunk.to) }
    try {
      const done = await fillSegment(warehouse, source, series, segment, signal, log, generation)
      if (done.kind === 'filled') {
        result.rows += done.rows
        result.days += expectedDays(calendar, segment.from, segment.to).length
      } else if (done.reason === 'confirmed-no-data') result.confirmed++
      else result.returnedEmpty++
    } catch (error) {
      if (signal.aborted) throw error
      const reason = error instanceof Error ? error.message : String(error)
      await warehouse.recordFetch(series, { source: source.id, result: 'failed', ...segment, reason }, generation)
      return { ...result, failed: reason }
    }
    onProgress?.({ done: index + 1, total: chunks.length, rows: result.rows, days: result.days })
  }
  return result
}

export type SyncResult = FillResult & {
  kind: 'sync'
  /** 已定版的最后一天；今天没定版（A 股盘中到 15:30）是 pending。 */
  final: string
  pending: string | null
  /** 本机已经到最近的定版日，没有要取的。 */
  upToDate: boolean
}

/** 立即同步：本机最后一根之后到最近一个已定版的交易日（packages/market 的 syncWindow）。 */
export async function syncSeries(
  warehouse: Warehouse,
  source: BackfillSource,
  series: Series,
  now: number,
  signal: AbortSignal,
  onProgress?: (progress: FillProgress) => void,
  log?: (message: string, error?: unknown) => void,
): Promise<SyncResult | null> {
  const coverage = await warehouse.coverage(series)
  const last = coverage[coverage.length - 1]
  if (!last) return null
  const window = syncWindow({
    coveredTo: ms(last.to),
    now,
    calendar: calendarOfInstrument(series.instrument),
    settleMs: DEFAULT_SETTLE_MS,
  })
  const base = { kind: 'sync' as const, final: window.final, pending: window.pending }
  if (window.from >= window.to)
    return {
      ...base,
      upToDate: true,
      from: window.from,
      to: window.from,
      chunks: 0,
      rows: 0,
      days: 0,
      confirmed: 0,
      returnedEmpty: 0,
    }
  const filled = await fillRange(warehouse, source, series, window, signal, onProgress, log)
  return { ...base, upToDate: false, ...filled }
}

export type ExtendResult = FillResult & { kind: 'extend' }

/** 扩展历史：已存的最早一天往前推 value 个 unit（TSP compute_offset），取 [新起点, 原最早)。 */
export async function extendSeries(
  warehouse: Warehouse,
  source: BackfillSource,
  series: Series,
  span: { value: number; unit: ExtendUnit },
  signal: AbortSignal,
  onProgress?: (progress: FillProgress) => void,
  log?: (message: string, error?: unknown) => void,
): Promise<ExtendResult | null> {
  const [first] = await warehouse.coverage(series)
  if (!first) return null
  const earliest = ms(first.from)
  const filled = await fillRange(
    warehouse,
    source,
    series,
    { from: extendStart(earliest, span.value, span.unit), to: earliest },
    signal,
    onProgress,
    log,
  )
  return { kind: 'extend', ...filled }
}

export type ClearResult = {
  kind: 'clear'
  /** 删掉的行数与覆盖区间（毫秒）；没有覆盖是 null。 */
  rows: number
  from: number | null
  to: number | null
}

/** 清除一个序列：先数清删多少（读索引帧，不解压），再删。 */
export async function clearSeries(warehouse: Warehouse, series: Series): Promise<ClearResult | null> {
  const frames = await warehouse.frames(series)
  const coverage = await warehouse.coverage(series)
  if (!(await warehouse.clearSeries(series))) return null
  return {
    kind: 'clear',
    rows: frames.reduce((sum, frame) => sum + frame.rows, 0),
    from: coverage.length > 0 ? ms(coverage[0].from) : null,
    to: coverage.length > 0 ? ms(coverage[coverage.length - 1].to) : null,
  }
}

/** 一个序列的派生数据：kind 是给界面认的编号，recompute 按仓库里现在的数重算，回写了几行。 */
export type Derived = { kind: string; recompute(signal: AbortSignal): Promise<number> }

export type RecomputeResult = { kind: 'recompute'; items: { kind: string; rows: number }[] }

export async function recomputeSeries(derived: readonly Derived[], signal: AbortSignal): Promise<RecomputeResult> {
  const items: RecomputeResult['items'] = []
  for (const item of derived) {
    signal.throwIfAborted()
    items.push({ kind: item.kind, rows: await item.recompute(signal) })
  }
  return { kind: 'recompute', items }
}
