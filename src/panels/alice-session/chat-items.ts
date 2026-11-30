// SPDX-License-Identifier: AGPL-3.0-only
import { withoutBrief, type ChatContentPart, type ChatMessage } from '../../connections/chat-backend'
import { spansFromMessages } from '../kit/trace/trace-spans'

// 对话的画法前一步：把 OpenAlice 的中性消息（决策记录 0011、#181）排成要画的条目。纯函数。
// 照 OpenAlice 的做法（2026-10-10 读自其 web-presentation.ts，只照行为）：两句用户的话之间，Agent 的几次发言与工具结果算一轮，
// 合成一条；工具结果按 toolCallId 挂回它的那次调用。正在写的那一条（streamingMessage）接在最后。

export type ChatBlock =
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  | {
      kind: 'tool'
      id: string
      name: string
      summary: string | null
      input: string
      result: string | null
      failed: boolean
      /** 这次调用花了多久（毫秒）：时间戳不够或不准（并行调用共用开始时刻、Pi 含模型时间、还没回结果）时是 null，不写假精度。 */
      durationMs: number | null
      /** 读数据集的结果交回了几行（datasets.read 的 rowCount 与 totalRows）；别的工具、结果读不出来是 null。 */
      rows: { shown: number; total: number } | null
    }
  | { kind: 'data'; json: string }

/** 一轮的运行时间线要用的原料（#1068）：这一轮的消息（前面带上它前一条，model span 从那一条的时间算起）与几个标记。 */
export type ChatTrace = {
  messages: ChatMessage[]
  /** 最后一条 assistant 消息还在写。 */
  streaming: boolean
  /** 这一轮还没结束：Agent 在忙，而且这是最后一轮。 */
  running: boolean
  /** Pi 会话：时间戳语义待核对，推 span 时走保守做法。 */
  pi: boolean
}

export type ChatItem =
  | { kind: 'user'; key: string; text: string }
  | { kind: 'assistant'; key: string; blocks: ChatBlock[]; streaming: boolean; trace: ChatTrace }
  | { kind: 'notice'; key: string; text: string }
  | { kind: 'unknown'; key: string; json: string }

const json = (value: unknown): string => JSON.stringify(value, null, 2) ?? ''

const plain = (content: readonly ChatContentPart[] | string): string =>
  typeof content === 'string'
    ? content
    : content
        .flatMap((part) => (part.type === 'text' ? [part.text] : part.type === 'data' ? [json(part.value)] : []))
        .join('\n')

/** 工具参数的一句话摘要：先找路径、命令、查询、品种这类字段，再退到第一个简单值；太长截断。 */
export function summarizeInput(input: unknown): string | null {
  const cut = (text: string) => (text.length > 60 ? `${text.slice(0, 59)}…` : text)
  if (typeof input === 'string' || typeof input === 'number' || typeof input === 'boolean') return cut(String(input))
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null
  const record = input as Record<string, unknown>
  for (const key of ['path', 'file', 'command', 'query', 'symbol', 'symbols', 'url']) {
    const value = record[key]
    if (typeof value === 'string' && value) return cut(value)
    if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return cut(value.join(', '))
  }
  // 自带助手与 MCP 的工具把位置参数放在 args 里（{ args: ['cn.ladder', {…}] }）：取第一个字符串或数字当摘要，读数据集就是数据集编号。
  if (Array.isArray(record.args)) {
    const lead = record.args.find(
      (item): item is string | number => typeof item === 'string' || typeof item === 'number',
    )
    if (lead !== undefined) return cut(String(lead))
  }
  const first = Object.values(record).find((value): value is string | number | boolean =>
    ['string', 'number', 'boolean'].includes(typeof value),
  )
  return first === undefined ? null : cut(String(first))
}

function blocksOf(content: readonly ChatContentPart[]): ChatBlock[] {
  return content.flatMap((part): ChatBlock[] => {
    if (part.type === 'text') return part.text ? [{ kind: 'text', text: part.text }] : []
    if (part.type === 'thinking') return part.thinking ? [{ kind: 'thinking', text: part.thinking }] : []
    if (part.type === 'toolCall')
      return [
        {
          kind: 'tool',
          id: part.id,
          name: part.name,
          summary: summarizeInput(part.arguments),
          input: json(part.arguments ?? {}),
          result: null,
          failed: false,
          durationMs: null,
          rows: null,
        },
      ]
    return [{ kind: 'data', json: json(part.value) }]
  })
}

/** 结果是不是读数据集的返回（有 rowCount 与 totalRows）：是就取出行数。结果被截断成读不出的 JSON、别的工具都是 null。 */
export function rowsOf(result: string | null): { shown: number; total: number } | null {
  if (result === null || !result.startsWith('{')) return null
  try {
    const value: unknown = JSON.parse(result)
    if (typeof value !== 'object' || value === null) return null
    const { rowCount, totalRows } = value as { rowCount?: unknown; totalRows?: unknown }
    return typeof rowCount === 'number' && typeof totalRows === 'number' ? { shown: rowCount, total: totalRows } : null
  } catch {
    return null
  }
}

/**
 * 每次工具调用的耗时（H03）：用这一轮的时间线（TurnTrace 画的同一份，trace-spans.ts）里那次调用的 span，所以两处的数一致。
 * 开始时刻是几个并行调用共用的（startShared）、含模型生成时间的（Pi，includesModel）、还在跑的、没有时间戳的，都不给数。
 */
function measureTools(turn: Extract<ChatItem, { kind: 'assistant' }>) {
  const spans = new Map(
    spansFromMessages(turn.trace.messages, { streaming: turn.trace.streaming, pi: turn.trace.pi }).map((span) => [
      span.id,
      span,
    ]),
  )
  for (const block of turn.blocks) {
    if (block.kind !== 'tool') continue
    const span = spans.get(block.id)
    if (span && span.status !== 'running' && !span.startShared && !span.includesModel)
      block.durationMs = span.startedAt !== null && span.endedAt !== undefined ? span.endedAt - span.startedAt : null
    block.rows = rowsOf(block.result)
  }
}

export type ChatItemsOptions = {
  /** Agent 在忙（快照的 phase）：最后一轮才算没结束。 */
  busy?: boolean
  /** 快照里的 agent 名；'pi' 走时间戳的保守做法。 */
  agent?: string
}

export function chatItems(
  messages: readonly ChatMessage[],
  streaming: ChatMessage | null,
  { busy = false, agent }: ChatItemsOptions = {},
): ChatItem[] {
  const items: ChatItem[] = []
  let turn: Extract<ChatItem, { kind: 'assistant' }> | null = null
  const all = streaming ? [...messages, streaming] : messages
  all.forEach((message, index) => {
    const key = `m${index}`
    const live = streaming !== null && index === all.length - 1
    if (message.role === 'assistant' || message.role === 'toolResult') {
      if (!turn) {
        const lead = index > 0 ? [all[index - 1]] : []
        turn = {
          kind: 'assistant',
          key,
          blocks: [],
          streaming: false,
          trace: { messages: lead, streaming: false, running: false, pi: agent === 'pi' },
        }
        items.push(turn)
      }
      turn.trace.messages.push(message)
      if (message.role === 'assistant') {
        turn.blocks.push(...blocksOf(message.content))
        if (live) {
          turn.streaming = true
          turn.trace.streaming = true
        }
        return
      }
      const call = turn.blocks.find(
        (block): block is Extract<ChatBlock, { kind: 'tool' }> =>
          block.kind === 'tool' && block.id === message.toolCallId,
      )
      if (call) {
        call.result = plain(message.content)
        call.failed = message.isError
      } else
        turn.blocks.push({
          kind: 'tool',
          id: message.toolCallId,
          name: message.toolName,
          summary: null,
          input: '',
          result: plain(message.content),
          failed: message.isError,
          durationMs: null,
          rows: null,
        })
      return
    }
    turn = null
    if (message.role === 'user') items.push({ kind: 'user', key, text: withoutBrief(plain(message.content)) })
    else if (message.role === 'notice') items.push({ kind: 'notice', key, text: message.text })
    else items.push({ kind: 'unknown', key, json: json(message.value) })
  })
  const last = items.at(-1)
  if (busy && last?.kind === 'assistant') last.trace.running = true
  for (const item of items) if (item.kind === 'assistant') measureTools(item)
  return items
}
