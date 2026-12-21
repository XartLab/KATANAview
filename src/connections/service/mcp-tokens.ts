// SPDX-License-Identifier: AGPL-3.0-only
import { sharedEndpoint } from '../agent/builtin-chat'
import type { ServiceEndpoint } from './local-service'

// MCP 令牌（#451，决策记录 0060）：Claude Code、Codex 等命令行 Agent 经本机服务的 MCP 用 KATANA 的工具，每个 Agent 一个名字、一个令牌。
// 令牌由服务发（只存摘要），明文只在发放那一次的回答里。接口形状见 packages/service/src/mcp/route.ts 的文件头（服务的包不进前端依赖图，响应的形状在这里自己校验）。

/** 近一分钟的用量（#2778）：放行与被拒（429）的次数、每分钟上限与突发；服务不是这一版时没有，是 null。 */
export type McpUsage = { used: number; denied: number; perMinute: number; burst: number }
/** 事件流里令牌能收到的三类事件（packages/service/src/mcp/journal.ts 的 EVENT_KINDS）。 */
export const EVENT_KINDS = ['alert', 'rule', 'task'] as const
export type EventKind = (typeof EVENT_KINDS)[number]
export type McpToken = {
  name: string
  createdAt: number
  lastUsedAt: number | null
  usage: McpUsage | null
  /** 事件范围；服务不是这一版时没有，是 null。 */
  events: EventKind[] | null
}
export type IssuedToken = { name: string; token: string; url: string }

export type IssueResult =
  | { ok: true; issued: IssuedToken; tokens: McpToken[] }
  | { ok: false; reason: 'name' | 'too_many' | 'offline' | 'failed' }

/** 名字的规矩与服务一致（packages/service/src/mcp/tokens.ts）：它会出现在授权键 cli:<名字> 和命令行里。 */
export const TOKEN_NAME = /^[a-z0-9-]{1,64}$/

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * 用量条的满格：任意 60 秒里最多能放行几次。令牌桶开头最多攒着 burst 次，60 秒里再补 perMinute 次，所以是两者之和
 * （packages/service/src/mcp/rate-limit.ts；照默认是 20 + 120 = 140）。拿 perMinute 当满格，连发时会出现「121/120」这种超过满格的数。
 */
export const windowMax = (usage: McpUsage): number => usage.perMinute + usage.burst
/** 用量条要不要变警示色：有被拒的，或用到满格的 80%（同设计卡 LossLimits 的预警线）。 */
export const isTight = (usage: McpUsage): boolean => usage.denied > 0 || usage.used >= windowMax(usage) * 0.8

const count = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

function parseUsage(value: unknown): McpUsage | null {
  if (!isRecord(value)) return null
  const { used, denied, perMinute, burst } = value
  return count(used) && count(denied) && count(perMinute) && perMinute > 0 && count(burst)
    ? { used, denied, perMinute, burst }
    : null
}

const isKind = (value: unknown): value is EventKind => EVENT_KINDS.some((kind) => kind === value)

function parseEvents(value: unknown): EventKind[] | null {
  return Array.isArray(value) && value.every(isKind) ? EVENT_KINDS.filter((kind) => value.includes(kind)) : null
}

export function parseTokens(value: unknown): McpToken[] | null {
  if (!isRecord(value) || !Array.isArray(value.tokens)) return null
  return value.tokens.flatMap((item) =>
    isRecord(item) && typeof item.name === 'string' && typeof item.createdAt === 'number'
      ? [
          {
            name: item.name,
            createdAt: item.createdAt,
            lastUsedAt: typeof item.lastUsedAt === 'number' ? item.lastUsedAt : null,
            usage: parseUsage(item.usage),
            events: parseEvents(item.events),
          },
        ]
      : [],
  )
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
    async issue(name: string, events?: readonly EventKind[]): Promise<IssueResult> {
      const res = await call('/mcp/tokens', {
        method: 'POST',
        body: JSON.stringify({ name, ...(events ? { events } : {}) }),
      })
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
    /** 作废；成功返回新的列表，没成功是 null。 */
    async revoke(name: string): Promise<McpToken[] | null> {
      const res = await call(`/mcp/tokens/${encodeURIComponent(name)}`, { method: 'DELETE' })
      return res?.ok ? ((await list()) ?? []) : null
    },
  }
}

export const mcpTokensClient = createMcpTokensClient()
