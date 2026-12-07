// SPDX-License-Identifier: AGPL-3.0-only
// MCP 令牌（#451，决策记录 0060 第 3 节）：界面按名字发给每个命令行 Agent，Agent 带它调 POST /mcp。
// 令牌 = 32 字节随机数（base64url，同运行 token）；服务只存 sha256 摘要，明文只在发放那一次的回答里出现；比较用摘要的常量时间比较（同 access.ts）。
// 名字就是 0018 的授权键 cli:<名字> 里的名字，所以只许小写字母、数字、-（会出现在授权键与命令行里）。
// 有数据目录就存 mcp-tokens.json（原子写），没有只在内存里（服务停了就作废）。
// 事件范围（#2778）：这个令牌换的事件流票据能收哪几类事件（journal.ts 的 EVENT_KINDS），票据只继承、不放大（同 TSP 的 event_tickets.py）。
// 不给就是三类全收：事件只带编号与摘要，同 0018 给新 Agent 默认开着的「读界面状态」一档；存盘里没有这一项的也按全收读。

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { EVENT_KINDS, parseKinds, type EventKind } from './journal.ts'

export const TOKEN_NAME = /^[a-z0-9-]{1,64}$/
/** 最多几个令牌：起步值（待定，#2300，没有实测）；发令牌要人在界面里点，条数受人控制，同 0018 的 MAX_AGENTS 理由。 */
export const MAX_TOKENS = 32
/** 「最近使用」落盘的最小间隔：每次调用都写文件没有必要，界面上显示到分钟就够（起步值，待定，#2300，没有实测）。 */
export const LAST_USED_SAVE_MS = 60_000

export type TokenInfo = { name: string; createdAt: number; lastUsedAt: number | null; events: EventKind[] }
type Stored = TokenInfo & { hash: string }

export type IssueResult = { ok: true; token: string; info: TokenInfo } | { ok: false; reason: 'name' | 'too_many' }

export type TokenStore = {
  /** 发一个令牌；同名再发就是换新，旧的立即作废（事件范围不给就沿用旧的）。 */
  issue(name: string, events?: readonly EventKind[]): IssueResult
  list(): TokenInfo[]
  revoke(name: string): boolean
  /** 认令牌：对上了回令牌名并记下使用时间；对不上是 null。 */
  resolve(presented: string): { name: string } | null
  /**
   * 这个名字现在的令牌：事件范围与版本（存的摘要，同名换新就变）。事件流开流时再查一次：票据换到手后令牌可能已作废或已换新，
   * 票据记着换票时的版本，对不上就不给开（PR #2782 审查）。
   */
  current(name: string): { events: EventKind[]; version: string } | null
}

const digest = (value: string) => createHash('sha256').update(value).digest()

const isStored = (value: unknown): value is Omit<Stored, 'events'> & { events?: unknown } => {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item.name === 'string' &&
    TOKEN_NAME.test(item.name) &&
    typeof item.hash === 'string' &&
    /^[0-9a-f]{64}$/.test(item.hash) &&
    typeof item.createdAt === 'number' &&
    (item.lastUsedAt === null || typeof item.lastUsedAt === 'number')
  )
}

export function createTokenStore({ path, now = Date.now }: { path?: string; now?: () => number } = {}): TokenStore {
  const items: Stored[] = []
  if (path && existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { tokens?: unknown[] }
      for (const item of parsed.tokens ?? [])
        if (isStored(item)) items.push({ ...item, events: parseKinds(item.events) ?? [...EVENT_KINDS] })
    } catch {
      // 读不出来：从空开始（令牌作废，界面重发）
    }
  }
  const save = () => {
    if (!path) return
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, tokens: items }, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, path)
  }
  const info = ({ name, createdAt, lastUsedAt, events }: Stored): TokenInfo => ({
    name,
    createdAt,
    lastUsedAt,
    events: [...events],
  })
  return {
    issue(name, events) {
      if (!TOKEN_NAME.test(name)) return { ok: false, reason: 'name' }
      const at = items.findIndex((item) => item.name === name)
      if (at < 0 && items.length >= MAX_TOKENS) return { ok: false, reason: 'too_many' }
      const token = randomBytes(32).toString('base64url')
      const entry: Stored = {
        name,
        hash: digest(token).toString('hex'),
        createdAt: now(),
        lastUsedAt: null,
        events: [...(events ?? items[at]?.events ?? EVENT_KINDS)],
      }
      if (at < 0) items.push(entry)
      else items[at] = entry
      save()
      return { ok: true, token, info: info(entry) }
    },
    list: () => items.map(info),
    current: (name) => {
      const found = items.find((item) => item.name === name)
      return found ? { events: [...found.events], version: found.hash } : null
    },
    revoke(name) {
      const at = items.findIndex((item) => item.name === name)
      if (at < 0) return false
      items.splice(at, 1)
      save()
      return true
    },
    resolve(presented) {
      if (presented === '') return null
      const probe = digest(presented)
      // 不提前返回：每个摘要都比一遍，耗时不泄露令牌排在第几个。
      let found: Stored | null = null
      for (const item of items) if (timingSafeEqual(probe, Buffer.from(item.hash, 'hex'))) found = item
      if (!found) return null
      const at = now()
      const stale = found.lastUsedAt === null || at - found.lastUsedAt >= LAST_USED_SAVE_MS
      found.lastUsedAt = at
      if (stale) save()
      return { name: found.name }
    },
  }
}
