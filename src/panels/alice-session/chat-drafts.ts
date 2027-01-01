// SPDX-License-Identifier: AGPL-3.0-only
import type { ChatSession } from '../../connections/agent/chat-backend'
import type { PanelHost } from '../kit/host'

// 草稿只留在内存里。历史列表会卸载输入框，发送结果可能在另一个实例挂载后才回来。
export type Draft = { text: string; alert: string | null; restore?: (text: string) => void }
const savedInputs = new WeakMap<PanelHost['store'], Map<string, Draft>>()

export function draftsFor(store: PanelHost['store']) {
  let drafts = savedInputs.get(store)
  if (!drafts) {
    drafts = new Map()
    savedInputs.set(store, drafts)
  }
  return drafts
}

/** 草稿按「面板、后端、会话」分开；conversation 空串是还没开会话的新对话。 */
export const draftKey = (panelId: string, backendId: string, conversation: string) =>
  JSON.stringify([panelId, backendId, conversation])

export const conversationOf = ({ wsId, sessionId }: ChatSession) => `${wsId}/${sessionId}`

/** 第一句话开好会话时调一次：新对话的草稿整个挪给它（同一个对象，还挂着的输入框卸下时接着写进来）。 */
export function adoptNewDraft(store: PanelHost['store'], panelId: string, backendId: string, conversation: string) {
  const drafts = draftsFor(store)
  const from = draftKey(panelId, backendId, '')
  const draft = drafts.get(from)
  if (!draft) return
  drafts.set(draftKey(panelId, backendId, conversation), draft)
  drafts.delete(from)
}
