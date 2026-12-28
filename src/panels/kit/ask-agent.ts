// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useSyncExternalStore } from 'react'
import { agentClient } from '../../connections/agent/agents'
import { hotkeyKeys, matchHotkey, type KeyEventLike } from '../../hotkeys/match'
import type { PanelHost } from './host'
import type { ActionResult, MenuEntry, ShellDialog } from './types'

// 「问 Agent」（#786，决策记录 0038 的「指着问」）：图表、交易表、日志把选中的东西写成一段话，带进 Agent 对话的输入框，不自动发送。
// 照 Cursor 的 Add to chat、VS Code Copilot 的 Ask（只参考行为）。这里放三处入口共用的：菜单项、快捷键判断、没连 Agent 时的去处，
// 和「摘要文字交给对话面板」的短暂通道（控制器放进来，对话面板的输入框取走；输入框里的字是用户自己的草稿，不进存档，不走 panelAction）。

/** 菜单项「问 Agent」：三处右键菜单用同一个名字与键。 */
export const askAgentEntry = (onSelect: () => void): MenuEntry => ({
  type: 'item',
  label: t`问 Agent`,
  keys: hotkeyKeys('agent.ask'),
  onSelect,
})

/**
 * 焦点在文字输入框里（输入框、文本域、下拉、可编辑区域）：这时的键是打字，Ctrl+I 不触发「问 Agent」，不打断打字
 * （对话输入框本身也一样）。只看事件目标的几个字段，单测不用起 DOM。
 */
export function isTextEntry(target: EventTarget | null): boolean {
  const node = target as {
    tagName?: string
    isContentEditable?: boolean
    closest?: (selector: string) => unknown
  } | null
  if (!node) return false
  if (node.isContentEditable === true) return true
  const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : ''
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return typeof node.closest === 'function' && node.closest('[contenteditable]:not([contenteditable="false"])') != null
}

/** 这次按键是不是「问 Agent」：是表里的键、而且焦点不在文字输入框里。 */
export const isAskAgentKey = (event: KeyEventLike & { target: EventTarget | null }): boolean =>
  matchHotkey(event, ['panel']) === 'agent.ask' && !isTextEntry(event.target)

/** 现在有没有连着的 Agent：没有的话「问 Agent」只会打开连接窗，文字哪儿也没去。 */
export const agentReady = (host: Pick<PanelHost, 'store'>): boolean => {
  const agent = host.store.get().prefs.agent
  return agent.connected !== null && agentClient(agent) !== null
}

/**
 * 「问 Agent」做的事：连着 Agent 就交给宿主（打开或聚焦对话面板，text 不是 null 时新开会话、放进输入框；null 只打开面板）；
 * 没连 Agent 菜单项照样在，点了打开「连接」里的 Agent 一栏，不报错。
 */
export function askAgent(
  host: Pick<PanelHost, 'store' | 'askAgent'>,
  openDialog: (dialog: ShellDialog) => void,
  text: string | null,
  source?: string,
): ActionResult {
  if (!agentReady(host)) {
    openDialog({ type: 'connections', page: 'agent' })
    return { ok: true }
  }
  return host.askAgent(text, source)
}

/**
 * 呼出键（agent.open）打开面板以后把光标放进对话输入框，用户能直接打字。面板是刚加的时候要等它渲染出来，最多等 20 帧（起步值，待定，
 * 没有实测：渲染一般一两帧内完成，20 帧约 330ms 只是兜底；测量票 #2385）；
 * 开着好几个对话面板时取第一个看得见的（输入框上的 data-agent-input 是 alice-session/ChatComposer.tsx 打的）。
 */
export function focusAgentInput(frames = 20): void {
  const input = [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-agent-input]')].find(
    (element) => element.offsetParent !== null,
  )
  if (input) input.focus()
  else if (frames > 0) requestAnimationFrame(() => focusAgentInput(frames - 1))
}

// ---- 摘要文字交给对话面板的短暂通道 ----

/** id 递增：同一段文字再问一次也是新的一份。source 是写这段话的扩展部件（有就是第三方写的，输入框里要标明，也不重置用户当前的会话）。 */
type Draft = { id: number; text: string; source: string | null }

const drafts = new Map<string, Draft>()
const listeners = new Set<() => void>()
let counter = 0
const emit = () => {
  for (const listener of listeners) listener()
}

/** 给 widgetId 这个对话面板留一段文字，等它的输入框取走。 */
export function postDraft(widgetId: string, text: string, source: string | null = null): void {
  drafts.set(widgetId, { id: ++counter, text, source })
  emit()
}

/** 输入框取走了（id 对得上才清：期间又来了新的一份就留着）。 */
export function takeDraft(widgetId: string, id: number): void {
  if (drafts.get(widgetId)?.id !== id) return
  drafts.delete(widgetId)
  emit()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** 留给 widgetId 的那一份文字（没有是 null）。 */
export const draftFor = (widgetId: string): Draft | null => drafts.get(widgetId) ?? null

/** 对话面板读：留给自己的那一份文字。 */
export function useDraft(widgetId: string): Draft | null {
  return useSyncExternalStore(
    subscribe,
    () => draftFor(widgetId),
    () => null,
  )
}

/**
 * 输入框里该出现的文字：扩展部件来的话前面带「来自扩展 <名字>」，接在用户已经写的内容后面（不覆盖）；
 * 自己人（图表、交易表）的话照旧整段替换。部件的话只是草稿，用户自己发。
 */
export function draftInput(existing: string, draft: Pick<Draft, 'text' | 'source'>): string {
  if (draft.source === null) return draft.text
  const marked = `[${t`来自扩展 ${draft.source}`}] ${draft.text}`
  return existing === '' ? marked : `${existing}\n${marked}`
}
