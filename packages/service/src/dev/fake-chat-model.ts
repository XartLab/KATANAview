// SPDX-License-Identifier: AGPL-3.0-only
// 自带对话的夹具模型（#1915）：按脚本出 TanStack AI 的流事件，不连网络、不要 key。只给开发 / 测试入口与单测用（依赖规则 no-sim-in-product：产品入口不引它）。
// 脚本按用户最后一句话：
//   含 "tool:<名字>"  第一轮调这个工具（参数 {}；后面接 "args:<JSON 数组>" 就是 { args: 那个数组 }，写操作的测试用），拿到工具结果后回一句话把结果原样带出来（"tool result: <结果>"）
//   含 "times:<n>"   那个工具连调 n 次（每次拿到结果再调；无人值守任务的步数上限用它）
//   含 "reply:<文字>" 收尾那句话是这段文字（到行尾），不再带结果（无人值守的报告用它写带 [^dataset:…] 脚注的正文）
//   其余              回 "Fixture reply to: <原话>"，分成三段一段段出（流式）；页面附在话后面的说明（<!-- katana:brief --> 起）不回显
// 段与段之间隔 STEP_MS：e2e 要看得到「写到一半」。

import type { AnyTextAdapter, StreamChunk } from '@tanstack/ai'
import type { ChatModel } from '../chat/engine.ts'

/** 页面附在话后面的说明从这个记号起（connections/chat-backend.ts 的 BRIEF_MARKER）；夹具不回显它。 */
const BRIEF_MARKER = '\n\n<!-- katana:brief -->'

export const FIXTURE_STEP_MS = 60
/** 夹具每一轮报的 token 用量（固定值，上限测试按它算）。 */
export const FIXTURE_TURN_TOKENS = 15
const USAGE = { promptTokens: 10, completionTokens: 5, totalTokens: FIXTURE_TURN_TOKENS }

type Message = { role: string; content: unknown; toolCallId?: string }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const stringOf = (content: unknown) => (typeof content === 'string' ? content : JSON.stringify(content))

export function fakeChatAdapter(options: { stepMs?: number } = {}): AnyTextAdapter {
  const step = options.stepMs ?? FIXTURE_STEP_MS
  let runs = 0
  const adapter = {
    kind: 'text' as const,
    name: 'fixture',
    model: 'fixture-1',
    '~types': {},
    async *chatStream(call: { messages: readonly Message[]; threadId?: string }): AsyncGenerator<StreamChunk> {
      runs += 1
      const base = { model: 'fixture-1', timestamp: Date.now() }
      const runId = `run-${runs}`
      const threadId = call.threadId ?? 't'
      yield { type: 'RUN_STARTED', runId, threadId, ...base } as StreamChunk
      const last = call.messages.at(-1)
      const user = [...call.messages].reverse().find((message) => message.role === 'user')
      const said = stringOf(user?.content ?? '').split(BRIEF_MARKER)[0]
      const asked = /tool:([A-Za-z0-9_-]+)/.exec(said)
      const argv = /args:(\[.*\])/s.exec(said)
      const input = argv ? { args: JSON.parse(argv[1]) as unknown } : {}
      const raw = JSON.stringify(input)
      const messageId = `m-${runs}`
      const times = Number(/times:(\d+)/.exec(said)?.[1] ?? 1)
      const lastUser = call.messages.lastIndexOf(user as Message)
      const called = call.messages.slice(lastUser + 1).filter((message) => message.role === 'tool').length
      if (asked && called < times) {
        const toolCallId = `call-${runs}`
        yield {
          type: 'TOOL_CALL_START',
          toolCallId,
          toolCallName: asked[1],
          parentMessageId: messageId,
          ...base,
        } as StreamChunk
        yield { type: 'TOOL_CALL_ARGS', toolCallId, delta: raw, ...base } as StreamChunk
        yield {
          type: 'TOOL_CALL_END',
          toolCallId,
          toolCallName: asked[1],
          args: raw,
          input,
          ...base,
        } as StreamChunk
        yield {
          type: 'RUN_FINISHED',
          runId,
          threadId,
          finishReason: 'tool_calls',
          usage: USAGE,
          ...base,
        } as StreamChunk
        return
      }
      const replied = /reply:(.*)/.exec(said)?.[1]
      const text =
        replied !== undefined
          ? // 提示词是一行：字面的 \n 换成换行，夹具才写得出多行的报告（例：带 katana-brief 代码块的稿）。
            replied.replaceAll('\\n', '\n')
          : last?.role === 'tool'
            ? `tool result: ${stringOf(last.content)}`
            : `Fixture reply to: ${stringOf(last?.content ?? '').split(BRIEF_MARKER)[0]}`
      yield { type: 'TEXT_MESSAGE_START', messageId, role: 'assistant', ...base } as StreamChunk
      const size = Math.ceil(text.length / 3)
      for (let at = 0; at < text.length; at += size) {
        if (at > 0) await sleep(step)
        yield { type: 'TEXT_MESSAGE_CONTENT', messageId, delta: text.slice(at, at + size), ...base } as StreamChunk
      }
      yield { type: 'TEXT_MESSAGE_END', messageId, ...base } as StreamChunk
      yield { type: 'RUN_FINISHED', runId, threadId, finishReason: 'stop', usage: USAGE, ...base } as StreamChunk
    },
    structuredOutput: () => Promise.reject(new Error('fixture: no structured output')),
  }
  return adapter as unknown as AnyTextAdapter
}

/** 夹具模型在计量里的价（#2820）：随便取一个看得出数的价（同 Claude Sonnet 4.6 的 $3 / $15），最大输出 4096，被拒的提示用极小的预算就能看到。 */
export const FIXTURE_PRICE = {
  input: 3_000_000,
  output: 15_000_000,
  cacheRead: 300_000,
  cacheWrite: 3_750_000,
  cacheWrite1h: 6_000_000,
  maxOutput: 4096,
}

export const fakeChatModel = (options: { stepMs?: number } = {}): ChatModel => ({
  provider: 'fixture',
  wire: 'fixture',
  model: 'fixture-1',
  adapter: fakeChatAdapter(options),
})
