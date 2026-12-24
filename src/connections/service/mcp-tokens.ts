// SPDX-License-Identifier: AGPL-3.0-only
import { sharedEndpoint } from '../agent/builtin-chat'
import type { ServiceEndpoint } from './local-service'

// MCP 令牌（#451，决策记录 0060）：Claude Code、Codex 等命令行 Agent 经本机服务的 MCP 用 KATANA 的工具，每个 Agent 一个名字、一个令牌。
// 令牌由服务发（只存摘要），明文只在发放那一次的回答里。接口形状见 packages/service/src/mcp/route.ts 的文件头（服务的包不进前端依赖图，响应的形状在这里自己校验）。

export type McpToken = {
  name: string
  createdAt: number
  lastUsedAt: number | null
  /** 每分钟上限（#3049）；0 = 不限。 */
  perMinute: number
  /** 被限（服务回 429）的累计次数与最近一次的时刻。 */
  limitedCount: number
  lastLimitedAt: number | null
}
export type IssuedToken = { name: string; token: string; url: string }

export type IssueResult =
  | { ok: true; issued: IssuedToken; tokens: McpToken[] }
  | { ok: false; reason: 'name' | 'too_many' | 'offline' | 'failed' }

/** 名字的规矩与服务一致（packages/service/src/mcp/tokens.ts）：它会出现在授权键 cli:<名字> 和命令行里。 */
export const TOKEN_NAME = /^[a-z0-9-]{1,64}$/
/** 每分钟上限的范围与默认值，与服务一致（packages/service/src/mcp/rate-limit.ts：默认 120 取 TSP，最大 10000，0 = 不限）。 */
export const DEFAULT_PER_MINUTE = 120
export const MAX_PER_MINUTE = 10_000
export const UNLIMITED = 0

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseToken = (item: unknown): McpToken | null =>
  isRecord(item) && typeof item.name === 'string' && typeof item.createdAt === 'number'
    ? {
        name: item.name,
        createdAt: item.createdAt,
        lastUsedAt: typeof item.lastUsedAt === 'number' ? item.lastUsedAt : null,
        perMinute: typeof item.perMinute === 'number' ? item.perMinute : DEFAULT_PER_MINUTE,
        limitedCount: typeof item.limitedCount === 'number' ? item.limitedCount : 0,
        lastLimitedAt: typeof item.lastLimitedAt === 'number' ? item.lastLimitedAt : null,
      }
    : null

export function parseTokens(value: unknown): McpToken[] | null {
  if (!isRecord(value) || !Array.isArray(value.tokens)) return null
  return value.tokens.flatMap((item) => {
    const token = parseToken(item)
    return token ? [token] : []
  })
}

/** 给用户抄的登记命令（Claude Code，code.claude.com/docs/en/mcp，2026-11-24 读）。 */
export const claudeAddCommand = ({ url, token }: Pick<IssuedToken, 'url' | 'token'>): string =>
  `claude mcp add --transport http --scope user katana ${url} --header "Authorization: Bearer ${token}"`

export function createMcpTokensClient(
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const call = async (path: string, init: RequestInit = {}): Promise<Response | null> => {
    const at = await endpoint()
    if (!at) return null
    try {
      return await fetchImpl(`${at.url}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${at.token}`,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      })
    } catch {
      return null
    }
  }
  const json = (res: Response): Promise<unknown> => res.json().catch(() => null)
  const list = async (): Promise<McpToken[] | null> => {
    const res = await call('/mcp/tokens')
    return res?.ok ? parseTokens(await json(res)) : null
  }
  return {
    /** 读不到（没连服务、服务不是这一版）是 null。 */
    list,
    async issue(name: string): Promise<IssueResult> {
      const res = await call('/mcp/tokens', { method: 'POST', body: JSON.stringify({ name }) })
      if (!res) return { ok: false, reason: 'offline' }
      const data = await json(res)
      if (
        res.ok &&
        isRecord(data) &&
        typeof data.name === 'string' &&
        typeof data.token === 'string' &&
        typeof data.url === 'string'
      ) {
        return {
          ok: true,
          issued: { name: data.name, token: data.token, url: data.url },
          tokens: (await list()) ?? [],
        }
      }
      if (res.status === 400) return { ok: false, reason: 'name' }
      if (res.status === 409) return { ok: false, reason: 'too_many' }
      return { ok: false, reason: 'failed' }
    },
    /** 改每分钟上限（PUT /mcp/tokens/<名字>/limit，立即生效）；成功返回改后的这一条，没成功是 null。 */
    async setLimit(name: string, perMinute: number): Promise<McpToken | null> {
      const res = await call(`/mcp/tokens/${encodeURIComponent(name)}/limit`, {
        method: 'PUT',
        body: JSON.stringify({ perMinute }),
      })
      const data = res?.ok ? await json(res) : null
      return isRecord(data) ? parseToken(data.token) : null
    },
    /** 作废；成功返回新的列表，没成功是 null。 */
    async revoke(name: string): Promise<McpToken[] | null> {
      const res = await call(`/mcp/tokens/${encodeURIComponent(name)}`, { method: 'DELETE' })
      return res?.ok ? ((await list()) ?? []) : null
    },
  }
}

export const mcpTokensClient = createMcpTokensClient()
