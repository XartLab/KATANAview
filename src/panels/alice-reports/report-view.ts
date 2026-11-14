// SPDX-License-Identifier: AGPL-3.0-only
import type { AliceReport } from '../../connections/alice'
import type { ChatSession } from '../../connections/chat-backend'

// 报告格子（#662）里不碰 React 的两件事：列表上写的标题、「回复」回到哪个会话。

/** 列表上的标题：正文第一行非空的字，去掉 Markdown 标题与引用的前缀；正文是空的为空串。 */
export function reportTitle(body: string): string {
  for (const line of body.split('\n')) {
    const text = line.replace(/^\s*(?:#{1,6}\s+|>\s*)/, '').trim()
    if (text) return text
  }
  return ''
}

/**
 * 「回复」接着的会话：报告带交互会话的 id 时，就是它所在工作区里的那个会话（OpenAlice 的 InboxPage 也按工作区的会话列表找这个 id）。
 * 只有无人值守运行（runId）或手动推送的报告没有可回的会话，是 null，不出「回复」。
 */
export const replySession = (report: AliceReport): ChatSession | null =>
  report.origin?.sessionId ? { wsId: report.workspaceId, sessionId: report.origin.sessionId } : null
