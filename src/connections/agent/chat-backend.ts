// SPDX-License-Identifier: AGPL-3.0-only
// 对话后端接口（#1915 第一刀，决策记录 0038 修订：OpenAlice 降为可选后端之一）：对话面板只认这一个接口，
// 开会话、读快照、发消息、中止、回应审批请求；谁在后面答话（OpenAlice、模拟 Agent，以后的自带后端）面板不管。
// 快照与消息的形状照 OpenAlice 的 Web 对话接口定下来的（alice.ts 的文件头写了出处），别的后端交同样形状的快照。
// 不碰 React 与 DOM。

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'toolCall'; id: string; name: string; arguments: unknown }
  | { type: 'data'; value: unknown }

export type ChatMessage =
  | { role: 'user'; content: readonly ChatContentPart[] | string; timestamp?: number }
  | { role: 'assistant'; content: readonly ChatContentPart[]; timestamp?: number }
  | {
      role: 'toolResult'
      toolCallId: string
      toolName: string
      content: readonly ChatContentPart[] | string
      isError: boolean
      timestamp?: number
    }
  | { role: 'notice'; text: string; timestamp?: number }
  | { role: 'unknown'; value: unknown; timestamp?: number }

export type ChatRequestOption = { id: string; label: string; tone: 'allow' | 'deny' | 'neutral' }

/** Agent 自己答不了、要人回答的：工具权限或提问。选项照它给的原样画，按选项 id 回答，不自己编选项。 */
export type ChatRequest = {
  id: string
  kind: 'permission' | 'question'
  allowText?: boolean
  secret?: boolean
  title: string
  description?: string
  tool?: { name: string; input: unknown }
  options: readonly ChatRequestOption[]
  createdAt: number
}

export type ChatPhase =
  | 'starting'
  | 'idle'
  | 'working'
  | 'awaiting-input'
  | 'compacting'
  | 'retrying'
  | 'stopped'
  | 'failed'

/** 会话快照。streamingMessage 是正在写的那一条，整条替换，不往上拼；revision 只收更新的。 */
export type ChatSnapshot = {
  agent: string
  phase: ChatPhase
  messages: readonly ChatMessage[]
  streamingMessage: ChatMessage | null
  requests: readonly ChatRequest[]
  error: string | null
  revision: number
  /** 这一轮里有几个工具调用正在另一个浏览器或设备上执行（自带后端，#3023）：这里不重复执行，等那边交回结果。 */
  elsewhere?: number
}

/** 面板记住的会话（存在工作区里）：后端里的工作区 id 与会话 id。 */
export type ChatSession = { wsId: string; sessionId: string }

/** 会话历史的一行（#3022，TSP H06）：后端那头的会话清单，以后端为准（换浏览器、换设备、清了本地存储都从这里取）。
 * title 是人改的名字或第一句话（titled 说明是不是人改的）；messages 是人和 Agent 说的话的条数；phase 是 working 等时正在写；
 * match 是按关键字搜时内容里命中的那一段（标题命中或没搜是 null）。 */
export type ChatSessionSummary = {
  session: ChatSession
  title: string
  titled: boolean
  createdAt: number
  updatedAt: number
  messages: number
  phase: ChatPhase
  agent: string
  match: string | null
}

/** 会话目录：列出、搜、改名、删除。后端有清单接口才有（自带后端有；OpenAlice 的 Web 对话接口没有列会话的，#3022 遗留）。 */
export type ChatDirectory = {
  /** 最后更新的在前；query 不空时只留标题或内容里有它的。 */
  list(query: string, signal?: AbortSignal): Promise<readonly ChatSessionSummary[]>
  /** 空白是改回用第一句话。 */
  rename(session: ChatSession, title: string): Promise<void>
  /** 删掉后端里的这个会话（所有设备上都没了）。 */
  remove(session: ChatSession): Promise<void>
}

/** 闲时多久拉一次（对话面板的会话与报告格子共用，照 OpenAlice 自己页面的 1.5 秒）。 */
export const CHAT_IDLE_MS = 1500
/** 出错（连不上）后隔多久再试。 */
export const CHAT_RETRY_MS = 3000

/** 会话的进程没在跑（后端重启过、会话被暂停）：调用方 open 一次再读。 */
export class ChatGone extends Error {}
/** 后端里没有这个会话了（删掉了）：只能开新对话。 */
export class ChatMissing extends Error {}

export type ChatBackend = {
  /** 哪一种后端：OpenAlice、开发版的模拟、本机服务里的「自带」（builtin-chat.ts）、经本机服务中转的 MCP 收件人（mcp-chat.ts）。 */
  readonly kind: 'openalice' | 'sim' | 'builtin' | 'mcp'
  /** 这个后端实例的标识：OpenAlice 是它的地址，模拟是 'sim'，自带是 'builtin'，MCP 是 mcp:<令牌名>@<发放时刻>（mcpBackendId）。 */
  readonly id: string
  /** 连得上吗。 */
  probe(signal?: AbortSignal): Promise<{ ok: true; version: string } | { ok: false; message: string }>
  /** 新对话，第一句话一起发出去。 */
  start(prompt: string): Promise<ChatSession>
  /** 快照；给了 revision 且没变时是 null。会话的进程没在跑会抛 ChatGone，会话没了（删掉了）抛 ChatMissing。 */
  read(session: ChatSession, revision?: number): Promise<ChatSnapshot | null>
  open(session: ChatSession): Promise<ChatSnapshot>
  prompt(session: ChatSession, message: string): Promise<ChatSnapshot>
  abort(session: ChatSession): Promise<ChatSnapshot>
  /** 回答一个请求：选项 id；允许自己写的提问传空选项与文字。 */
  respond(session: ChatSession, requestId: string, optionId: string, text?: string): Promise<ChatSnapshot>
  /** 会话目录；没有就是这个后端列不出会话。 */
  readonly directory?: ChatDirectory
}

/** 正在一轮里：等人回答（awaiting-input）也算，这时输入框是「停止」，回答卡才是往下走的路。照 OpenAlice 的 isBusy。 */
export const chatBusy = (phase: ChatPhase | undefined): boolean =>
  phase === 'working' || phase === 'retrying' || phase === 'compacting' || phase === 'awaiting-input'

// 新对话的第一句话后面附一段说明（分析工具的格式，#182）：Agent 读得到，对话里画用户的话时只画说明之前的。
// OpenAlice 没有给会话加系统提示的接口，这是 #182 定的退路；以后它有了工作区技能，就改成技能，这一段删掉。
const BRIEF_MARKER = '\n\n<!-- katana:brief -->\n'

export const withBrief = (text: string, brief: string): string => `${text}${BRIEF_MARKER}${brief}`

/** 用户自己写的那部分。 */
export const withoutBrief = (text: string): string => {
  const at = text.indexOf(BRIEF_MARKER)
  return at < 0 ? text : text.slice(0, at)
}
