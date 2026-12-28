// SPDX-License-Identifier: AGPL-3.0-only
import type { ChatContentPart, ChatMessage } from '../../../../connections/agent/chat-backend'

// 运行时间线的数据（#1068，规格 #1067 一）：TraceSpan 是组件的输入，spansFromMessages 把一轮对话的消息序列推成 span。纯函数。
//
// 时间戳的语义（2026-10-26 读自 OpenAlice 的 src/workspaces/web-session/transcript-builder.ts 与 pi-rpc-transport.ts，只照接口）：
// - toolCall 自己不带时间戳。流式传输（ACP、Claude stream-json、Codex）每次改正在写的 assistant 消息都重打 Date.now()，
//   所以 assistant 的 timestamp 约等于这条消息最后一次更新，通常就是它发出最后一个 toolCall 的时刻；toolResult 的 timestamp 是结果到达的时刻。
// - 因此：model span = [上一条事件的时间, assistant 的时间]；tool span = [assistant 的时间, toolResult 的时间]。
//   同一条 assistant 消息里的几个 toolCall 共用开始时刻（并行调用各自的开始时间协议给不了），标 startShared，界面不写假精度。
// - Pi（agent === 'pi'）的 timestamp 原样透传 Pi 自己的，语义待核对：它的 AssistantMessage.timestamp 很可能是开始生成的时刻
//   （2026-10-26 想读 pi-mono 的 packages/ai 源码核对，被代理拦了没读到）。读不到就按保守做法：model / tool 的分界不可知，
//   不出 model span，只出 tool span [assistant 的时间, toolResult 的时间]，并标 includesModel（含模型生成时间）。
// - wait / handoff 对话推导不出来（协议没有），这里不产出；组件照规格支持，用夹具覆盖，运行中心以后会用。

export type TraceKind = 'model' | 'tool' | 'wait' | 'handoff'
export type TraceStatus = 'running' | 'done' | 'failed'

export type TraceSpan = {
  id: string
  parentId?: string
  kind: TraceKind
  /** 空串：由组件按 kind 写默认名（模型）。 */
  name: string
  /** 名字旁的灰字：模型名或来源。 */
  source?: string
  /** 毫秒时间戳；null：没有时间，画行不画条。 */
  startedAt: number | null
  /** 没结束（或没有时间）是 undefined；running 的条右端跟 now。 */
  endedAt?: number
  status: TraceStatus
  input?: string
  output?: string
  error?: string
  /** 这一轮结束了它还没回结果（所以标 failed）；说明文字由组件写。 */
  noResult?: true
  /** 开始时间是同一条消息里几个并行调用共用的，相对开始只是近似。 */
  startShared?: boolean
  /** 开始时刻取的是 assistant 消息的时间，含模型生成的时间（Pi 的保守做法）。 */
  includesModel?: boolean
}

export type SpansOptions = {
  /** 这一轮已经结束的时刻；没给就是还在跑。结束后仍没有结果的调用标 failed。 */
  turnEndedAt?: number
  /** 最后一条 assistant 消息还在写（对应快照里的 streamingMessage）。 */
  streaming?: boolean
  /** Pi 会话：时间戳语义待核对，走保守做法。 */
  pi?: boolean
}

const textOf = (content: readonly ChatContentPart[] | string): string =>
  typeof content === 'string'
    ? content
    : content
        .flatMap((part) =>
          part.type === 'text' ? [part.text] : part.type === 'data' ? [JSON.stringify(part.value, null, 2) ?? ''] : [],
        )
        .join('\n')

/** 一轮消息里最晚的时间戳；一个都没有是 null。 */
export function latestStamp(messages: readonly ChatMessage[]): number | null {
  let latest: number | null = null
  for (const message of messages)
    if (message.timestamp !== undefined && (latest === null || message.timestamp > latest)) latest = message.timestamp
  return latest
}

export function spansFromMessages(messages: readonly ChatMessage[], options: SpansOptions = {}): TraceSpan[] {
  const { turnEndedAt, streaming = false, pi = false } = options
  const ended = turnEndedAt !== undefined
  const results = new Map<string, Extract<ChatMessage, { role: 'toolResult' }>>()
  const called = new Set<string>()
  for (const message of messages) {
    if (message.role === 'toolResult') results.set(message.toolCallId, message)
    else if (message.role === 'assistant')
      for (const part of message.content) if (part.type === 'toolCall') called.add(part.id)
  }

  const spans: TraceSpan[] = []
  /** 上一条事件的时间：model span 的开始。几个结果并行回来时取最晚的——模型要等齐了才接着写。 */
  let cursor: number | null = null
  const advance = (stamp: number | undefined) => {
    if (stamp !== undefined && (cursor === null || stamp > cursor)) cursor = stamp
  }

  messages.forEach((message, index) => {
    if (message.role === 'assistant') {
      const stamp = message.timestamp ?? null
      const writing = streaming && index === messages.length - 1
      const calls = message.content.filter(
        (part): part is Extract<ChatContentPart, { type: 'toolCall' }> => part.type === 'toolCall',
      )
      const said = message.content
        .flatMap((part) => (part.type === 'text' ? [part.text] : part.type === 'thinking' ? [part.thinking] : []))
        .join('\n')
      const works = said !== '' || calls.length > 0
      let parentId: string | undefined
      if (!pi && works) {
        parentId = `model-${index}`
        const known = cursor !== null && (writing || stamp !== null)
        spans.push({
          id: parentId,
          kind: 'model',
          name: '',
          startedAt: known ? cursor : null,
          ...(writing || stamp === null || !known ? {} : { endedAt: stamp }),
          status: writing ? 'running' : 'done',
          ...(said === '' ? {} : { output: said }),
        })
      }
      for (const call of calls) {
        const result = results.get(call.id)
        const input = JSON.stringify(call.arguments ?? {}, null, 2)
        const base = {
          id: call.id,
          ...(parentId === undefined ? {} : { parentId }),
          kind: 'tool' as const,
          name: call.name,
          input,
          ...(calls.length > 1 ? { startShared: true } : {}),
          ...(pi ? { includesModel: true } : {}),
        }
        if (result) {
          const finished = result.timestamp
          const closed = stamp !== null && finished !== undefined
          spans.push({
            ...base,
            startedAt: closed ? stamp : null,
            ...(closed ? { endedAt: Math.max(stamp, finished) } : {}),
            status: result.isError ? 'failed' : 'done',
            ...(result.isError ? { error: textOf(result.content) } : { output: textOf(result.content) }),
          })
        } else if (ended) {
          spans.push({
            ...base,
            startedAt: stamp,
            ...(stamp === null ? {} : { endedAt: Math.max(stamp, turnEndedAt) }),
            status: 'failed',
            noResult: true,
          })
        } else spans.push({ ...base, startedAt: stamp, status: 'running' })
      }
      advance(message.timestamp)
    } else if (message.role === 'toolResult') {
      if (!called.has(message.toolCallId))
        spans.push({
          id: message.toolCallId,
          kind: 'tool',
          name: message.toolName,
          startedAt: null,
          status: message.isError ? 'failed' : 'done',
          ...(message.isError ? { error: textOf(message.content) } : { output: textOf(message.content) }),
        })
      advance(message.timestamp)
    } else advance(message.timestamp)
  })
  return spans
}
