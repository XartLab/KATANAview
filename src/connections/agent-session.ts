// SPDX-License-Identifier: AGPL-3.0-only
import type { AgentId } from './agents'
import type { ChatSession } from './chat-backend'

// 对话面板记住的会话（#181）：存在面板设置的 session 里（JSON），连同是哪个 Agent 的；报告格子的「回复」（#662）也照它写。换了 Agent，旧会话不认（另一个 Agent 里没有它）。

export type StoredSession = ChatSession & { agent: AgentId }

export function readSession(value: unknown, agent: AgentId | null): ChatSession | null {
  if (typeof value !== 'string' || !value || !agent) return null
  try {
    const parsed = JSON.parse(value) as Partial<StoredSession>
    return parsed.agent === agent && typeof parsed.wsId === 'string' && typeof parsed.sessionId === 'string'
      ? { wsId: parsed.wsId, sessionId: parsed.sessionId }
      : null
  } catch {
    return null
  }
}

export const writeSession = (session: ChatSession, agent: AgentId): string =>
  JSON.stringify({ agent, wsId: session.wsId, sessionId: session.sessionId })
