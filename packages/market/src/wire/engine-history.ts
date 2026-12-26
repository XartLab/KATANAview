// SPDX-License-Identifier: AGPL-3.0-only
import { ENGINE_STALE_MS, type EngineDecision, type EngineInstanceState } from './engine.ts'

// 引擎运行记录的规则与形状（服务记、界面画，两边共用）。规则的出处是合约
// docs/architecture/quant/contract/katana.service.history.vdmsl，这里的函数和它同名同义；改规则先改合约。

/** 前后两帧隔多久还算接得上（合约 maxGapMs，同快照有效期）。 */
export const HISTORY_GAP_MS = ENGINE_STALE_MS
/** 留多久、一共多大（合约 maxAgeMs、maxBytes）。 */
export const HISTORY_MAX_AGE_MS = 30 * 24 * 3_600_000
export const HISTORY_MAX_BYTES = 32 * 1024 * 1024
/** 界面一次最多看多长。 */
export const HISTORY_MAX_RANGE_MS = 7 * 24 * 3_600_000

export type HistoryFrame = { source: string; beat: number | null; at: number }

/** 连上后的头一帧可能是引擎补发的旧帧，引擎的时刻没变的是重发：都不算依据。 */
export const isEvidence = (prior: HistoryFrame | null, next: HistoryFrame): boolean =>
  prior !== null && prior.source === next.source && prior.beat !== next.beat

export const joins = (last: { source: string; until: number }, frame: Pick<HistoryFrame, 'source' | 'at'>): boolean =>
  last.source === frame.source && Math.abs(frame.at - last.until) <= HISTORY_GAP_MS

/** 从最旧的整份删起，不超龄也不超量就停；最后一份（正在写）不删。返回留下的。 */
export function keepFiles<File extends { lastAt: number; bytes: number }>(files: readonly File[], now: number): File[] {
  let total = files.reduce((sum, file) => sum + file.bytes, 0)
  let from = 0
  while (from < files.length - 1 && (total > HISTORY_MAX_BYTES || now - files[from].lastAt > HISTORY_MAX_AGE_MS)) {
    total -= files[from].bytes
    from += 1
  }
  return files.slice(from)
}

// ---- 服务给界面的 ----

/** 实例的一段状态。engine_stopped 是引擎还在回话、但整台停着。 */
export type HistoryCondition = {
  state: EngineInstanceState | 'engine_stopped'
  account: string
  /** 能不能开仓；老引擎不说是 null。 */
  canOpen: boolean | null
  /** 不能开仓（或整台停着）的原话，取这一段开头那句。 */
  reason: string | null
}
export type HistorySpan = { since: number; until: number }
export type HistoryLeg = { instrumentId: string; side: string; quantity: string }

export type HistoryInstance = {
  id: string
  symbols: string[]
  /** 按写入先后排，重叠时后面的为准。 */
  spans: (HistorySpan & HistoryCondition)[]
  positions: { at: number; legs: HistoryLeg[] }[]
  /** 策略对 K 线的决定，原因换了才记一条。 */
  decisions: { at: number; decision: EngineDecision }[]
  /** 约每分钟一个数。 */
  pnl: { at: number; unrealized: string | null; today: string | null }[]
  /** 新冒出来的策略报错；连上那一刻已经在的不知道时间，不列。 */
  errors: { at: number; text: string }[]
}

export type EngineHistory = {
  /** 服务答这一问的时刻。 */
  at: number
  service: HistorySpan[]
  engine: HistorySpan[]
  instances: HistoryInstance[]
  /** 账户权益，约每分钟一个；引擎没给是 null。 */
  equity: { at: number; equity: string | null; currency: string | null }[]
  /** 眼下没在记的原因；正常是 null。 */
  broken: string | null
}

// ---- 读 ----

/** no-record 服务没开或记录已清掉；no-engine 收不到引擎；not-there 引擎在但没有这个实例。 */
export type HistoryReading = 'no-record' | 'no-engine' | 'not-there' | HistoryCondition
export type HistorySegment = HistorySpan & { reading: HistoryReading }

const covers = (span: HistorySpan, at: number) => span.since <= at && at <= span.until

/** 某一刻的状态：只有盖住这一刻的段才说得出，后写的为准。 */
export function readingAt(
  history: Pick<EngineHistory, 'service' | 'engine'>,
  instance: Pick<HistoryInstance, 'spans'> | undefined,
  at: number,
): HistoryReading {
  const hit = instance?.spans.filter((span) => covers(span, at)).at(-1)
  if (hit) return { state: hit.state, account: hit.account, canOpen: hit.canOpen, reason: hit.reason }
  if (history.engine.some((span) => covers(span, at))) return 'not-there'
  return history.service.some((span) => covers(span, at)) ? 'no-engine' : 'no-record'
}

/** 把 [from, to] 切成首尾相接的段，每段里 readingAt 处处一样；相邻同样的并成一段。 */
export function segmentsOf(
  history: Pick<EngineHistory, 'service' | 'engine'>,
  instance: Pick<HistoryInstance, 'spans'> | undefined,
  from: number,
  to: number,
): HistorySegment[] {
  if (to <= from) return []
  const all = [...history.service, ...history.engine, ...(instance?.spans ?? [])]
  const clip = (at: number) => Math.min(to, Math.max(from, at))
  const edges = [...new Set([from, to, ...all.flatMap((span) => [clip(span.since), clip(span.until)])])].sort(
    (a, b) => a - b,
  )
  const index = new Map(edges.map((at, i) => [at, i]))
  const cells: HistoryReading[] = Array.from({ length: edges.length - 1 }, () => 'no-record')
  const paint = (span: HistorySpan, reading: HistoryReading) => {
    if (span.until <= from || span.since >= to) return
    cells.fill(reading, index.get(clip(span.since)), index.get(clip(span.until)))
  }
  for (const span of history.service) paint(span, 'no-engine')
  for (const span of history.engine) paint(span, 'not-there')
  for (const { since, until, ...condition } of instance?.spans ?? []) paint({ since, until }, condition)
  const out: HistorySegment[] = []
  cells.forEach((reading, i) => {
    const last = out.at(-1)
    if (last && sameReading(last.reading, reading)) last.until = edges[i + 1]
    else out.push({ since: edges[i], until: edges[i + 1], reading })
  })
  return out
}

/** 原因里的数字会一直变（「缺 13:01 到 13:05」），只差数字的算同一条。 */
export const reasonKey = (reason: string | null): string => (reason ?? '').replace(/\d+(\.\d+)?/g, '#')

export const conditionKey = (c: HistoryCondition): string =>
  JSON.stringify([c.state, c.account, c.canOpen, reasonKey(c.reason)])

const sameReading = (a: HistoryReading, b: HistoryReading): boolean =>
  a === b || (typeof a === 'object' && typeof b === 'object' && conditionKey(a) === conditionKey(b))

/** 某一刻之前（含）最后记下的一条。 */
export const latestAt = <Row extends { at: number }>(rows: readonly Row[], at: number): Row | undefined =>
  rows.filter((row) => row.at <= at).at(-1)

/** 开仓被谁拦了：引擎只给一句中文，按 k-atana snapshot._entry_block 的写法归类（2026-12-26 读 49ed53771）。认不得的归 other。 */
export const BLOCK_KINDS = [
  ['drawdown', /回撤/],
  ['streak', /连亏/],
  ['data', /^行情断着|读取失败|缺价|没有报价/],
  ['warming', /指标还没热好/],
  ['claim', /认领/],
  ['reconcile', /对账/],
  ['stopped', /^引擎已停止|已停用|只减不加|策略已锁/],
] as const
export type BlockKind = (typeof BLOCK_KINDS)[number][0] | 'other'

/** 在跑却不能开仓时是哪一类；没被拦、本来就停着的是 null。 */
export function blockKind(reading: HistoryReading): BlockKind | null {
  if (typeof reading !== 'object' || reading.state !== 'running' || reading.canOpen !== false) return null
  return BLOCK_KINDS.find(([, pattern]) => pattern.test(reading.reason ?? ''))?.[0] ?? 'other'
}
