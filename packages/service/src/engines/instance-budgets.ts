// SPDX-License-Identifier: AGPL-3.0-only
// 实例的额度与回撤线（#1479，ADR 0042 第 2、3 条）：额度由服务存、服务校验，界面和引擎都只能经 engine.instance.setBudget 改。
// 过渡期是「事后守」（Nautilus 还没经网关下单，ADR 0042 第 1 条）：服务按引擎快照算每个实例的回撤，碰线就叫引擎暂停并记风控暂停，不在下单前拦。
// 纯逻辑（改额度的结果、回撤的算法）在 @katanaview/market/wire 的 engine-budget.ts；冷却与作废用 @katanaview/execution 的 relaxWindow、relaxPhase（0021 的那一份，传进来）。
// 存档是数据目录下的一个 JSON 文件（原子写：先写临时文件再改名）；读不出来不覆盖原文件，改额度一律拒绝，直到人处理（同风险限额的 unreadable）。

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  applyBudgetChange,
  compareDecimal,
  drawdownReached,
  isWatchedState,
  confirmBudgetChange,
  createPnlMeter,
  EMPTY_BUDGET,
  instanceBudgetSchema,
  settleBudget,
  stepDrawdown,
  type BudgetRecord,
  type DrawdownTrack,
  type EngineBudgetResult,
  type EngineBudgetState,
  type InstanceBudget,
  type RelaxRules,
} from '@katanaview/market/wire/engine-budget'
import {
  ENGINE_STALE_MS,
  type EngineCapField,
  type EngineInstance,
  type EngineLimitGap,
  type EngineSnapshot,
} from '@katanaview/market/wire/engine'
import {
  acceptProposed,
  demandGaps,
  demandRowsOf,
  isLaunchOf,
  isStartOf,
  startRowsOf,
  type CapChange,
  type DemandRow,
  type LimitDemand,
  type StartRow,
} from './instance-demands.ts'

const FORMAT = 1
/**
 * 暂停有了回执以后，这么久之内的「还在跑」不算数：可能是回执前就排着的旧帧；没成的也隔这么久再试。
 * 依据：跟 ENGINE_STALE_MS 是同一个判断。桥每 0.5 秒推一帧，这么久没有新帧就算引擎没回音，回执前排着的旧帧到这时也早该过完。
 * 引擎自己等一条指令也是 3 秒（k-atana snapshot.py 的 instance_command）。一次没成，最多是回执超时（5 秒）加这段才再试。
 */
const PAUSE_SETTLE_MS = ENGINE_STALE_MS
/** 引擎说没挂上以后再看这么久的快照：它每 0.5 秒一帧，真跑起来的早该出现了。依据同 PAUSE_SETTLE_MS。 */
const REFUSED_WATCH_MS = ENGINE_STALE_MS
/**
 * 有仓位这么久还没有浮动盈亏：写日志，界面提示回撤暂时量不全，并且不再把头一个数当起点。
 * 数值待定（测量票 #3216），没有实测过引擎重启后多久收到第一笔报价。取 10 秒的理由：刚连上那几秒没报价是常事，不该提示；
 * 但等数时旧仓位的亏损不算，也不能等太久。取短了多提示、可能多停，取长了漏算的时间更长。
 */
const UNPRICED_WARN_MS = 10_000

type Risk = { at: number; drawdown: string; line: string }
type Stored = { record: BudgetRecord; riskPaused: Risk | null }
/** 一台引擎的一个账户名下的记录。 */
type Section = {
  instances: Record<string, Stored>
  /** 发出去的启动指令要求的限额，还没认出是哪个实例；早先的存档没有。 */
  starts?: StartRow[]
  /** 认出来的实例要求的限额；早先挂上的实例没有。 */
  demands?: DemandRow[]
}
/** 顶层那份是 scope 的（引擎加账户；早先的存档没写，算头一个连上的）；换到别的账户，先前的收进 parked，换回来再拿出来。 */
export type BudgetData = Section & { format: typeof FORMAT; scope?: string | null; parked?: Record<string, Section> }

export type BudgetStorage = {
  load(): { ok: true; data: BudgetData | null } | { ok: false; message: string }
  save(data: BudgetData): void
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function budgetOf(value: unknown): InstanceBudget | null {
  // 早先存过的最大仓位、单笔名义上限丢掉（现在归引擎管）；不丢的话整份存档读不出来，回撤线也跟着失效。
  let kept = value
  if (isRecord(value)) {
    const { maxPosition: _position, maxOrderNotional: _order, ...rest } = value
    kept = rest
  }
  const parsed = instanceBudgetSchema.safeParse(kept)
  return parsed.success ? parsed.data : null
}

/** 读出来的内容对不上格式就是 null（整份当作损坏，不挑着留：额度缺一条比整份拒绝更危险）。 */
export function parseBudgetData(text: string): BudgetData | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(raw) || raw.format !== FORMAT) return null
  const top = parseSection(raw)
  const scope = raw.scope ?? null
  if (!top || (scope !== null && typeof scope !== 'string')) return null
  const parked: Record<string, Section> = {}
  if (raw.parked !== undefined && !isRecord(raw.parked)) return null
  for (const [key, value] of Object.entries(raw.parked ?? {})) {
    const section = parseSection(value)
    if (!section) return null
    parked[key] = section
  }
  return { format: FORMAT, scope, ...top, parked }
}

function parseSection(raw: unknown): Section | null {
  if (!isRecord(raw) || !isRecord(raw.instances)) return null
  const instances: Record<string, Stored> = {}
  for (const [id, value] of Object.entries(raw.instances)) {
    if (!isRecord(value) || !isRecord(value.record)) return null
    const { budget, pending } = value.record
    const live = budget === null ? null : budgetOf(budget)
    if (budget !== null && live === null) return null
    let waiting: BudgetRecord['pending'] = null
    if (pending !== null) {
      const proposed = isRecord(pending) ? budgetOf(pending.budget) : null
      if (!isRecord(pending) || !proposed) return null
      const { createdAt, confirmableAt, expiresAt } = pending
      if (typeof createdAt !== 'number' || typeof confirmableAt !== 'number' || typeof expiresAt !== 'number')
        return null
      waiting = { budget: proposed, createdAt, confirmableAt, expiresAt }
    }
    let risk: Risk | null = null
    if (value.riskPaused !== null) {
      const r = value.riskPaused
      if (!isRecord(r) || typeof r.at !== 'number' || typeof r.drawdown !== 'string' || typeof r.line !== 'string')
        return null
      risk = { at: r.at, drawdown: r.drawdown, line: r.line }
    }
    instances[id] = { record: { budget: live, pending: waiting }, riskPaused: risk }
  }
  const starts = startRowsOf(raw.starts)
  const demands = demandRowsOf(raw.demands)
  return starts && demands ? { instances, starts, demands } : null
}

/** 数据目录下的 JSON 文件；没有文件是 null（还没设过）。 */
export function createBudgetFileStorage(path: string): BudgetStorage {
  return {
    load() {
      let text: string
      try {
        text = readFileSync(path, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, data: null }
        return { ok: false, message: `cannot read ${path}: ${String(error)}` }
      }
      const data = parseBudgetData(text)
      return data
        ? { ok: true, data }
        : { ok: false, message: `${path} is not a valid budget file; it was left untouched` }
    },
    save(data) {
      mkdirSync(dirname(path), { recursive: true })
      const temp = `${path}.${process.pid}.tmp`
      writeFileSync(temp, JSON.stringify(data), 'utf8')
      renameSync(temp, path)
    },
  }
}

export type InstanceBudgets = {
  /** 每个有额度记录的实例的状态（界面用），到点的放宽先换上。这条连接还没认过账户时不给存着的，快照里的实例都写明不知道。 */
  states(snapshot: EngineSnapshot | null): Record<string, EngineBudgetState>
  /** 这条连接上引擎报过账户没有；没报过就说不清实例是谁的，加仓单一律不放行。之后哪一帧漏报，沿用上次的。 */
  known(): boolean
  /** 记着回撤碰线叫停的实例；拦单要用。 */
  riskPaused(id: string): boolean
  set(id: string, budget: InstanceBudget): EngineBudgetResult
  /** 发启动指令之前把要求的限额写进存档。写成是 null，写不成是原因（那就不能启动）。 */
  begin(start: StartRow): string | null
  /** 引擎说没挂上：它可能先跑起来、后面哪步才失败，所以再看几秒快照，还没有这个实例才删掉要求。 */
  abandon(start: StartRow): void
  /**
   * 认出这次启动挂上的是哪个实例：要求记到它名下，回撤线生效；同编号的旧记录（在别处删掉的实例留下的）直接换掉。
   * 已经认过的不再动（人可能改过）。
   */
  bind(start: StartRow, id: string): void
  /** 这次启动认出来的实例；回撤线没存上时 error 是原因。还没认出来是 undefined。 */
  bound(start: StartRow): { id: string; error?: string } | undefined
  /**
   * 引擎来了一帧：换到它的账户的那份记录，认出还没结果的启动。先于 observe 调，回撤线从这一帧就生效。
   * false：刚连上还没报账户，不知道这些实例该拿哪份记录比，这一帧先不比。
   */
  recognize(snapshot: EngineSnapshot): boolean
  /** 存档读不出来的原因：谁要求过什么都不知道，只能都不让跑。读得出来是 null；每一帧会再读一次。 */
  unreadable(): string | null
  /** 同名的上一次启动还没认出实例：unanswered 没等到回执，refused 引擎说没挂上、还在看快照里有没有它。没有是 null。 */
  awaiting(name: string): 'unanswered' | 'refused' | null
  /** 最近一帧报了账户，人才能改、删、恢复。false：账户不明，一律拒收，免得改到别的账户的记录上。 */
  ready(): boolean
  /** 实例眼下的限额比要求的松在哪几项；没有记录（老实例）或都对得上是空数组。instance 为空：引擎还没报它。 */
  gaps(id: string, instance: EngineInstance | undefined): EngineLimitGap[]
  /** 实例要求的限额；没有记录是 null。 */
  demandOf(id: string): LimitDemand | null
  /** 人确认了这些放宽，指令正要发：先记下，引擎报出这个数时才换掉要求。写不成返回原因，那就别发。 */
  propose(id: string, values: CapChange): string | null
  /** 这个编号现在这份要求的身份；删了重建后不同。 */
  birthOf(id: string): object | undefined
  /** 改限额的指令有了结果：fields 的放宽不再等；applied 是引擎说已经生效的数，要求换成它。写不成返回原因（内存里照新的算，之后再补写）。 */
  settleCaps(id: string, fields: readonly EngineCapField[], applied: CapChange): string | null
  /** 确认冷却到了的放宽（0021 的第二次确认）。 */
  confirm(id: string): EngineBudgetResult
  /**
   * 引擎来了一帧：到点的放宽换上，算每个实例的回撤，碰线的记风控暂停并返回（调用方去叫引擎暂停）。
   * 只在实例运行或只停开仓、而且有额度、还没记风控暂停时才算碰线。
   *
   * 已经记了风控暂停、实例却在跑：
   * - 这条连接上见过它已暂停，之后又跑起来：引擎没重启过，只能是人在别处恢复的，清掉记录、重新量回撤。
   * - 没见过它已暂停（引擎或服务重启过，旧引擎不记暂停，k-atana#3852）：再返回一次，重新暂停。断线期间有人恢复的也走这里，分不清时宁可多停一次。
   */
  observe(snapshot: EngineSnapshot): { pauses: { id: string; drawdown: string; line: string }[]; changed: boolean }
  /** 引擎回执说暂停成了。observe 返回的每一个都要用 pauseAcked 或 pauseFailed 了结，没了结之前不会再返回它。 */
  pauseAcked(id: string): void
  /** 叫引擎暂停没成（被拒或回执超时）：记录留着，隔几秒还在跑就再试。引擎可能已经停住只是回执没到，所以不能清记录。 */
  pauseFailed(id: string): void
  /** 与引擎的连接断了：再连上的可能是重启过的引擎。等着回执的暂停当作没了结，记录留着，连上后照样拦。 */
  disconnected(): void
  /** 实例恢复了或停了：风控暂停的记录清掉；回撤从恢复那一刻重新量（高点不追溯）。 */
  released(id: string): void
  /** 实例删了：额度、回撤和要求的记录都删掉。 */
  forget(id: string): void
}

export function createInstanceBudgets({
  storage,
  now,
  relax,
  log,
}: {
  storage?: BudgetStorage
  now: () => number
  relax: RelaxRules
  log?: (message: string, error?: unknown) => void
}): InstanceBudgets {
  const loaded = storage?.load() ?? { ok: true as const, data: null }
  let unreadable = loaded.ok ? null : loaded.message
  if (!loaded.ok) log?.(`engine budgets are unreadable: ${loaded.message}`)
  const instances = new Map<string, Stored>()
  const tracks = new Map<string, DrawdownTrack>()
  const meters = new Map<string, ReturnType<typeof createPnlMeter>>()
  const drawdowns = new Map<string, string>()
  /** 叫引擎暂停的进度：值是有结果的时刻，null 是还在等回执。 */
  const sent = new Map<string, number | null>()
  /** 记了风控暂停、这条连接上也见过它「已暂停」的实例。「已停止」不算：旧引擎刚起来时策略还没启动，先报一帧已停止。 */
  const held = new Set<string>()
  /** 有仓位没有浮动盈亏的实例：从什么时候起、缺哪些品种、是不是已经等过了头。 */
  const missing = new Map<string, { since: number; overdue: boolean; unpriced: string[] }>()
  let starts: readonly StartRow[] = []
  let demands: readonly DemandRow[] = []
  const boundStarts = new WeakMap<StartRow, { id: string; error?: string }>()
  /** 引擎说没挂上的启动：什么时候说的。 */
  const refused = new Map<StartRow, number>()
  let scope: string | null = null
  /** 存档里现在的内容。 */
  let saved = ''
  /** 这条连接上引擎报过账户没有。 */
  let scoped = false
  /** 最近一帧报没报账户：没报时说不清实例是哪个账户的，不删、不恢复、不改。 */
  let reported = false
  /** 每个编号现在这份要求是哪一次记下的：删了重建就换，旧实例晚到的回执据此认出来。 */
  const births = new Map<string, object>()
  /** 刚认出来、快照里还没见到在跑的编号：这时帧里没有它不算被删了。 */
  const arriving = new Set<string>()
  const parked = new Map<string, Section>()
  const section = () => ({ instances: Object.fromEntries(instances), starts: [...starts], demands: [...demands] })
  const contents = (): BudgetData => ({
    format: FORMAT,
    scope,
    ...section(),
    parked: Object.fromEntries(parked),
  })
  const load = (from: Section | null | undefined) => {
    instances.clear()
    for (const [id, stored] of Object.entries(from?.instances ?? {})) instances.set(id, stored)
    starts = from?.starts ?? []
    demands = from?.demands ?? []
  }
  const adopt = (data: BudgetData | null) => {
    load(data)
    scope = data?.scope ?? null
    for (const [key, value] of Object.entries(data?.parked ?? {})) parked.set(key, value)
  }
  /** 换到这台引擎的这个账户的那份记录。 */
  const enter = (next: string) => {
    if (scope !== null && scope !== next) {
      parked.set(scope, section())
      load(parked.get(next))
      parked.delete(next)
      for (const map of [tracks, meters, drawdowns, sent, held, missing, arriving]) map.clear()
    }
    const first = scope === null && instances.size === 0 && starts.length === 0
    scope = next
    if (first) saved = JSON.stringify(contents()) // 还什么都没记，不为账户名写一份存档
  }
  if (loaded.ok) adopt(loaded.data)
  saved = JSON.stringify(contents())
  /** 上次写不成的原因：同一个原因只记一次日志。 */
  let failing: string | null = null

  /** 写进存档；写成是 null，写不成是原因。 */
  const write = (): string | null => {
    if (unreadable !== null) return `the budget store is unreadable, nothing was changed: ${unreadable}`
    try {
      storage?.save(contents())
      saved = JSON.stringify(contents())
      failing = null
      return null
    } catch (error) {
      if (failing !== String(error)) log?.('could not save engine budgets', error)
      failing = String(error)
      return `could not write the budget store, nothing was changed: ${String(error)}`
    }
  }
  /** 有没写进去的就写；写不成的下一帧再写。 */
  const save = (): boolean => {
    if (JSON.stringify(contents()) === saved) return false
    if (unreadable === null) write()
    return true
  }
  /** 人改的额度：写进存档才算数，写不成就退回原样。写成是 null。换了回撤线的，要求的那条跟着换。 */
  const commit = (id: string, next: Stored): { ok: false; message: string } | null => {
    const before = instances.get(id)
    const asked = demands
    const line = next.record.budget?.drawdownStop
    if (line !== undefined && line !== before?.record.budget?.drawdownStop)
      demands = demands.map((row) => (row.id === id ? { ...row, demand: { ...row.demand, drawdownStop: line } } : row))
    instances.set(id, next)
    const message = write()
    if (message === null) return null
    demands = asked
    if (before) instances.set(id, before)
    else instances.delete(id)
    return { ok: false, message }
  }
  /** 回撤从下一帧重新量。 */
  const remeasure = (id: string) => {
    tracks.delete(id)
    meters.delete(id)
    missing.delete(id)
  }
  /** 量这一帧。没量全的照样比回撤线，只是不抬高高点；缺得久了写日志，界面上也提示。 */
  const measure = (id: string, snapshot: EngineSnapshot, at: number) => {
    const meter = meters.get(id) ?? createPnlMeter(id)
    meters.set(id, meter)
    const before = missing.get(id)
    // 时钟往回拨过（差值是负的）算等够了。
    const waited = before !== undefined && (at < before.since || at - before.since >= UNPRICED_WARN_MS)
    const overdue = before?.overdue || waited
    const { pnl, unpriced } = meter(snapshot, overdue)
    const step = stepDrawdown(tracks.get(id) ?? null, pnl, unpriced.length === 0)
    tracks.set(id, step.track)
    if (unpriced.length === 0) missing.delete(id)
    else missing.set(id, { since: before?.since ?? at, overdue, unpriced })
    if (overdue && !before?.overdue && unpriced.length > 0)
      log?.(`the drawdown of ${id} is incomplete: no unrealized PnL for ${unpriced.join(', ')}`)
    const shown = (entry?: { overdue: boolean; unpriced: string[] }) => (entry?.overdue ? entry.unpriced.join() : '')
    const changed = drawdowns.get(id) !== step.drawdown || shown(before) !== shown(missing.get(id))
    drawdowns.set(id, step.drawdown)
    return { drawdown: step.drawdown, changed }
  }
  const settle = (id: string) => {
    if (sent.has(id)) sent.set(id, now()) // 没有的：断线或恢复，早就了结了
  }
  const clearRisk = (id: string) => {
    const stored = instances.get(id)
    if (stored?.riskPaused) instances.set(id, { ...stored, riskPaused: null })
    sent.delete(id)
    held.delete(id)
  }
  const forget = (id: string) => {
    instances.delete(id)
    sent.delete(id)
    held.delete(id)
    remeasure(id)
    drawdowns.delete(id)
  }
  const bind = (start: StartRow, id: string) => {
    if (!starts.includes(start)) return
    const { name, demand, launch } = start
    starts = starts.filter((row) => row.name !== name)
    demands = [...demands.filter((row) => row.id !== id), { id, demand, proposed: {}, launch }]
    births.set(id, {})
    arriving.add(id)
    forget(id)
    // 回撤线没存上：要求照样记着（存档里还是启动前写的那份），补上之前不让它跑。
    const failed =
      demand.drawdownStop === null
        ? null
        : commit(id, { record: { budget: { drawdownStop: demand.drawdownStop }, pending: null }, riskPaused: null })
    boundStarts.set(start, { id, ...(failed ? { error: failed.message } : {}) })
    save()
  }
  /**
   * 编号会被复用：实例从清单里没了、停掉以后同名又跑起来，或者策略、品种对不上，就不再认那份回测凭据。
   * 要求的限额照旧留着，宁可多管。
   */
  const dropStaleLaunches = (snapshot: EngineSnapshot) => {
    demands = demands.map((row) => {
      const found = snapshot.instances.find((item) => item.id === row.id)
      const running = found !== undefined && found.state !== 'stopped'
      const fresh = arriving.has(row.id)
      // 已停止的那行可能是同名的旧实例，新的还没报上来
      if (running) arriving.delete(row.id)
      if (!row.launch || arriving.has(row.id)) return row
      if (!found || !isLaunchOf(row.launch, found) || (running && row.ended)) return { ...row, launch: null }
      // 服务亲眼看着它起来的才记版本；记过的不改，引擎换了版本界面拿它比得出来
      if (running && fresh && row.launch.version === undefined)
        return { ...row, launch: { ...row.launch, version: found.catalogVersion } }
      return running || row.ended ? row : { ...row, ended: true }
    })
  }
  const entry = (id: string): Stored => instances.get(id) ?? { record: EMPTY_BUDGET, riskPaused: null }

  const ready = () => scoped && reported
  const gaps = (id: string, instance: EngineInstance | undefined): EngineLimitGap[] => {
    const row = demands.find((item) => item.id === id)
    return row ? demandGaps(row.demand, instance?.ownLimits, instances.get(id)?.record.budget ?? null) : []
  }

  return {
    known: () => scoped,
    riskPaused: (id) => !!instances.get(id)?.riskPaused,
    states(snapshot) {
      const at = now()
      const out: Record<string, EngineBudgetState> = {}
      const why = unreadable !== null ? 'archive' : scoped ? null : 'account'
      if (why !== null) {
        for (const { id } of snapshot?.instances ?? [])
          out[id] = { budget: null, pending: null, drawdown: null, riskPaused: null, unpriced: [], unknown: why }
        return out
      }
      const ids = new Set([...instances.keys(), ...drawdowns.keys()])
      for (const id of ids) {
        const { record: raw, riskPaused } = entry(id)
        const record = settleBudget(raw, at, relax)
        out[id] = {
          budget: record.budget,
          pending: record.pending
            ? {
                budget: record.pending.budget,
                confirmableAt: record.pending.confirmableAt,
                expiresAt: record.pending.expiresAt,
              }
            : null,
          drawdown: drawdowns.get(id) ?? null,
          riskPaused,
          unpriced: missing.get(id)?.overdue ? missing.get(id)!.unpriced : [],
          launch: demands.find((row) => row.id === id)?.launch ?? null,
        }
        const seen = snapshot?.instances.find((item) => item.id === id)
        const short = seen ? gaps(id, seen) : []
        if (short.length > 0) out[id].limitsMissing = short
      }
      return out
    },
    begin(start) {
      const before = starts
      starts = [...starts, start]
      const message = write()
      if (message !== null) starts = before
      return message
    },
    abandon(start) {
      if (starts.includes(start)) refused.set(start, now())
    },
    bind,
    bound: (start) => boundStarts.get(start),
    unreadable: () => unreadable,
    awaiting(name) {
      const same = starts.filter((row) => row.name === name)
      if (same.length === 0) return null
      return same.some((row) => refused.has(row)) ? 'refused' : 'unanswered'
    },
    ready,
    birthOf: (id) => births.get(id),
    recognize(snapshot) {
      const { accountId } = snapshot.account
      reported = accountId !== null && accountId !== undefined && accountId !== ''
      if (unreadable !== null) {
        const again = storage?.load()
        if (!again?.ok) {
          scoped ||= reported
          return true
        }
        unreadable = null
        scoped = false // 刚读出来的可能是别的账户的，等这一帧认
        adopt(again.data)
        saved = JSON.stringify(contents())
      }
      if (accountId) {
        enter(`${snapshot.engine.node}|${accountId}`)
        scoped = true
      } else if (!scoped) return false
      for (const instance of snapshot.instances) {
        // 同名的发过几次：认最近一次
        const start = starts.findLast((row) => isStartOf(row, instance))
        if (start) bind(start, instance.id)
        demands = demands.map((row) => (row.id === instance.id ? acceptProposed(row, instance.ownLimits) : row))
      }
      // 引擎停着、在收尾时清单不全，不拿它判断谁没了
      if (reported && snapshot.engine.state === 'running' && !snapshot.engine.halted) dropStaleLaunches(snapshot)
      // 发指令时就在的实例后来没了：编号空出来，之后再出现的是新的
      for (const row of starts) row.known = row.known.filter((id) => snapshot.instances.some((item) => item.id === id))
      for (const [start, at] of refused)
        if (now() < at || now() - at >= REFUSED_WATCH_MS) {
          refused.delete(start)
          starts = starts.filter((row) => row !== start)
        }
      save()
      return true
    },
    gaps,
    demandOf: (id) => demands.find((row) => row.id === id)?.demand ?? null,
    propose(id, values) {
      if (Object.keys(values).length === 0 || !demands.some((row) => row.id === id)) return null
      const before = demands
      demands = demands.map((row) => (row.id === id ? { ...row, proposed: { ...row.proposed, ...values } } : row))
      const message = write()
      if (message !== null) demands = before
      return message
    },
    settleCaps(id, fields, applied) {
      const before = JSON.stringify(demands)
      demands = demands.map((row) => {
        if (row.id !== id) return row
        const proposed = { ...row.proposed }
        for (const field of fields) delete proposed[field]
        return { ...row, demand: { ...row.demand, ...applied }, proposed }
      })
      return JSON.stringify(demands) === before ? null : write()
    },
    set(id, budget) {
      const stored = entry(id)
      // 要求的那条线没存上：补一样的或更紧的立刻算；想放宽，先按要求的那条管着，照样要等冷却。
      const asked = demands.find((row) => row.id === id)?.demand.drawdownStop
      const looser = asked != null && compareDecimal(budget.drawdownStop, asked) > 0
      const record =
        stored.record.budget === null && looser ? { budget: { drawdownStop: asked }, pending: null } : stored.record
      const result = applyBudgetChange(record, budget, now(), relax)
      if (!result.ok) return result
      const failed = commit(id, { ...stored, record: result.record })
      if (failed) return failed
      return {
        ok: true,
        effect: result.effect,
        ...(result.pending ? { confirmableAt: result.pending.confirmableAt, expiresAt: result.pending.expiresAt } : {}),
      }
    },
    confirm(id) {
      const stored = entry(id)
      const result = confirmBudgetChange(stored.record, now(), relax)
      if (!result.ok) return result
      return commit(id, { ...stored, record: result.record }) ?? { ok: true, effect: 'applied' }
    },
    observe(snapshot) {
      const at = now()
      const pauses: { id: string; drawdown: string; line: string }[] = []
      let changed = false
      for (const instance of snapshot.instances) {
        const stored = entry(instance.id)
        const settled = settleBudget(stored.record, at, relax)
        if (settled !== stored.record) {
          instances.set(instance.id, { ...stored, record: settled })
          changed = true
        }
        const trading = instance.state === 'running' || instance.state === 'entries_stopped'
        if (trading && held.has(instance.id)) {
          clearRisk(instance.id)
          remeasure(instance.id)
          changed = true
        }
        // 状态不认识的实例可能还在交易：照样看回撤、碰线照样叫停，但不当它「又跑起来了」去清风控记录。
        const watched = isWatchedState(instance.state)
        const step = measure(instance.id, snapshot, at)
        if (step.changed) changed = true
        const { budget } = settled
        const current = entry(instance.id)
        if (current.riskPaused) {
          if (instance.state === 'paused') {
            held.add(instance.id) // 看到它停住就算停成了，不等回执：之后再跑起来走上面那条，连没回执的那次一起清掉
          } else if (watched) {
            const last = sent.get(instance.id)
            if (last === null) continue
            // 时钟往回拨过（差值是负的）算等够了，不然要等到追上才再拦。
            if (last !== undefined && at >= last && at - last < PAUSE_SETTLE_MS) continue
            sent.set(instance.id, null)
            pauses.push({ id: instance.id, drawdown: current.riskPaused.drawdown, line: current.riskPaused.line })
          }
        } else if (budget && watched && drawdownReached(step.drawdown, budget.drawdownStop)) {
          instances.set(instance.id, {
            ...current,
            riskPaused: { at, drawdown: step.drawdown, line: budget.drawdownStop },
          })
          sent.set(instance.id, null)
          pauses.push({ id: instance.id, drawdown: step.drawdown, line: budget.drawdownStop })
          changed = true
        }
      }
      if (save()) changed = true
      return { pauses, changed }
    },
    pauseAcked: settle,
    pauseFailed: settle,
    disconnected() {
      sent.clear()
      held.clear()
      missing.clear() // 断着的时间不算在等行情里
      scoped = false
    },
    released(id) {
      clearRisk(id)
      remeasure(id)
      save()
    },
    forget(id) {
      forget(id)
      demands = demands.filter((row) => row.id !== id)
      births.set(id, {})
      save()
    },
  }
}
