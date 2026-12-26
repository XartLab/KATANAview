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
  demandGaps,
  demandRowsOf,
  isStartOf,
  sameAccount,
  startRowsOf,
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
/**
 * 有仓位这么久还没有浮动盈亏：写日志，界面提示回撤暂时量不全，并且不再把头一个数当起点。
 * 数值待定（测量票 #3216），没有实测过引擎重启后多久收到第一笔报价。取 10 秒的理由：刚连上那几秒没报价是常事，不该提示；
 * 但等数时旧仓位的亏损不算，也不能等太久。取短了多提示、可能多停，取长了漏算的时间更长。
 */
const UNPRICED_WARN_MS = 10_000

type Risk = { at: number; drawdown: string; line: string }
type Stored = { record: BudgetRecord; riskPaused: Risk | null }
export type BudgetData = {
  format: typeof FORMAT
  instances: Record<string, Stored>
  /** 发出去的启动指令要求的限额，还没认出是哪个实例；早先的存档没有。 */
  starts?: StartRow[]
  /** 认出来的实例要求的限额；早先挂上的实例没有。 */
  demands?: DemandRow[]
}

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
  if (!isRecord(raw) || raw.format !== FORMAT || !isRecord(raw.instances)) return null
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
  return starts && demands ? { format: FORMAT, instances, starts, demands } : null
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
  /** 每个有额度记录的实例的状态（界面用）；传入眼下的墙钟，到点的放宽先换上。 */
  states(): Record<string, EngineBudgetState>
  set(id: string, budget: InstanceBudget): EngineBudgetResult
  /** 发启动指令之前把要求的限额写进存档。写成是 null，写不成是原因（那就不能启动）。 */
  begin(start: StartRow): string | null
  /** 引擎说了没挂上：这次的要求删掉。已经认出实例的不动。 */
  abandon(start: StartRow): void
  /**
   * 认出这次启动挂上的是哪个实例：要求记到它名下，回撤线生效；同编号的旧记录（在别处删掉的实例留下的）直接换掉。
   * 已经认过的不再动（人可能改过）。
   */
  bind(start: StartRow, id: string): void
  /** 这次启动认出来的实例；回撤线没存上时 error 是原因。还没认出来是 undefined。 */
  bound(start: StartRow): { id: string; error?: string } | undefined
  /** 引擎来了一帧：从里面认出还没结果的启动。先于 observe 调，回撤线从这一帧就生效。 */
  recognize(snapshot: EngineSnapshot): void
  /** 存档读不出来的原因：谁要求过什么都不知道，只能都不让跑。读得出来是 null；每一帧会再读一次。 */
  unreadable(): string | null
  /** 同名的上一次启动还没认出实例。 */
  awaiting(start: StartRow): boolean
  /** 实例眼下的限额比要求的松在哪几项；没有记录（老实例）或都对得上是空数组。instance 为空：引擎还没报它。 */
  gaps(engine: string | null, id: string, instance: EngineInstance | undefined): EngineLimitGap[]
  /** 实例要求的两项名义上限；没有记录是 null。 */
  demandOf(engine: string, id: string): LimitDemand | null
  /** 人改了两项名义上限，要求跟着改。写不成返回原因、不改；force 时引擎已经照做，存不下也按新的算。 */
  demand(
    engine: string,
    id: string,
    values: Partial<Record<EngineCapField, string | null>>,
    force?: boolean,
  ): string | null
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
  const contents = (): BudgetData => ({
    format: FORMAT,
    instances: Object.fromEntries(instances),
    starts: [...starts],
    demands: [...demands],
  })
  const adopt = (data: BudgetData | null) => {
    for (const [id, stored] of Object.entries(data?.instances ?? {})) instances.set(id, stored)
    starts = data?.starts ?? []
    demands = data?.demands ?? []
  }
  if (loaded.ok) adopt(loaded.data)
  let saved = JSON.stringify(contents())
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
    const { engine, account, name, demand } = start
    starts = starts.filter((row) => row.engine !== engine || row.name !== name || !sameAccount(row.account, account))
    demands = [...demands.filter((row) => row.engine !== engine || row.id !== id), { engine, account, id, demand }]
    forget(id)
    // 回撤线没存上：要求照样记着（存档里还是启动前写的那份），补上之前不让它跑。
    const failed =
      demand.drawdownStop === null
        ? null
        : commit(id, { record: { budget: { drawdownStop: demand.drawdownStop }, pending: null }, riskPaused: null })
    boundStarts.set(start, { id, ...(failed ? { error: failed.message } : {}) })
    save()
  }
  const entry = (id: string): Stored => instances.get(id) ?? { record: EMPTY_BUDGET, riskPaused: null }

  return {
    states() {
      const at = now()
      const out: Record<string, EngineBudgetState> = {}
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
        }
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
      starts = starts.filter((row) => row !== start)
      save()
    },
    bind,
    bound: (start) => boundStarts.get(start),
    unreadable: () => unreadable,
    awaiting: (start) =>
      starts.some(
        (row) => row.engine === start.engine && row.name === start.name && sameAccount(row.account, start.account),
      ),
    recognize(snapshot) {
      if (unreadable !== null) {
        const again = storage?.load()
        if (!again?.ok) return
        unreadable = null
        adopt(again.data)
        saved = JSON.stringify(contents())
      }
      const { node } = snapshot.engine
      for (const instance of snapshot.instances) {
        // 同名的发过几次：认最近一次
        const start = starts.findLast((row) => isStartOf(row, node, instance))
        if (start) bind(start, instance.id)
        const row = demands.find((item) => item.engine === node && item.id === instance.id)
        if (row && row.account === null && instance.account)
          demands = demands.map((item) => (item === row ? { ...row, account: instance.account } : item))
      }
      // 发指令时就在的实例后来没了：编号空出来，之后再出现的是新的
      for (const row of starts)
        if (row.engine === node) row.known = row.known.filter((id) => snapshot.instances.some((item) => item.id === id))
      save()
    },
    gaps(engine, id, instance) {
      const row = demands.find(
        (item) =>
          item.id === id &&
          (engine === null || item.engine === engine) &&
          (!instance || sameAccount(item.account, instance.account)),
      )
      return row ? demandGaps(row.demand, instance?.ownLimits, instances.get(id)?.record.budget ?? null) : []
    },
    demandOf: (engine, id) => demands.find((row) => row.engine === engine && row.id === id)?.demand ?? null,
    demand(engine, id, values, force = false) {
      const before = demands
      demands = demands.map((row) =>
        row.engine === engine && row.id === id ? { ...row, demand: { ...row.demand, ...values } } : row,
      )
      if (JSON.stringify(demands) === JSON.stringify(before)) return null
      const message = write()
      if (message !== null && !force) demands = before
      return message
    },
    set(id, budget) {
      const stored = entry(id)
      const result = applyBudgetChange(stored.record, budget, now(), relax)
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
        const watched = trading || instance.state === 'unknown'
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
        } else if (budget && watched && compareDecimal(step.drawdown, budget.drawdownStop) >= 0) {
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
    },
    released(id) {
      clearRisk(id)
      remeasure(id)
      save()
    },
    forget(id) {
      forget(id)
      demands = demands.filter((row) => row.id !== id)
      save()
    },
  }
}
