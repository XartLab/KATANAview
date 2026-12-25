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
import { type EngineSnapshot } from '@katanaview/market/wire/engine'

const FORMAT = 1
/** 暂停有了回执以后，这么久之内的「还在跑」不算数：可能是回执前就排着的旧帧；没成的也隔这么久再试。 */
const PAUSE_SETTLE_MS = 3000

type Risk = { at: number; drawdown: string; line: string }
type Stored = { record: BudgetRecord; riskPaused: Risk | null }
export type BudgetData = { format: typeof FORMAT; instances: Record<string, Stored> }

export type BudgetStorage = {
  load(): { ok: true; data: BudgetData | null } | { ok: false; message: string }
  save(data: BudgetData): void
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function budgetOf(value: unknown): InstanceBudget | null {
  const parsed = instanceBudgetSchema.safeParse(value)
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
  return { format: FORMAT, instances }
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
  /** 叫引擎暂停没成：第一次碰线的撤销记录，下一帧再试；重新暂停的记录留着，隔几秒再试。 */
  pauseFailed(id: string): void
  /** 与引擎的连接断了：再连上的可能是重启过的引擎。等着回执的暂停当作没了结，记录留着，连上后照样拦。 */
  disconnected(): void
  /** 实例恢复了或停了：风控暂停的记录清掉；回撤从恢复那一刻重新量（高点不追溯）。 */
  released(id: string): void
  /** 实例删了：额度和回撤的记录都删掉。 */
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
  const unreadable = loaded.ok ? null : loaded.message
  if (!loaded.ok) log?.(`engine budgets are unreadable: ${loaded.message}`)
  const instances = new Map<string, Stored>(Object.entries(loaded.ok ? (loaded.data?.instances ?? {}) : {}))
  const tracks = new Map<string, DrawdownTrack>()
  const meters = new Map<string, ReturnType<typeof createPnlMeter>>()
  const drawdowns = new Map<string, string>()
  /** 叫引擎暂停的进度：settledAt 是有结果的时刻，null 是还在等回执；repeat 是重新暂停。 */
  const sent = new Map<string, { settledAt: number | null; repeat: boolean }>()
  /** 记了风控暂停、这条连接上也见过它「已暂停」的实例。「已停止」不算：旧引擎刚起来时策略还没启动，先报一帧已停止。 */
  const held = new Set<string>()
  let saved = JSON.stringify([...instances])

  const save = (): boolean => {
    const next = JSON.stringify([...instances])
    if (next === saved) return false
    saved = next
    if (unreadable === null) {
      try {
        storage?.save({ format: FORMAT, instances: Object.fromEntries(instances) })
      } catch (error) {
        log?.('could not save engine budgets', error)
      }
    }
    return true
  }
  /** 回撤从下一帧重新量。 */
  const remeasure = (id: string) => {
    tracks.delete(id)
    meters.delete(id)
  }
  const settle = (id: string) => {
    const pause = sent.get(id)
    if (pause) pause.settledAt = now()
  }
  const clearRisk = (id: string) => {
    const stored = instances.get(id)
    if (stored?.riskPaused) instances.set(id, { ...stored, riskPaused: null })
    sent.delete(id)
    held.delete(id)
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
        }
      }
      return out
    },
    set(id, budget) {
      if (unreadable !== null)
        return { ok: false, message: `the budget store is unreadable, nothing was changed: ${unreadable}` }
      const stored = entry(id)
      const result = applyBudgetChange(stored.record, budget, now(), relax)
      if (!result.ok) return result
      instances.set(id, { ...stored, record: result.record })
      save()
      return {
        ok: true,
        effect: result.effect,
        ...(result.pending ? { confirmableAt: result.pending.confirmableAt, expiresAt: result.pending.expiresAt } : {}),
      }
    },
    confirm(id) {
      if (unreadable !== null)
        return { ok: false, message: `the budget store is unreadable, nothing was changed: ${unreadable}` }
      const stored = entry(id)
      const result = confirmBudgetChange(stored.record, now(), relax)
      if (!result.ok) return result
      instances.set(id, { ...stored, record: result.record })
      save()
      return { ok: true, effect: 'applied' }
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
        const meter = meters.get(instance.id) ?? createPnlMeter(instance.id)
        meters.set(instance.id, meter)
        const step = stepDrawdown(tracks.get(instance.id) ?? null, meter(snapshot))
        tracks.set(instance.id, step.track)
        if (drawdowns.get(instance.id) !== step.drawdown) {
          drawdowns.set(instance.id, step.drawdown)
          changed = true
        }
        const { budget } = settled
        const current = entry(instance.id)
        if (current.riskPaused) {
          if (instance.state === 'paused') held.add(instance.id)
          else if (trading) {
            const last = sent.get(instance.id)
            if (last && (last.settledAt === null || at - last.settledAt < PAUSE_SETTLE_MS)) continue
            sent.set(instance.id, { settledAt: null, repeat: true })
            pauses.push({ id: instance.id, drawdown: current.riskPaused.drawdown, line: current.riskPaused.line })
          }
        } else if (budget && trading && compareDecimal(step.drawdown, budget.drawdownStop) >= 0) {
          instances.set(instance.id, {
            ...current,
            riskPaused: { at, drawdown: step.drawdown, line: budget.drawdownStop },
          })
          sent.set(instance.id, { settledAt: null, repeat: false })
          pauses.push({ id: instance.id, drawdown: step.drawdown, line: budget.drawdownStop })
          changed = true
        }
      }
      if (save()) changed = true
      return { pauses, changed }
    },
    pauseAcked: settle,
    pauseFailed(id) {
      const pause = sent.get(id)
      if (!pause) return // 断线时已经了结
      if (pause.repeat) return settle(id)
      clearRisk(id)
      save()
    },
    disconnected() {
      sent.clear()
      held.clear()
    },
    released(id) {
      clearRisk(id)
      remeasure(id)
      save()
    },
    forget(id) {
      instances.delete(id)
      sent.delete(id)
      held.delete(id)
      remeasure(id)
      drawdowns.delete(id)
      save()
    },
  }
}
