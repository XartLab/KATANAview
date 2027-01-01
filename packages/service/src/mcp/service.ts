// SPDX-License-Identifier: AGPL-3.0-only
// MCP 端点的服务（#451，决策记录 0060）：令牌与工具说明按范围（access.ts 的 Principal）各一份，页面待执行队列由 page-calls/ 共用。
// 令牌记着是哪个范围发的：带它调 /mcp 的工具调用就放进那个范围的队列，所以测试车道里发的令牌只会碰到那条车道的页面。
// 只有 main 范围存盘（数据目录的 mcp-tokens.json、mcp-tools.json）；车道的在内存里，车道没了就没了。

import { join } from 'node:path'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import type { PageCallsService } from '../page-calls/queue.ts'
import { createMailbox, type Mailbox } from './mailbox.ts'
import { createTokenStore, type TokenStore } from './tokens.ts'
import { createToolsStore, type ToolsStore } from './tools.ts'

/** 页面最近一次来取在多久之内算「窗口开着」：页面的运行宿主每 1000 毫秒（src/connections/sources/tasks.ts 的 HOST_POLL_MS）取一次，三次没来算没开（0060 第 1 节）。 */
export const WINDOW_MS = 3000
/** 窗口开着但一次调用多久没交回就放弃：SDK 客户端的默认请求超时是 60 秒（shared/protocol 的 DEFAULT_REQUEST_TIMEOUT_MSEC），
 * 减 10 秒余量，让 Agent 先收到我们的原因而不是它自己的超时（0060 第 1 节，2026-11-24 读 SDK 1.32.2）。 */
export const REPLY_MS = 50_000

export type McpScope = { tokens: TokenStore; tools: ToolsStore; mailbox: Mailbox }

/** 可调项（测试里压小）。 */
export type McpTuning = { windowMs?: number; replyMs?: number; keepAliveMs?: number; now?: () => number }

export type McpService = {
  readonly pageCalls: PageCallsService
  readonly windowMs: number
  readonly replyMs: number
  /** 通知流的心跳间隔；不给用 SDK 的默认 15 秒（Node 的 fetch 5 分钟收不到数据就断流）。 */
  readonly keepAliveMs?: number
  /** 服务的时钟（测试里可换）：限流的响应头按它算「多少秒后回满」。 */
  readonly now: () => number
  of(principal: Principal): McpScope
  /** 认一个出示的令牌：对上了回令牌名与发它的范围。 */
  resolve(presented: string): { name: string; principal: Principal } | null
  close(): void
  /** 范围没了（测试车道清理）；main 的不动。 */
  detach(principal: Principal): void
  /**
   * 在关闭服务或清理测试车道之前，通知路由关掉对应的 MCP 会话。
   */
  readonly detachHooks: Set<(principal: Principal) => void>
}

export function createMcpService(options: {
  dataDir?: string
  pageCalls: PageCallsService
  tuning?: McpTuning
}): McpService {
  const { now = Date.now } = options.tuning ?? {}
  const scopes = new Map<Principal, McpScope>()
  const open = (principal: Principal): McpScope => {
    const dir = principal === MAIN_PRINCIPAL ? options.dataDir : undefined
    const tokens = createTokenStore({ ...(dir ? { path: join(dir, 'mcp-tokens.json') } : {}), now })
    const scope: McpScope = {
      tokens,
      tools: createToolsStore(dir ? { path: join(dir, 'mcp-tools.json') } : {}),
      mailbox: createMailbox({ now, tokens, ...(dir ? { path: join(dir, 'mcp-chat.sqlite') } : {}) }),
    }
    scopes.set(principal, scope)
    return scope
  }
  // main 的令牌要在第一个请求之前就读进来：/mcp 是靠令牌认出范围的。
  open(MAIN_PRINCIPAL)
  const detachHooks = new Set<(principal: Principal) => void>()
  return {
    detachHooks,
    pageCalls: options.pageCalls,
    windowMs: options.tuning?.windowMs ?? WINDOW_MS,
    replyMs: options.tuning?.replyMs ?? REPLY_MS,
    keepAliveMs: options.tuning?.keepAliveMs,
    now,
    of: (principal) => scopes.get(principal) ?? open(principal),
    resolve(presented) {
      for (const [principal, scope] of scopes) {
        const found = scope.tokens.resolve(presented)
        if (found) return { name: found.name, principal }
      }
      return null
    },
    close() {
      for (const [principal, scope] of scopes) {
        for (const hook of detachHooks) hook(principal)
        scope.mailbox.dispose()
      }
      scopes.clear()
    },
    detach(principal) {
      if (principal === MAIN_PRINCIPAL) return
      for (const hook of detachHooks) hook(principal)
      scopes.get(principal)?.mailbox.dispose()
      scopes.delete(principal)
    },
  }
}
