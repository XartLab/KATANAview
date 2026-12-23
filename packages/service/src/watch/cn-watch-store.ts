// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  builtinRules,
  CN_WATCH_LIMITS,
  parseRuleDraft,
  type CnRuleProblem,
  type CnWatchRule,
  type CnWatchRuleDraft,
} from '@katanaview/market/cn-watch-rules'

// A 股异动规则的存档（#3038）：数据目录的 cn-watch-rules.json（没有数据目录只在内存里，测试车道各一份）。
// 第一次启动（没有这个文件）写进内置的五条（原来写死的涨停、炸板、回封、快速拉升、板块异动），之后照文件读，用户可停可改；内置的不让删。
// 校验在市场包（cn-watch-rules.ts 的 parseRuleDraft，界面保存前也调同一份）。写盘先写临时文件再改名，写不下去不改内存里的那份。
// 不保留兼容层（AGENTS.md）：文件的形状变了就整份当坏了，记一笔日志、退回内置的五条。

export type CnRuleResult = { ok: true; rule: CnWatchRule } | { ok: false; problem: CnRuleProblem | { reason: string } }

export type CnWatchStore = {
  rules(): readonly CnWatchRule[]
  add(raw: unknown): CnRuleResult
  update(id: string, raw: unknown): CnRuleResult
  remove(id: string): { ok: true } | { ok: false; reason: 'not_found' | 'builtin' | 'write_failed' }
  /** 规则变了就通知（服务清掉那条规则的判定状态、再判一轮）。 */
  subscribe(listener: (id: string) => void): () => void
}

const VERSION = 1

function isRuleList(value: unknown): value is CnWatchRule[] {
  if (!Array.isArray(value)) return false
  return value.every((item: unknown) => {
    if (typeof item !== 'object' || item === null) return false
    const { id, builtin, createdAt, updatedAt, ...draft } = item as Record<string, unknown>
    return (
      typeof id === 'string' &&
      (builtin === null || typeof builtin === 'string') &&
      typeof createdAt === 'number' &&
      typeof updatedAt === 'number' &&
      parseRuleDraft(draft).ok
    )
  })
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
  const listeners = new Set<(id: string) => void>()

  const read = (): CnWatchRule[] | null => {
    if (!file) return null
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('cn watch rules could not be read', error)
      return null
    }
    try {
      const parsed = JSON.parse(text) as { version?: unknown; rules?: unknown }
      if (parsed.version === VERSION && isRuleList(parsed.rules)) return parsed.rules
    } catch (error) {
      log('cn watch rules are not valid JSON', error)
      return null
    }
    log('cn watch rules have an unknown shape; the built-in rules are used')
    return null
  }

  const write = (next: readonly CnWatchRule[]): boolean => {
    if (!file) return true
    const temporary = `${file}.tmp`
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(temporary, JSON.stringify({ version: VERSION, rules: next }, null, 2), { mode: 0o600 })
      renameSync(temporary, file)
      return true
    } catch (error) {
      try {
        rmSync(temporary, { force: true })
      } catch {
        // 临时文件清不掉不影响报错
      }
      log('cn watch rules could not be written', error)
      return false
    }
  }

  let rules: CnWatchRule[] =
    read() ??
    (() => {
      const seeded = builtinRules(now())
      write(seeded)
      return seeded
    })()

  const commit = (next: CnWatchRule[], id: string): boolean => {
    if (!write(next)) return false
    rules = next
    for (const listener of listeners) listener(id)
    return true
  }

  const named = (draft: CnWatchRuleDraft, fallback: string) => (draft.name.trim() === '' ? fallback : draft.name.trim())

  return {
    rules: () => rules,
    add(raw) {
      if (rules.length >= CN_WATCH_LIMITS.rules) return { ok: false, problem: { field: 'rule', reason: 'too_many' } }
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
      const current = rules[index]!
      // 内置的规则种类不能换（换了就不是那一条了）；名字、范围、阈值、层级、渠道、冷却都能改。
      if (current.builtin && parsed.draft.kind !== current.kind)
        return { ok: false, problem: { field: 'kind', reason: 'invalid' } }
      const rule = {
        ...parsed.draft,
        name: named(parsed.draft, current.name),
        id,
        builtin: current.builtin,
        createdAt: current.createdAt,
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
