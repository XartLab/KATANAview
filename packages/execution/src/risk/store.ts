// SPDX-License-Identifier: AGPL-3.0-only
import { isMessage, parseDec } from '@katanaview/ledger'
import {
  emptyRiskData,
  HISTORY_MAX,
  LIMIT_INFO,
  LIMIT_KINDS,
  type AccountLock,
  type HistoryEntry,
  type Limit,
  type LimitAction,
  type LimitKind,
  type PendingChange,
  type RiskData,
} from './types.ts'

// 风险限额的存储（决策记录 0021）：本机存储里自己的一个键，每次检查现读（多标签页、刷新页面都一致，同交易锁）。
// 只有 Gateway 引入它（依赖规则 risk-store-only-via-gateway）：限额与越限状态的写入口只有一个。
// 数据在本机存储里，清存储、改系统时钟能绕过——这是个人自律工具，不是安全边界（决策记录 0021）。
// 存储坏了（读不出来）时不当作「没有限额」悄悄放行：status 写成 unreadable，界面显示，写入拒绝，直到明确重置。

export const RISK_KEY = 'katana.console.risk.v1'
const FORMAT = 1

export type RiskStorage = { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void }
export type RiskStatus = 'ok' | 'unreadable'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isString = (value: unknown): value is string => typeof value === 'string'
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const ACTIONS: readonly LimitAction[] = ['notify', 'reduceOnly', 'lock']

function limitOf(value: unknown): Limit | null {
  if (!isRecord(value)) return null
  const { kind, accountId, action, lossThreshold } = value
  if (!isString(kind) || !LIMIT_KINDS.includes(kind as LimitKind)) return null
  if (!isString(accountId) || accountId === '' || !isString(value.value) || parseDec(value.value) === null) return null
  if (!isString(action) || !LIMIT_INFO[kind as LimitKind].actions.includes(action as LimitAction)) return null
  if (lossThreshold !== null && (!isString(lossThreshold) || parseDec(lossThreshold) === null)) return null
  return { kind: kind as LimitKind, accountId, value: value.value, action: action as LimitAction, lossThreshold }
}

function pendingOf(value: unknown): PendingChange | null {
  if (!isRecord(value)) return null
  const { id, key, accountId, kind, createdAt, confirmableAt, expiresAt } = value
  if (!isString(id) || !isString(key) || !isString(accountId) || !isString(kind)) return null
  if (!LIMIT_KINDS.includes(kind as LimitKind)) return null
  if (!isNumber(createdAt) || !isNumber(confirmableAt) || !isNumber(expiresAt)) return null
  const proposed = value.proposed === null ? null : limitOf(value.proposed)
  if (value.proposed !== null && proposed === null) return null
  return { id, key, accountId, kind: kind as LimitKind, proposed, createdAt, confirmableAt, expiresAt }
}

function lockOf(value: unknown): AccountLock | null {
  if (!isRecord(value)) return null
  const { mode, key, kind, since, day, reason } = value
  if (mode !== 'reduceOnly' && mode !== 'lock') return null
  if (!isString(key) || !isString(kind) || !LIMIT_KINDS.includes(kind as LimitKind)) return null
  if (!isNumber(since) || !isString(day) || !isString(reason)) return null
  const mark = value.reasonMark
  return {
    mode,
    key,
    kind: kind as LimitKind,
    since,
    day,
    reason,
    ...(isMessage(mark) ? { reasonMark: mark } : {}),
  }
}

function historyOf(value: unknown): HistoryEntry | null {
  if (!isRecord(value)) return null
  const { id, time, accountId, kind, limit, current, action, releasedAt } = value
  if (!isString(id) || !isNumber(time) || !isString(accountId) || !isString(kind)) return null
  if (!LIMIT_KINDS.includes(kind as LimitKind) || !isString(limit) || !isString(current)) return null
  if (!isString(action) || !ACTIONS.includes(action as LimitAction)) return null
  if (releasedAt !== null && !isNumber(releasedAt)) return null
  return { id, time, accountId, kind: kind as LimitKind, limit, current, action: action as LimitAction, releasedAt }
}

const list = <T>(raw: unknown, parse: (item: unknown) => T | null): T[] | null => {
  if (!Array.isArray(raw)) return null
  const out: T[] = []
  for (const item of raw) {
    const one = parse(item)
    if (one === null) return null
    out.push(one)
  }
  return out
}

/** 读出来的内容对不上格式就是 null（整份当作损坏，不挑着留：限额缺一条比整份拒绝更危险）。 */
export function parseRiskData(text: string): RiskData | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(raw) || raw.format !== FORMAT) return null
  const limits = list(raw.limits, limitOf)
  const pending = list(raw.pending, pendingOf)
  const history = list(raw.history, historyOf)
  if (!limits || !pending || !history || !isRecord(raw.locks) || !isRecord(raw.notified)) return null
  const locks: Record<string, AccountLock> = {}
  for (const [accountId, value] of Object.entries(raw.locks)) {
    const lock = lockOf(value)
    if (!lock) return null
    locks[accountId] = lock
  }
  const notified: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw.notified)) {
    if (!isString(value)) return null
    notified[key] = value
  }
  return { limits, pending, locks, notified, history }
}

export function createRiskStore(storage: RiskStorage) {
  // 存储用不了时只在本次会话里有。
  let memory: RiskData | null = null
  let broken = false

  function read(): { data: RiskData; status: RiskStatus } {
    let text: string | null = null
    try {
      text = storage.getItem(RISK_KEY)
    } catch {
      return { data: memory ?? emptyRiskData(), status: 'ok' }
    }
    if (text === null) return { data: memory ?? emptyRiskData(), status: 'ok' }
    const parsed = parseRiskData(text)
    if (parsed === null) {
      broken = true
      return { data: emptyRiskData(), status: 'unreadable' }
    }
    broken = false
    return { data: parsed, status: 'ok' }
  }

  function write(data: RiskData): boolean {
    const trimmed: RiskData = { ...data, history: data.history.slice(-HISTORY_MAX) }
    memory = trimmed
    try {
      storage.setItem(RISK_KEY, JSON.stringify({ format: FORMAT, ...trimmed }))
    } catch {
      /* 存储不可用时只在本次会话里有 */
    }
    return true
  }

  return {
    read,
    /** 读 → 改 → 写；存储坏了拒绝写（返回 null），要先 reset。 */
    update<T>(change: (data: RiskData) => { data: RiskData; result: T }): T | null {
      const { data, status } = read()
      if (status === 'unreadable' || broken) return null
      const next = change(data)
      write(next.data)
      return next.result
    },
    /** 明确重置：丢掉存储里的内容，从空开始（只在界面上由人做）。 */
    reset() {
      broken = false
      write(emptyRiskData())
    },
  }
}
