// SPDX-License-Identifier: AGPL-3.0-only
// MCP 事件流的一个范围的状态（#2778）：续传账（journal.ts）加开着的流。事件进来记账、推给事件范围对得上的流。
// 跟 events.ts 的 HTTP 处理分开：service.ts 按范围持有它，不引 HTTP 那一层。

import type { Principal } from '../access.ts'
import { append, emptyJournal, type EventInput, type EventKind, type Journal, type McpEvent } from './journal.ts'

/** 一个范围里同时开着的流：同 WebSocket 的 MAX_CONNECTIONS（server.ts，16）；待实测（#2779）。 */
export const MAX_STREAMS = 16

/**
 * 票据带的：哪个范围的哪个令牌、哪一版换的（version 是令牌存的摘要，同名换新就变）。事件范围不放进票据，开流时按令牌现读；
 * 版本对不上（换票后同名换新了）或令牌没了都不给开（PR #2782 审查：只绑名字时，换新前拿到的票据换新后还能开流）。
 */
export type EventTicket = { principal: Principal; name: string; version: string }

export type Stream = { name: string; kinds: readonly EventKind[]; push(event: McpEvent): void; close(): void }

export type EventFeed = {
  journal(): Journal
  publish(input: EventInput): McpEvent
  /** 挂一条流；满了回 null。返回摘下的函数。 */
  attach(stream: Stream): (() => void) | null
  /** 断开这个令牌开着的流（作废令牌时）。 */
  closeFor(name: string): void
  closeAll(): void
}

export function createEventFeed(epoch: string, maxStreams = MAX_STREAMS): EventFeed {
  let journal = emptyJournal(epoch)
  const streams = new Set<Stream>()
  return {
    journal: () => journal,
    publish(input) {
      const next = append(journal, input)
      journal = next.journal
      for (const stream of streams) if (stream.kinds.includes(next.event.kind)) stream.push(next.event)
      return next.event
    },
    attach(stream) {
      if (streams.size >= maxStreams) return null
      streams.add(stream)
      return () => streams.delete(stream)
    },
    closeFor(name) {
      // close() 会把它从集合里摘掉：Set 边遍历边删当前项是安全的（ECMAScript 规定删掉的项不再访问，其余照常）。
      for (const stream of streams) if (stream.name === name) stream.close()
    },
    closeAll() {
      for (const stream of streams) stream.close()
    },
  }
}
