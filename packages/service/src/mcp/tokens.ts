// SPDX-License-Identifier: AGPL-3.0-only
// MCP 令牌（#451，决策记录 0060 第 3 节）：界面按名字发给每个命令行 Agent，Agent 带它调 POST /mcp。
// 令牌 = 32 字节随机数（base64url，同运行 token）；服务只存 sha256 摘要，明文只在发放那一次的回答里出现；比较用摘要的常量时间比较（同 access.ts）。
// 名字就是 0018 的授权键 cli:<名字> 里的名字，所以只许小写字母、数字、-（会出现在授权键与命令行里）。
// 有数据目录就存 mcp-tokens.json（原子写），没有只在内存里（服务停了就作废）。
// 限流（#3049）：每个令牌一个每分钟上限（perMinute，存在令牌记录里，默认 120，0 = 不限，见 rate-limit.ts），桶的状态只在内存里（重启回满，无害）；
// 被限的次数与最近一次的时刻也存进记录，给界面看。存档格式 version 2；读到别的版本不迁移，从空开始（AGENTS.md「不保留兼容层」），界面重发令牌。

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DEFAULT_PER_MINUTE, isPerMinute, retune, take, type BucketState, type Verdict } from './rate-limit.ts'

export const TOKEN_NAME = /^[a-z0-9-]{1,64}$/
/** 最多几个令牌：起步值（待定，#2300，没有实测）；发令牌要人在界面里点，条数受人控制，同 0018 的 MAX_AGENTS 理由。 */
export const MAX_TOKENS = 32
/** 「最近使用」落盘的最小间隔：每次调用都写文件没有必要，界面上显示到分钟就够（起步值，待定，#2300，没有实测）。 */
export const LAST_USED_SAVE_MS = 60_000

/** mcp-tokens.json 的版本；变了直接换，不写迁移。 */
const FILE_VERSION = 2

export type TokenInfo = {
  name: string
  createdAt: number
  lastUsedAt: number | null
  /** 每分钟上限；0 = 不限。 */
  perMinute: number
  /** 被限（回了 429）的累计次数，与最近一次的时刻。 */
  limitedCount: number
  lastLimitedAt: number | null
}
type Stored = TokenInfo & { hash: string }

/** 一次 /mcp 请求过不过限流：裁决与当时的上限（写响应头用）。 */
export type Admission = Verdict & { perMinute: number }

export type IssueResult = { ok: true; token: string; info: TokenInfo } | { ok: false; reason: 'name' | 'too_many' }

export type TokenStore = {
  /** 发一个令牌；同名再发就是换新，旧的立即作废。 */
  issue(name: string): IssueResult
  list(): TokenInfo[]
  version(name: string): number | null
  revoke(name: string): boolean
  /** 改每分钟上限；立即生效（rate-limit.ts 的「改上限」）。没有这个令牌回 null，上限不合法回 'invalid'。 */
  setLimit(name: string, perMinute: number): TokenInfo | 'invalid' | null
  /** 这个令牌来了一次请求：按它的上限过令牌桶；被拒就记一次「被限」。没有这个令牌（刚作废）回 null。 */
  admit(name: string): Admission | null
  /** 认令牌：对上了回令牌名并记下使用时间；对不上是 null。 */
  resolve(presented: string): { name: string } | null
}

const digest = (value: string) => createHash('sha256').update(value).digest()

const isStored = (value: unknown): value is Stored => {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item.name === 'string' &&
    TOKEN_NAME.test(item.name) &&
    typeof item.hash === 'string' &&
    /^[0-9a-f]{64}$/.test(item.hash) &&
    typeof item.createdAt === 'number' &&
    (item.lastUsedAt === null || typeof item.lastUsedAt === 'number') &&
    isPerMinute(item.perMinute) &&
    typeof item.limitedCount === 'number' &&
    Number.isInteger(item.limitedCount) &&
    item.limitedCount >= 0 &&
    (item.lastLimitedAt === null || typeof item.lastLimitedAt === 'number')
  )
}

export function createTokenStore({ path, now = Date.now }: { path?: string; now?: () => number } = {}): TokenStore {
  const items: Stored[] = []
  if (path && existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown; tokens?: unknown[] }
      if (parsed.version === FILE_VERSION) for (const item of parsed.tokens ?? []) if (isStored(item)) items.push(item)
    } catch {
      // 读不出来：从空开始（令牌作废，界面重发）
    }
  }
  /** 令牌桶的状态，按令牌名；只在内存里。 */
  const buckets = new Map<string, BucketState>()
  /** 被限记录上次落盘的时刻，按令牌名；只在内存里。不能拿 lastLimitedAt 来比：它每次被限都刷新，持续被限时就永远不落盘（#3050 审查）。 */
  const limitedSavedAt = new Map<string, number>()
  const save = () => {
    if (!path) return
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: FILE_VERSION, tokens: items }, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    })
    renameSync(tmp, path)
  }
  const info = ({ hash: _hash, ...rest }: Stored): TokenInfo => rest
  const find = (name: string) => items.find((item) => item.name === name)
  // 刚作废又重发的同名令牌也要区分，不能让旧窗口把内容投递到新信箱。
  const lastIssue = new Map(items.map((item) => [item.name, item.createdAt]))
  return {
    issue(name) {
      if (!TOKEN_NAME.test(name)) return { ok: false, reason: 'name' }
      const at = items.findIndex((item) => item.name === name)
      if (at < 0 && items.length >= MAX_TOKENS) return { ok: false, reason: 'too_many' }
      const token = randomBytes(32).toString('base64url')
      // 同名换令牌即使发生在同一毫秒，也必须生成新的会话版本。
      const createdAt = Math.max(now(), (lastIssue.get(name) ?? -1) + 1)
      lastIssue.set(name, createdAt)
      // 换新令牌：上限是人给这个 Agent 设的，照旧；被限的记录跟着旧令牌走，清零。
      const entry: Stored = {
        name,
        hash: digest(token).toString('hex'),
        createdAt,
        lastUsedAt: null,
        perMinute: at < 0 ? DEFAULT_PER_MINUTE : items[at]!.perMinute,
        limitedCount: 0,
        lastLimitedAt: null,
      }
      if (at < 0) items.push(entry)
      else items[at] = entry
      limitedSavedAt.delete(name)
      save()
      return { ok: true, token, info: info(entry) }
    },
    list: () => items.map(info),
    version: (name) => find(name)?.createdAt ?? null,
    revoke(name) {
      const at = items.findIndex((item) => item.name === name)
      if (at < 0) return false
      items.splice(at, 1)
      buckets.delete(name)
      limitedSavedAt.delete(name)
      save()
      return true
    },
    setLimit(name, perMinute) {
      const found = find(name)
      if (!found) return null
      if (!isPerMinute(perMinute)) return 'invalid'
      // 先在改的这一刻按旧上限结算，再换（#3050 审查：不然改之前那段时间也按新上限回填）
      const bucket = retune(buckets.get(name) ?? null, now(), perMinute)
      if (bucket) buckets.set(name, bucket)
      found.perMinute = perMinute
      save()
      return info(found)
    },
    admit(name) {
      const found = find(name)
      if (!found) return null
      const at = now()
      const verdict = take(buckets.get(name) ?? null, at, found.perMinute)
      buckets.set(name, verdict.state)
      if (!verdict.allowed) {
        const savedAt = limitedSavedAt.get(name)
        found.limitedCount += 1
        found.lastLimitedAt = at
        // 落盘最多每分钟一次（同「最近使用」）；内存里的次数与时刻一直是准的，界面读的是内存。
        if (savedAt === undefined || at - savedAt >= LAST_USED_SAVE_MS) {
          limitedSavedAt.set(name, at)
          save()
        }
      }
      return { ...verdict, perMinute: found.perMinute }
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
