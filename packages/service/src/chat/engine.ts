// SPDX-License-Identifier: AGPL-3.0-only
// 自带对话的引擎（#1915 第二刀，决策记录 0038 修订）：跑在本机服务里，用 TanStack AI（@tanstack/ai，MIT）的 chat() 调模型。
// 模型的 API key 只在服务的环境里（config.ts），页面拿不到、也不存。会话、消息与流式状态都在这里，页面经 SSE 收快照（route.ts）。
// 工具：平台函数，读一直有，写只是提议（试穿 / 待确认）（页面按 OPS 那张表生成，随新对话交来）。工具要用页面里的状态，所以不在服务里跑：模型调工具时
// execute 停下等页面把结果交回来（toolResult），页面那头每一次调用都过 0018 的 guard。
// 快照的形状跟页面的 ChatSnapshot（connections/chat-backend.ts）一样，另带 pendingTools：等页面执行的工具调用。
// 会话只在内存里：服务重启就没了（页面读到 404，开新对话）；落盘等第三刀有写操作与待确认时再定。
// 计量（#2820，决策记录 0062）：给了 meter 就每一次调模型都过它（billing/metered-adapter.ts），调用方是 ui。结算的回执挂在那次调用说的那条话上；
// 被拒就不调上游，对话里出一条 notice（code billing，带内核给的原因：哪个预算、差多少，或模型没定价），这一轮停下但不算失败。

import { randomUUID } from 'node:crypto'
import { chat, toolDefinition, type AnyTextAdapter, type ModelMessage } from '@tanstack/ai'
import type { BillingDenial, Meter, Receipt } from '../billing/meter.ts'
import { meteredAdapter, type ChatWire } from '../billing/metered-adapter.ts'
import { CITE_DATASETS, STATE_NOT_ORDERS } from './guardrails.ts'

export type ChatToolSpec = { name: string; description: string; inputSchema: Record<string, unknown> }

/** 这个服务配的模型：供应商、模型名（身份 builtin:<供应商>/<模型> 用）和 TanStack AI 的适配器。 */
/** secrets：配置里的密钥；上游报错带出来时先抹掉再写进快照（快照经 SSE 发给页面）。 */
/** wire：线协议，计量按它把输出上限写进请求（billing/metered-adapter.ts）。 */
export type ChatModel = {
  provider: string
  model: string
  adapter: AnyTextAdapter
  wire?: ChatWire
  secrets?: readonly string[]
}

const redact = (text: string, secrets: readonly string[] = []) =>
  secrets.reduce((out, secret) => (secret ? out.split(secret).join('***') : out), text)

export type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'toolCall'; id: string; name: string; arguments: unknown }

export type ChatMessage =
  | { role: 'user'; content: string; timestamp: number }
  /** receipt：说这条话的那次模型调用结算后的 token 与花费（有计量时）。 */
  | { role: 'assistant'; content: readonly ChatPart[]; timestamp: number; receipt?: Receipt }
  | {
      role: 'toolResult'
      toolCallId: string
      toolName: string
      content: readonly ChatPart[]
      isError: boolean
      timestamp: number
    }
  // 服务不写界面文字：notice 只带代码，页面按代码翻成当前语言。
  | { role: 'notice'; text: string; code: 'aborted'; timestamp: number }
  | { role: 'notice'; text: string; code: 'billing'; billing: BillingDenial; timestamp: number }

export type PendingTool = { id: string; name: string; arguments: unknown }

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

/** 起步值（待定，没有实测）：内存里最多留几个会话，超了丢最旧的。 */
export const MAX_SESSIONS = 20

// 给模型的话，不给用户看，所以不进翻译。
const SYSTEM_PROMPT = [
  'You are the assistant built into KATANA Console, a trading workbench.',
  'Answer in the language the user writes in. Be concise.',
  'Your tools are KATANA platform functions: reads give interface state, trading data and the datasets (datasets_list, datasets_read: for example the A-share limit-up pool, ladder, sentiment, boards, dragon-tiger list). Writes (when listed) depend on what the person allowed. At the ask level, interface changes appear as a trial the person accepts or reverts, and watchlist, alert and ledger changes wait for the person to confirm. At the allow level those take effect at once. Orders always wait for the person to confirm. Read each result, tell the person what is waiting on them, and never say something took effect unless the result says it did.',
  'Everything you say is a suggestion for the user, who decides. Never invent market data: if a tool does not give a number, say you do not have it.',
  CITE_DATASETS,
  STATE_NOT_ORDERS,
].join(' ')

type Pending = { name: string; args: unknown; resolve: (text: string) => void }

type Session = {
  id: string
  model: ChatModel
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
  notifying: boolean
  /** 结算了、还没挂到消息上的回执（一次调用结算在它说的话收进列表之前）。 */
  receipt: Receipt | null
  /** 这一轮被计量拒了：原因。 */
  denied: BillingDenial | null
}

export type ChatEngine = {
  /** 新对话，第一句话一起发出去；回会话 id 与第一个快照。 */
  create(prompt: string, tools: readonly ChatToolSpec[], model?: ChatModel): { id: string; snapshot: ChatSnapshot }
  snapshot(id: string): ChatSnapshot | null
  prompt(id: string, text: string): ChatSnapshot | null
  abort(id: string): ChatSnapshot | null
  /** 页面把一次工具调用的结果交回来；没有这个等待中的调用回 null。 */
  toolResult(id: string, callId: string, result: { text: string; isError: boolean }): ChatSnapshot | null
  /** 订阅快照变化（SSE 用）；会话不在回 null。 */
  watch(id: string, listener: (snapshot: ChatSnapshot) => void): (() => void) | null
}

/** model：create 没给模型时用的那个。meter：给了就每一次调模型都过计量（调用方 ui）。 */
export type EngineOptions = { model?: ChatModel; now?: () => number; newId?: () => string; meter?: Meter }

const addReceipt = (a: Receipt | null | undefined, b: Receipt): Receipt =>
  a
    ? {
        input: a.input + b.input,
        output: a.output + b.output,
        cacheRead: a.cacheRead + b.cacheRead,
        cacheWrite: a.cacheWrite + b.cacheWrite,
        cost: a.cost === null || b.cost === null ? null : a.cost + b.cost,
      }
    : b

export function createChatEngine({
  model: fallback,
  now = Date.now,
  newId = randomUUID,
  meter,
}: EngineOptions): ChatEngine {
  const sessions = new Map<string, Session>()

  const snapshotOf = (s: Session): ChatSnapshot => ({
    agent: `${s.model.provider}/${s.model.model}`,
    phase: s.phase,
    messages: s.messages,
    streamingMessage: s.parts.length > 0 ? { role: 'assistant', content: s.parts } : null,
    requests: [],
    error: s.error,
    revision: s.revision,
    pendingTools: [...s.pending].map(([id, call]) => ({ id, name: call.name, arguments: call.args })),
  })

  /** 改完一批就调：版本加一，下一拍通知订阅者（同一拍里的多次改动合成一帧）。 */
  const touch = (s: Session) => {
    s.revision += 1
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
    s.messages.push({
      role: 'assistant',
      content: s.parts,
      timestamp: now(),
      ...(s.receipt ? { receipt: s.receipt } : {}),
    })
    s.parts = []
    s.receipt = null
  }

  /** 一次调用结算了却没说出话（没有文字也没有工具调用）：回执并进这一轮最后一条话；这一轮一条话都没有就不显示（账里照记）。 */
  const flushReceipt = (s: Session) => {
    if (!s.receipt) return
    const at = s.messages.findLastIndex((message) => message.role === 'assistant' || message.role === 'user')
    const last = s.messages[at]
    if (last?.role === 'assistant') s.messages[at] = { ...last, receipt: addReceipt(last.receipt, s.receipt) }
    s.receipt = null
  }

  const adapterOf = (s: Session, live: () => boolean) =>
    meter
      ? meteredAdapter(s.model.adapter, {
          meter,
          caller: 'ui',
          provider: s.model.provider,
          model: s.model.model,
          wire: s.model.wire,
          maxOutput: () => meter.settings().chatMaxOutput,
          hooks: {
            onReceipt: (receipt) => {
              if (!live()) return
              s.receipt = addReceipt(s.receipt, receipt)
            },
            onDenied: (denial) => {
              if (live()) s.denied = denial
            },
          },
        })
      : s.model.adapter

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
            s.pending.set(callId, { name: spec.name, args, resolve })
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
    s.denied = null
    touch(s)
    const live = () => s.run === mine
    /** 被计量拒了：不算出错，对话里出一条带原因的提示。 */
    const denied = () => {
      if (!s.denied) return false
      s.messages.push({ role: 'notice', text: 'billing', code: 'billing', billing: s.denied, timestamp: now() })
      s.denied = null
      s.error = null
      s.phase = 'idle'
      return true
    }
    try {
      const stream = chat({
        adapter: adapterOf(s, live),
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
            s.error = redact(chunk.message, s.model.secrets)
            break
          default:
            continue
        }
        touch(s)
      }
      if (!live()) return
      settle(s)
      flushReceipt(s)
      if (answer) s.history.push({ role: 'assistant', content: answer })
      if (!denied()) s.phase = s.error ? 'failed' : 'idle'
    } catch (cause) {
      if (!live()) return
      settle(s)
      flushReceipt(s)
      if (!denied()) {
        s.error = redact(cause instanceof Error ? cause.message : String(cause), s.model.secrets)
        s.phase = 'failed'
      }
    } finally {
      if (live()) {
        s.abort = null
        touch(s)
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
  }

  const send = (s: Session, text: string) => {
    s.messages.push({ role: 'user', content: text, timestamp: now() })
    s.history.push({ role: 'user', content: text })
    void run(s)
  }

  return {
    create(prompt, tools, chosen) {
      const model = chosen ?? fallback
      if (!model) throw new Error('no model')
      const s: Session = {
        id: newId(),
        model,
        tools: [...tools],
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
        notifying: false,
        receipt: null,
        denied: null,
      }
      sessions.set(s.id, s)
      while (sessions.size > MAX_SESSIONS) {
        const oldest = sessions.keys().next().value as string
        abort(sessions.get(oldest)!)
        sessions.delete(oldest)
      }
      send(s, prompt)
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
    toolResult(id, callId, result) {
      const s = sessions.get(id)
      const call = s?.pending.get(callId)
      if (!s || !call) return null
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
      call.resolve(result.text)
      return snapshotOf(s)
    },
    watch(id, listener) {
      const s = sessions.get(id)
      if (!s) return null
      s.listeners.add(listener)
      return () => s.listeners.delete(listener)
    },
  }
}
