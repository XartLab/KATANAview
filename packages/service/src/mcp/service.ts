// SPDX-License-Identifier: AGPL-3.0-only
// MCP 端点的服务（#451，决策记录 0060）：令牌与工具说明按范围（access.ts 的 Principal）各一份，页面待执行队列由 page-calls/ 共用。
// 令牌记着是哪个范围发的：带它调 /mcp 的工具调用就放进那个范围的队列，所以测试车道里发的令牌只会碰到那条车道的页面。
// 只有 main 范围存盘（数据目录的 mcp-tokens.json、mcp-tools.json）；车道的在内存里，车道没了就没了。
// 事件流（#2778）按范围各一份续传账与开着的流（feed.ts），票据全服务一份（票据里记着范围）。

import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createTicketStore, MAIN_PRINCIPAL, type Principal, type TicketStore } from '../access.ts'
import type { PageCallsService } from '../page-calls/queue.ts'
import { createEventFeed, type EventFeed, type EventTicket } from './feed.ts'
import { HEARTBEAT_MS, EVENTS_TICKET_TTL_MS } from './timing.ts'
import type { EventInput, McpEvent } from './journal.ts'
import { DEFAULT_RATE, parseRate, take, usage, type Bucket, type RateConfig, type Usage } from './rate-limit.ts'
import { createTokenStore, type TokenStore } from './tokens.ts'
import { createToolsStore, type ToolsStore } from './tools.ts'

/** 页面最近一次来取在多久之内算「窗口开着」：页面的运行宿主每 1000 毫秒（src/connections/sources/tasks.ts 的 HOST_POLL_MS）取一次，三次没来算没开（0060 第 1 节）。 */
export const WINDOW_MS = 3000
/** 窗口开着但一次调用多久没交回就放弃：SDK 客户端的默认请求超时是 60 秒（shared/protocol 的 DEFAULT_REQUEST_TIMEOUT_MSEC），
 * 减 10 秒余量，让 Agent 先收到我们的原因而不是它自己的超时（0060 第 1 节，2026-11-24 读 SDK 1.32.2）。 */
export const REPLY_MS = 50_000

export type McpScope = {
  tokens: TokenStore
  tools: ToolsStore
  /** 每个令牌（按名字）一只令牌桶（rate-limit.ts）；只在内存里，服务重启从满桶起（同 TSP：重启清零无害）。 */
  buckets: Map<string, Bucket>
  /** 事件流：续传账与开着的流。 */
  feed: EventFeed
}

/** 可调项（测试里压小）。rate 是限流（默认照 TSP 的每分钟 120、突发 20，见 rate-limit.ts）。 */
export type McpTuning = {
  windowMs?: number
  replyMs?: number
  now?: () => number
  rate?: RateConfig
  /** 事件流的票据有效期、心跳间隔、启动编号（测试里固定）。 */
  ticketTtlMs?: number
  heartbeatMs?: number
  epoch?: string
}

/** 从环境变量读限流配置：KATANA_MCP_RATE_PER_MINUTE、KATANA_MCP_RATE_BURST（照 TSP 用环境变量 OPEN_API_RATE_LIMIT_PER_MIN 配）。 */
export const mcpRateFromEnv = (env: Record<string, string | undefined>): RateConfig =>
  parseRate({ perMinute: env.KATANA_MCP_RATE_PER_MINUTE, burst: env.KATANA_MCP_RATE_BURST })

export type Admission = { allowed: true } | { allowed: false; retryAfterSec: number }

export type McpService = {
  readonly pageCalls: PageCallsService
  readonly windowMs: number
  readonly replyMs: number
  readonly rate: RateConfig
  readonly heartbeatMs: number
  /** 事件流的一次性票据（同 WebSocket 那一份 TicketStore）。 */
  readonly tickets: TicketStore<EventTicket>
  of(principal: Principal): McpScope
  /** 一个事件进了这个范围：记账并推给开着的流。 */
  publish(principal: Principal, input: EventInput): McpEvent
  /** 这个令牌来了一次调用：放不放行（令牌桶扣一次）。 */
  admit(principal: Principal, name: string): Admission
  /** 这个令牌近一分钟的用量（界面的用量条）。 */
  usage(principal: Principal, name: string): Usage
  /** 认一个出示的令牌：对上了回令牌名与发它的范围。 */
  resolve(presented: string): { name: string; principal: Principal; version: string } | null
  /** 范围没了（测试车道清理）；main 的不动。 */
  detach(principal: Principal): void
}

export function createMcpService(options: {
  dataDir?: string
  pageCalls: PageCallsService
  tuning?: McpTuning
}): McpService {
  const { now = Date.now, rate = DEFAULT_RATE } = options.tuning ?? {}
  // 启动编号：续传编号的前半段，每次启动不同，Agent 带回别的启动的编号就知道服务重启过（journal.ts）。
  const epoch = options.tuning?.epoch ?? randomBytes(4).toString('hex')
  const scopes = new Map<Principal, McpScope>()
  const open = (principal: Principal): McpScope => {
    const dir = principal === MAIN_PRINCIPAL ? options.dataDir : undefined
    const scope: McpScope = {
      tokens: createTokenStore({ ...(dir ? { path: join(dir, 'mcp-tokens.json') } : {}), now }),
      tools: createToolsStore(dir ? { path: join(dir, 'mcp-tools.json') } : {}),
      buckets: new Map(),
      feed: createEventFeed(epoch),
    }
    scopes.set(principal, scope)
    return scope
  }
  // main 的令牌要在第一个请求之前就读进来：/mcp 是靠令牌认出范围的。
  open(MAIN_PRINCIPAL)
  const scopeOf = (principal: Principal) => scopes.get(principal) ?? open(principal)
  return {
    pageCalls: options.pageCalls,
    windowMs: options.tuning?.windowMs ?? WINDOW_MS,
    replyMs: options.tuning?.replyMs ?? REPLY_MS,
    rate,
    heartbeatMs: options.tuning?.heartbeatMs ?? HEARTBEAT_MS,
    tickets: createTicketStore<EventTicket>({ now, ttlMs: options.tuning?.ticketTtlMs ?? EVENTS_TICKET_TTL_MS }),
    of: scopeOf,
    publish: (principal, input) => scopeOf(principal).feed.publish(input),
    admit(principal, name) {
      const { buckets } = scopeOf(principal)
      const result = take(buckets.get(name) ?? null, now(), rate)
      buckets.set(name, result.bucket)
      return result.allowed ? { allowed: true } : { allowed: false, retryAfterSec: result.retryAfterSec }
    },
    usage: (principal, name) => usage(scopeOf(principal).buckets.get(name) ?? null, now(), rate),
    resolve(presented) {
      for (const [principal, scope] of scopes) {
        const found = scope.tokens.resolve(presented)
        const current = found ? scope.tokens.current(found.name) : null
        if (found && current) return { name: found.name, principal, version: current.version }
      }
      return null
    },
    detach(principal) {
      if (principal === MAIN_PRINCIPAL) return
      scopes.get(principal)?.feed.closeAll()
      scopes.delete(principal)
    },
  }
}
