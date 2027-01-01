// SPDX-License-Identifier: AGPL-3.0-only
import type { AgentPref } from './agents'
import type { ChatSession } from './chat-backend'

// 对话面板记住的会话（#181）：存在面板设置的 session 里（JSON），连同是哪个 Agent 的；报告格子的「回复」（#662）也照它写。换了 Agent，旧会话不认（另一个 Agent 里没有它）。
// MCP 收件人按名字加发放时间认：同名换发令牌后，旧会话服务端不再认，这里也不认。

/** 认会话归谁用得着的那部分 Agent 偏好。 */
type Owner = Pick<AgentPref, 'connected' | 'mcp'>

const issuedOf = ({ connected, mcp }: Owner) => (connected === 'mcp' ? mcp?.createdAt : undefined)

export function readSession(value: unknown, owner: Owner): ChatSession | null {
  if (typeof value !== 'string' || !value || !owner.connected) return null
  try {
    const parsed = JSON.parse(value) as Partial<ChatSession & { agent: string; issued: number }>
    if (parsed.agent !== owner.connected || parsed.issued !== issuedOf(owner)) return null
    if (typeof parsed.wsId !== 'string' || typeof parsed.sessionId !== 'string') return null
    if (owner.connected === 'mcp' && parsed.wsId !== owner.mcp?.name) return null
    return { wsId: parsed.wsId, sessionId: parsed.sessionId }
  } catch {
    return null
  }
}

export const writeSession = (session: ChatSession, owner: Owner): string =>
  JSON.stringify({ agent: owner.connected, issued: issuedOf(owner), wsId: session.wsId, sessionId: session.sessionId })
