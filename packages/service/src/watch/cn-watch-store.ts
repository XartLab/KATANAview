// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  builtinRules,
  CN_WATCH_LIMITS,
  parseRuleDraft,
  type CnEngineState,
  type CnRuleProblem,
  type CnWatchRule,
  type CnWatchRuleDraft,
} from '@katanaview/market/cn-watch-rules'

// A 股异动规则的存档（#3038）：数据目录的 cn-watch-rules.json（没有数据目录只在内存里，测试车道各一份）。
// 第一次启动（没有这个文件）写进内置的五条（原来写死的涨停、炸板、回封、快速拉升、板块异动），之后照文件读，用户可停可改；内置的不让删。
// 校验在市场包（cn-watch-rules.ts 的 parseRuleDraft，界面保存前也调同一份）。写盘先写临时文件再改名，写不下去不改内存里的那份。
// 读不懂的文件绝不盖掉（#3042）：单条不合格的照原样留在文件里、不判，别的照用；整份读不出来（不是 JSON、形状不认识、临时读失败）
// 就一条都不判、不写盘，每次取规则时重读。不保留兼容层（AGENTS.md）：形状变了就按读不出处理，不写迁移。
// 判定状态（当天的冷却、首笔封单、上一轮的时刻）另存 cn-watch-state.json，重启接着用。

export type CnRuleResult = { ok: true; rule: CnWatchRule } | { ok: false; problem: CnRuleProblem | { reason: string } }

/** 规则文件哪里读不懂：整份读不出，或其中几条（名字，没有名字写 id 或第几条）。 */
export type CnStoreProblem = { kind: 'unreadable' } | { kind: 'bad_rules'; names: string[] }

/** 改之前与改之后的那条；新建没有 before，删除没有 after。 */
export type CnRuleListener = (id: string, before?: CnWatchRule, after?: CnWatchRule) => void

export type CnWatchState = { engine: CnEngineState; lastRoundAt: number }

export type CnWatchStore = {
  rules(): readonly CnWatchRule[]
  problem(): CnStoreProblem | null
  loadState(): CnWatchState | null
  saveState(state: CnWatchState): void
  add(raw: unknown): CnRuleResult
  update(id: string, raw: unknown): CnRuleResult
  remove(id: string): { ok: true } | { ok: false; reason: 'not_found' | 'builtin' | 'write_failed' }
  /** 规则变了就通知（服务清掉那条规则的判定状态、再判一轮）。 */
  subscribe(listener: CnRuleListener): () => void
}

const VERSION = 1

function isRule(item: unknown): item is CnWatchRule {
  if (typeof item !== 'object' || item === null) return false
  const { id, builtin, createdAt, updatedAt, ...draft } = item as Record<string, unknown>
  return (
    typeof id === 'string' &&
    (builtin === null || typeof builtin === 'string') &&
    typeof createdAt === 'number' &&
    typeof updatedAt === 'number' &&
    parseRuleDraft(draft).ok
  )
}

function nameOf(item: unknown, index: number): string {
  const { name, id } = (typeof item === 'object' && item !== null ? item : {}) as { name?: unknown; id?: unknown }
  if (typeof name === 'string' && name.trim() !== '') return name
  return typeof id === 'string' && id !== '' ? id : `#${index + 1}`
}

export function createCnWatchStore(
  options: {
    file?: string
    now: () => number
    newId?: () => string
    log?: (message: string, error?: unknown) => void
  } = {
    now: Date.now,
  },
): CnWatchStore {
  const { file, now } = options
  const log = options.log ?? (() => {})
  const newId = options.newId ?? (() => crypto.randomUUID())
  const listeners = new Set<CnRuleListener>()

  /** 读到的读不懂的那几条：原样写回去。位置按它在文件里的次序。 */
  let kept: { index: number; raw: unknown }[] = []
  let rules: CnWatchRule[] = []
  let unreadable = false

  const write = (path: string, value: unknown): boolean => {
    const temporary = `${path}.tmp`
    try {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 })
      renameSync(temporary, path)
      return true
    } catch (error) {
      try {
        rmSync(temporary, { force: true })
      } catch {
        // 临时文件清不掉不影响报错
      }
      log(`cn watch: ${path} could not be written`, error)
      return false
    }
  }

  const writeRules = (next: readonly CnWatchRule[]): boolean => {
    if (!file) return true
    if (unreadable) return false
    const items: unknown[] = [...next]
    for (const { index, raw } of kept) items.splice(Math.min(index, items.length), 0, raw)
    return write(file, { version: VERSION, rules: items })
  }

  /** 读不出来记一次日志（之后每次取规则都重读，不重复记）。 */
  const giveUp = (message: string, error?: unknown) => {
    if (!unreadable) log(message, error)
    unreadable = true
    rules = []
    kept = []
  }

  const load = () => {
    let text: string
    try {
      if (!file) throw Object.assign(new Error('memory only'), { code: 'ENOENT' })
      text = readFileSync(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return giveUp('cn watch rules could not be read', error)
      unreadable = false
      rules = builtinRules(now())
      writeRules(rules)
      return
    }
    let parsed: { version?: unknown; rules?: unknown }
    try {
      parsed = JSON.parse(text) as { version?: unknown; rules?: unknown }
    } catch (error) {
      return giveUp('cn watch rules are not valid JSON; the file is left as it is', error)
    }
    if (parsed?.version !== VERSION || !Array.isArray(parsed.rules))
      return giveUp('cn watch rules have an unknown shape; the file is left as it is')
    unreadable = false
    const items: unknown[] = parsed.rules
    rules = items.filter(isRule)
    kept = items.flatMap((raw, index) => (isRule(raw) ? [] : [{ index, raw }]))
    if (kept.length > 0) log(`cn watch: ${kept.length} rule(s) could not be understood and are left as they are`)
  }

  load()

  const current = () => {
    if (unreadable) load()
    return rules
  }

  const commit = (next: CnWatchRule[], id: string): boolean => {
    if (!writeRules(next)) return false
    const before = rules.find((rule) => rule.id === id)
    rules = next
    const after = next.find((rule) => rule.id === id)
    for (const listener of listeners) listener(id, before, after)
    return true
  }

  const stateFile = file ? join(dirname(file), 'cn-watch-state.json') : null

  const named = (draft: CnWatchRuleDraft, fallback: string) => (draft.name.trim() === '' ? fallback : draft.name.trim())

  return {
    rules: current,
    problem() {
      current()
      if (unreadable) return { kind: 'unreadable' }
      return kept.length === 0 ? null : { kind: 'bad_rules', names: kept.map(({ raw, index }) => nameOf(raw, index)) }
    },
    loadState() {
      if (!stateFile) return null
      try {
        const value = JSON.parse(readFileSync(stateFile, 'utf8')) as CnWatchState
        const { engine, lastRoundAt } = value
        if (typeof lastRoundAt === 'number' && Array.isArray(engine.lastFire) && Array.isArray(engine.firsts))
          return value
        log('cn watch state has an unknown shape; starting over')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('cn watch state could not be read', error)
      }
      return null
    },
    saveState(state) {
      if (stateFile) write(stateFile, state)
    },
    add(raw) {
      if (unreadable) return { ok: false, problem: { reason: 'write_failed' } }
      if (rules.length + kept.length >= CN_WATCH_LIMITS.rules)
        return { ok: false, problem: { field: 'rule', reason: 'too_many' } }
      const parsed = parseRuleDraft(raw)
      if (!parsed.ok) return parsed
      const at = now()
      const id = newId()
      const rule = {
        ...parsed.draft,
        name: named(parsed.draft, id.slice(0, 8)),
        id,
        builtin: null,
        createdAt: at,
        updatedAt: at,
      }
      return commit([...rules, rule as CnWatchRule], id)
        ? { ok: true, rule: rule as CnWatchRule }
        : { ok: false, problem: { reason: 'write_failed' } }
    },
    update(id, raw) {
      const index = rules.findIndex((rule) => rule.id === id)
      if (index < 0) return { ok: false, problem: { reason: 'not_found' } }
      const parsed = parseRuleDraft(raw)
      if (!parsed.ok) return parsed
      const before = rules[index]!
      // 内置的规则种类不能换（换了就不是那一条了）；名字、范围、阈值、层级、渠道、冷却都能改。
      if (before.builtin && parsed.draft.kind !== before.kind)
        return { ok: false, problem: { field: 'kind', reason: 'invalid' } }
      const rule = {
        ...parsed.draft,
        name: named(parsed.draft, before.name),
        id,
        builtin: before.builtin,
        createdAt: before.createdAt,
        updatedAt: now(),
      } as CnWatchRule
      const next = rules.with(index, rule)
      return commit(next, id) ? { ok: true, rule } : { ok: false, problem: { reason: 'write_failed' } }
    },
    remove(id) {
      const found = rules.find((rule) => rule.id === id)
      if (!found) return { ok: false, reason: 'not_found' }
      if (found.builtin) return { ok: false, reason: 'builtin' }
      // 写不下去就照实回失败：内存里的那份不动，规则照旧在判，接口不能报成功。
      return commit(
        rules.filter((rule) => rule.id !== id),
        id,
      )
        ? { ok: true }
        : { ok: false, reason: 'write_failed' }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
