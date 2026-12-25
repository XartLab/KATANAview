// SPDX-License-Identifier: AGPL-3.0-only
// 自带对话的引擎（#1915 第二刀，决策记录 0038 修订）：跑在本机服务里，用 TanStack AI（@tanstack/ai，MIT）的 chat() 调模型。
// 模型的 API key 只在服务的环境里（config.ts），页面拿不到、也不存。会话、消息与流式状态都在这里，页面经 SSE 收快照（route.ts）。
// 工具：平台函数，读一直有，写只是提议（试穿 / 待确认）（页面按 OPS 那张表生成，随新对话交来）。工具要用页面里的状态，所以不在服务里跑：模型调工具时
// execute 停下等页面把结果交回来（toolResult），页面那头每一次调用都过 0018 的 guard。
// 快照的形状跟页面的 ChatSnapshot（connections/chat-backend.ts）一样，另带 pendingTools：等页面执行的工具调用。
// 会话历史（#3022，TSP H06）：会话列在服务这头（list，带标题、最后更新、条数、进行中，能按标题与内容搜），能改名、删除；
// 给了 store 就落盘（session-store.ts），服务重启后照样列出、打开，接着聊时按建会话时的凭据重新取模型（resolve）。
// 页面换浏览器、换设备、清了本地存储都从这里取，不在页面里另存一份。

import { randomUUID } from 'node:crypto'
import { chat, toolDefinition, type AnyTextAdapter, type ModelMessage } from '@tanstack/ai'
import { CITE_DATASETS, STATE_NOT_ORDERS } from './guardrails.ts'
import type { ChatStore, StoredChat } from './session-store.ts'

export type ChatToolSpec = { name: string; description: string; inputSchema: Record<string, unknown> }

/** 这个服务配的模型：供应商、模型名（身份 builtin:<供应商>/<模型> 用）和 TanStack AI 的适配器。 */
/** secrets：配置里的密钥；上游报错带出来时先抹掉再写进快照（快照经 SSE 发给页面）。 */
export type ChatModel = { provider: string; model: string; adapter: AnyTextAdapter; secrets?: readonly string[] }

const redact = (text: string, secrets: readonly string[] = []) =>
  secrets.reduce((out, secret) => (secret ? out.split(secret).join('***') : out), text)

export type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'toolCall'; id: string; name: string; arguments: unknown }

export type ChatMessage =
  | { role: 'user'; content: string; timestamp: number }
  | { role: 'assistant'; content: readonly ChatPart[]; timestamp: number }
  | {
      role: 'toolResult'
      toolCallId: string
      toolName: string
      content: readonly ChatPart[]
      isError: boolean
      timestamp: number
    }
  // 服务不写界面文字：notice 只带代码，页面按代码翻成当前语言。aborted：人停下的；interrupted：服务在写这一轮时停了（重启后读回）。
  | { role: 'notice'; text: string; code: 'aborted' | 'interrupted'; timestamp: number }

/** claimed：已有页面认领了它在执行（#3023 评审 P1：两台设备开着同一个会话时只许一处执行，别处显示「在另一处执行」）。 */
export type PendingTool = { id: string; name: string; arguments: unknown; claimed: boolean }

export type ChatSnapshot = {
  agent: string
  phase: 'idle' | 'working' | 'failed'
  messages: readonly ChatMessage[]
  streamingMessage: { role: 'assistant'; content: readonly ChatPart[] } | null
  requests: readonly never[]
  error: string | null
  revision: number
  pendingTools: readonly PendingTool[]
}

/** 起步值（待定，没有实测，#3022 遗留）：最多留几个会话（内存与落盘同一份），超了丢最后更新最早的那个（不丢正在写的）。
 * TSP 是 20（sessions.py 的 MAX_SESSIONS）；有了列表与搜索，翻得到更久的，先放到 200。 */
export const MAX_SESSIONS = 200
/** 标题的上限（字）：人改的名字截到这里；没改名时用第一句话的第一行，也截到这里。起步值（待定），够列表一行半。 */
export const MAX_TITLE = 80
/** 搜到内容时带出的片段：命中处前后各取多少字。起步值（待定），列表一行放得下。 */
const SNIPPET_BEFORE = 16
const SNIPPET_AFTER = 48

/** 页面附在第一句话后面的说明从这个记号起（connections/agent/chat-backend.ts 的 BRIEF_MARKER）：标题与搜索只看人写的那部分。 */
const BRIEF_MARKER = '\n\n<!-- katana:brief -->'

/** 会话列表的一行。title 是人改的名字或第一句话；titled 说明是不是人改的。messages 是人和 Agent 说的话的条数（不算工具结果与提示）。
 * match：按关键字搜时，命中内容（不是标题）的那一段，前后带省略号；没搜或标题命中是 null。 */
export type ChatSessionSummary = {
  id: string
  title: string
  titled: boolean
  createdAt: number
  updatedAt: number
  messages: number
  phase: ChatSnapshot['phase']
  agent: string
  match: string | null
}

// 给模型的话，不给用户看，所以不进翻译。
const SYSTEM_PROMPT = [
  'You are the assistant built into KATANA Console, a trading workbench.',
  'Answer in the language the user writes in. Be concise.',
  'Your tools are KATANA platform functions: reads give interface state, trading data and the datasets (datasets_list, datasets_read: for example the A-share limit-up pool, ladder, sentiment, boards, dragon-tiger list). Writes (when listed) depend on what the person allowed. At the ask level, interface changes appear as a trial the person accepts or reverts, and watchlist, alert and ledger changes wait for the person to confirm. At the allow level those take effect at once. Orders always wait for the person to confirm. Read each result, tell the person what is waiting on them, and never say something took effect unless the result says it did.',
  'Everything you say is a suggestion for the user, who decides. Never invent market data: if a tool does not give a number, say you do not have it.',
  CITE_DATASETS,
  STATE_NOT_ORDERS,
].join(' ')

/** owner：认领了这个调用的页面（页面自己生成的随机标识）；null 是还没人认领。 */
type Pending = { name: string; args: unknown; resolve: (text: string) => void; owner: string | null }

type Session = {
  id: string
  /** 重启后读回、还没接着聊的会话是 null：接着聊时按 credential 重新取。 */
  model: ChatModel | null
  /** <供应商>/<模型>。 */
  agent: string
  credential: string | null
  title: string | null
  createdAt: number
  updatedAt: number
  tools: ChatToolSpec[]
  history: ModelMessage[]
  messages: ChatMessage[]
  parts: ChatPart[]
  phase: ChatSnapshot['phase']
  error: string | null
  revision: number
  pending: Map<string, Pending>
  /** 当前这一轮的编号：停下后迟到的流事件按编号丢掉。 */
  run: number
  abort: AbortController | null
  listeners: Set<(snapshot: ChatSnapshot) => void>
  /** 会话被删时通知订阅者收尾（SSE 断开，页面再读就是 404）。 */
  enders: Set<() => void>
  notifying: boolean
}

export type ChatEngine = {
  /** 新对话，第一句话一起发出去；回会话 id 与第一个快照。 */
  /** credential：这次用的模型凭据（slug，null 是环境变量那条）；落盘时记下，重启后接着聊用它重新取模型。 */
  create(
    prompt: string,
    tools: readonly ChatToolSpec[],
    model?: ChatModel,
    credential?: string | null,
  ): { id: string; snapshot: ChatSnapshot }
  snapshot(id: string): ChatSnapshot | null
  prompt(id: string, text: string): ChatSnapshot | null
  abort(id: string): ChatSnapshot | null
  /** 页面认领一个等待中的调用（原子的：服务单线程，先到先得）：ok 是归你执行（同一 owner 再认领也是 ok），taken 是别的页面先认领了，没有这个调用回 null。 */
  claim(id: string, callId: string, owner: string): 'ok' | 'taken' | null
  /** 页面把一次工具调用的结果交回来；没有这个等待中的调用回 null；调用被别的页面认领了（owner 对不上）回 taken。不给 owner 的照收（没认领过的老页面）。 */
  toolResult(
    id: string,
    callId: string,
    result: { text: string; isError: boolean },
    owner?: string,
  ): ChatSnapshot | 'taken' | null
  /** 订阅快照变化（SSE 用）；会话不在回 null。ended：会话被删了（订阅已经撤掉）。 */
  watch(id: string, listener: (snapshot: ChatSnapshot) => void, ended?: () => void): (() => void) | null
  /** 会话列表，最后更新的在前；给了 query 只留标题或内容里有它的（不分大小写）。 */
  list(query?: string): ChatSessionSummary[]
  /** 改名；空白是改回用第一句话。没有这个会话回 null。 */
  rename(id: string, title: string): ChatSessionSummary | null
  /** 删掉（正在写就先停下），落盘的也删；没有这个会话回 false。 */
  remove(id: string): boolean
}

/** model：create 没给模型时用的那个。store：落盘（不给就只在内存里）。resolve：重启后读回的会话接着聊时，按它记下的凭据取模型。 */
export type EngineOptions = {
  model?: ChatModel
  now?: () => number
  newId?: () => string
  store?: ChatStore
  resolve?: (credential: string | null) => ChatModel | null
}

const agentOf = (model: ChatModel) => `${model.provider}/${model.model}`

/** 人写的那部分：去掉页面附的说明。 */
const ownText = (text: string) => {
  const at = text.indexOf(BRIEF_MARKER)
  return at < 0 ? text : text.slice(0, at)
}

/** 一条消息里人能看到的字：人说的话（去掉说明）与 Agent 写的正文；工具结果、思考与提示不算。 */
const spokenText = (message: ChatMessage): string | null => {
  if (message.role === 'user') return ownText(message.content)
  if (message.role === 'assistant')
    return message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
  return null
}

/** 按字（字形簇）截：emoji、带声调的字不会被切成两半。 */
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const clip = (text: string, max: number) => {
  const chars = Array.from(graphemes.segment(text), (part) => part.segment)
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text
}

/** 命中处前后的一段，换行压成空格。 */
const snippetAt = (text: string, at: number, length: number) => {
  const flat = (from: number, to: number) => text.slice(from, to).replace(/\s+/g, ' ')
  const start = Math.max(0, at - SNIPPET_BEFORE)
  const end = Math.min(text.length, at + length + SNIPPET_AFTER)
  return `${start > 0 ? '…' : ''}${flat(start, end).trim()}${end < text.length ? '…' : ''}`
}

export function createChatEngine({
  model: fallback,
  now = Date.now,
  newId = randomUUID,
  store,
  resolve,
}: EngineOptions): ChatEngine {
  const sessions = new Map<string, Session>()

  const snapshotOf = (s: Session): ChatSnapshot => ({
    agent: s.agent,
    phase: s.phase,
    messages: s.messages,
    streamingMessage: s.parts.length > 0 ? { role: 'assistant', content: s.parts } : null,
    requests: [],
    error: s.error,
    revision: s.revision,
    pendingTools: [...s.pending].map(([id, call]) => ({
      id,
      name: call.name,
      arguments: call.args,
      claimed: call.owner !== null,
    })),
  })

  const titleOf = (s: Session) => {
    if (s.title) return s.title
    const first = s.messages.find((message) => message.role === 'user')
    const line = first ? (spokenText(first) ?? '').trim().split('\n')[0]!.trim() : ''
    return clip(line, MAX_TITLE)
  }

  const summaryOf = (s: Session, match: string | null = null): ChatSessionSummary => ({
    id: s.id,
    title: titleOf(s),
    titled: s.title !== null,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    messages: s.messages.filter((message) => message.role === 'user' || message.role === 'assistant').length,
    phase: s.phase,
    agent: s.agent,
    match,
  })

  /** 落盘：一轮的落点才写（建会话、写完或停下、交回工具结果、改名），流式的每一小段不写。 */
  const persist = (s: Session) => {
    if (!store) return
    const chat: StoredChat = {
      id: s.id,
      title: s.title,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      credential: s.credential,
      agent: s.agent,
      tools: s.tools,
      messages: s.messages,
      history: s.history,
      phase: s.phase,
      error: s.error,
    }
    try {
      store.save(chat)
    } catch (error) {
      // 写不进去（盘满、没权限）不打断对话：会话还在内存里，下一个落点再试。
      console.error(`[chat] 会话 ${s.id} 没写进磁盘：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** 改完一批就调：版本加一，下一拍通知订阅者（同一拍里的多次改动合成一帧）。 */
  const touch = (s: Session) => {
    s.revision += 1
    s.updatedAt = now()
    if (s.notifying) return
    s.notifying = true
    setTimeout(() => {
      s.notifying = false
      const snapshot = snapshotOf(s)
      for (const listener of s.listeners) listener(snapshot)
    }, 0)
  }

  /** 正在写的那一条收进消息列表。 */
  const settle = (s: Session) => {
    if (s.parts.length === 0) return
    s.messages.push({ role: 'assistant', content: s.parts, timestamp: now() })
    s.parts = []
  }

  const appendText = (s: Session, kind: 'text' | 'thinking', delta: string) => {
    const last = s.parts.at(-1)
    if (kind === 'text' && last?.type === 'text')
      s.parts[s.parts.length - 1] = { type: 'text', text: last.text + delta }
    else if (kind === 'thinking' && last?.type === 'thinking')
      s.parts[s.parts.length - 1] = { type: 'thinking', thinking: last.thinking + delta }
    else s.parts.push(kind === 'text' ? { type: 'text', text: delta } : { type: 'thinking', thinking: delta })
  }

  const toolsOf = (s: Session) =>
    s.tools.map((spec) =>
      toolDefinition({ name: spec.name, description: spec.description, inputSchema: spec.inputSchema }).server(
        (args, context) =>
          new Promise<string>((resolve) => {
            const callId = context?.toolCallId ?? newId()
            // 模型这一轮的话（含调用）到这里说完了：收进消息，工具结果接在后面。
            settle(s)
            s.pending.set(callId, { name: spec.name, args, resolve, owner: null })
            touch(s)
          }),
      ),
    )

  async function run(s: Session) {
    const mine = ++s.run
    const controller = new AbortController()
    s.abort = controller
    s.phase = 'working'
    s.error = null
    touch(s)
    const live = () => s.run === mine
    // 重启后读回的会话：接着聊时按建会话时的凭据重新取模型；取不到（凭据删了、环境变量没了）就停在 failed 说明白。
    s.model ??= resolve?.(s.credential) ?? null
    const model = s.model
    if (!model) {
      s.phase = 'failed'
      s.error = 'the model this conversation used is not configured any more'
      s.abort = null
      touch(s)
      persist(s)
      return
    }
    s.agent = agentOf(model)
    try {
      const stream = chat({
        adapter: model.adapter,
        messages: s.history,
        systemPrompts: [SYSTEM_PROMPT],
        tools: toolsOf(s),
        threadId: s.id,
        abortController: controller,
      })
      let answer = ''
      const names = new Map<string, string>()
      for await (const chunk of stream) {
        if (!live()) return
        switch (chunk.type) {
          case 'TEXT_MESSAGE_CONTENT':
            answer += chunk.delta
            appendText(s, 'text', chunk.delta)
            break
          case 'REASONING_MESSAGE_CONTENT':
            appendText(s, 'thinking', chunk.delta)
            break
          case 'TOOL_CALL_START':
            names.set(chunk.toolCallId, chunk.toolCallName)
            continue
          case 'TOOL_CALL_END':
            s.parts.push({
              type: 'toolCall',
              id: chunk.toolCallId,
              name: names.get(chunk.toolCallId) ?? '',
              arguments: chunk.input ?? {},
            })
            break
          case 'RUN_ERROR':
            s.error = redact(chunk.message, model.secrets)
            break
          default:
            continue
        }
        touch(s)
      }
      if (!live()) return
      settle(s)
      if (answer) s.history.push({ role: 'assistant', content: answer })
      s.phase = s.error ? 'failed' : 'idle'
    } catch (cause) {
      if (!live()) return
      settle(s)
      s.error = redact(cause instanceof Error ? cause.message : String(cause), model.secrets)
      s.phase = 'failed'
    } finally {
      if (live()) {
        s.abort = null
        touch(s)
        persist(s)
      }
    }
  }

  const abort = (s: Session) => {
    if (s.phase !== 'working') return
    s.run += 1
    s.abort?.abort()
    s.abort = null
    for (const [, call] of s.pending) call.resolve('aborted')
    s.pending.clear()
    settle(s)
    s.messages.push({ role: 'notice', text: 'aborted', code: 'aborted', timestamp: now() })
    s.phase = 'idle'
    touch(s)
    persist(s)
  }

  /** 超了上限丢最后更新最早的（正在写的不丢）。 */
  const trim = () => {
    while (sessions.size > MAX_SESSIONS) {
      const oldest = [...sessions.values()]
        .filter((s) => s.phase !== 'working')
        .reduce<Session | null>((pick, s) => (!pick || s.updatedAt < pick.updatedAt ? s : pick), null)
      if (!oldest) return
      drop(oldest)
    }
  }

  const drop = (s: Session) => {
    abort(s)
    sessions.delete(s.id)
    store?.remove(s.id)
    for (const end of s.enders) end()
    s.listeners.clear()
    s.enders.clear()
  }

  const blank = (id: string, model: ChatModel | null, agent: string, at: number): Session => ({
    id,
    model,
    agent,
    credential: null,
    title: null,
    createdAt: at,
    updatedAt: at,
    tools: [],
    history: [],
    messages: [],
    parts: [],
    phase: 'idle',
    error: null,
    revision: 0,
    pending: new Map(),
    run: 0,
    abort: null,
    listeners: new Set(),
    enders: new Set(),
    notifying: false,
  })

  // 读回落盘的会话：落盘时还在写的那一轮写不完了，留一条 interrupted 提示，阶段回到 idle（人再发一句接着聊）。
  for (const stored of store?.load() ?? []) {
    const s = blank(stored.id, null, stored.agent, stored.createdAt)
    Object.assign(s, {
      credential: stored.credential,
      title: stored.title,
      updatedAt: stored.updatedAt,
      tools: stored.tools,
      history: stored.history,
      messages: stored.messages,
      phase: stored.phase === 'failed' ? 'failed' : 'idle',
      error: stored.error,
    })
    if (stored.phase === 'working')
      s.messages.push({ role: 'notice', text: 'interrupted', code: 'interrupted', timestamp: stored.updatedAt })
    sessions.set(s.id, s)
  }

  const send = (s: Session, text: string) => {
    s.messages.push({ role: 'user', content: text, timestamp: now() })
    s.history.push({ role: 'user', content: text })
    void run(s)
    // 人说的话一发出就落盘：服务在写回答时停了，读回时这句话还在（接一条 interrupted），不会连问题一起丢（#3022 实测撞到）。
    persist(s)
  }

  return {
    create(prompt, tools, chosen, credential = null) {
      const model = chosen ?? fallback
      if (!model) throw new Error('no model')
      const s = blank(newId(), model, agentOf(model), now())
      s.tools = [...tools]
      s.credential = credential
      sessions.set(s.id, s)
      send(s, prompt)
      trim()
      return { id: s.id, snapshot: snapshotOf(s) }
    },
    snapshot: (id) => {
      const s = sessions.get(id)
      return s ? snapshotOf(s) : null
    },
    prompt(id, text) {
      const s = sessions.get(id)
      if (!s) return null
      if (s.phase !== 'working') send(s, text)
      return snapshotOf(s)
    },
    abort(id) {
      const s = sessions.get(id)
      if (!s) return null
      abort(s)
      return snapshotOf(s)
    },
    claim(id, callId, owner) {
      const s = sessions.get(id)
      const call = s?.pending.get(callId)
      if (!s || !call) return null
      if (call.owner !== null && call.owner !== owner) return 'taken'
      if (call.owner === null) {
        call.owner = owner
        touch(s)
      }
      return 'ok'
    },
    toolResult(id, callId, result, owner) {
      const s = sessions.get(id)
      const call = s?.pending.get(callId)
      if (!s || !call) return null
      if (owner !== undefined && call.owner !== null && call.owner !== owner) return 'taken'
      s.pending.delete(callId)
      s.messages.push({
        role: 'toolResult',
        toolCallId: callId,
        toolName: call.name,
        content: [{ type: 'text', text: result.text }],
        isError: result.isError,
        timestamp: now(),
      })
      touch(s)
      persist(s)
      call.resolve(result.text)
      return snapshotOf(s)
    },
    watch(id, listener, ended) {
      const s = sessions.get(id)
      if (!s) return null
      s.listeners.add(listener)
      if (ended) s.enders.add(ended)
      return () => {
        s.listeners.delete(listener)
        if (ended) s.enders.delete(ended)
      }
    },
    list(query = '') {
      const needle = query.trim().toLowerCase()
      const rows: ChatSessionSummary[] = []
      for (const s of sessions.values()) {
        if (!needle) {
          rows.push(summaryOf(s))
          continue
        }
        if (titleOf(s).toLowerCase().includes(needle)) {
          rows.push(summaryOf(s))
          continue
        }
        for (const message of s.messages) {
          const text = spokenText(message)
          const at = text ? text.toLowerCase().indexOf(needle) : -1
          if (text && at >= 0) {
            rows.push(summaryOf(s, snippetAt(text, at, needle.length)))
            break
          }
        }
      }
      return rows.sort((a, b) => b.updatedAt - a.updatedAt)
    },
    rename(id, title) {
      const s = sessions.get(id)
      if (!s) return null
      const clean = title.replace(/\s+/g, ' ').trim()
      s.title = clean ? clip(clean, MAX_TITLE) : null
      // 改名不算「更新」：列表的顺序按说话，不因改名跳到最前；快照里没有标题，不用发新快照。
      persist(s)
      return summaryOf(s)
    },
    remove(id) {
      const s = sessions.get(id)
      if (!s) return false
      drop(s)
      return true
    },
  }
}
