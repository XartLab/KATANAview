// SPDX-License-Identifier: AGPL-3.0-only
// 给 TanStack AI 的文本适配器包一层计量（#2820，决策记录 0062）：chat() 一轮里会多次调模型（每次工具调用之后再调一次），每一次都经适配器的 chatStream，
// 所以包在这里就是「每一次调模型都过计量」。发请求前 begin（被拒就不调上游）；请求里显式写输出上限（发什么就占什么：占用用的就是这个数）；流结束时按下面的规矩收尾：
//   - 一点内容（文字、思考、工具调用）都没流出就报错，且不是用户停的：上游没做事，release；
//   - RUN_FINISHED，或 code 是 max_tokens / context_overflow 的 RUN_ERROR：它们带的是最终用量，按它 settle；
//   - 其余（已流出内容后出错、用户点停止、流断了、流结束却没有用量、用量认不出）：没有最终用量，当场按占用记成 unknown（abandon），不挂着等对账。
//     出错时 RUN_ERROR 上带的 usage 只是 message_start 那份（输出才 1 个 token），不能当最终用量。
// 输入上界：发出去的系统提示、消息、工具说明序列化成 JSON 的 UTF-8 字节数（一个 token 至少一个字节，字节数不少于 token 数），
// 加上供应商为工具另加的系统提示（TOOL_PROMPT_BOUND）。
// structuredOutput 与 compact 不经计量，现在没人用（自带对话与任务都不带 outputSchema）：调了直接报错，不让它悄悄绕过计量。

import { CONTEXT_OVERFLOW_CODE, type AnyTextAdapter } from '@tanstack/ai'
import type { BillingDenial, Caller, Meter, Receipt } from './meter.ts'

/**
 * 供应商为工具另加的系统提示的 token 数上界：Anthropic 价格页的「Tool use system prompt token counts」表里最大的一格是 804（Claude Opus 4.7，tool_choice any/tool），
 * 我们内置价的几个模型最大是 589（Sonnet 4.6）；取 1024 留余量（platform.claude.com/docs/en/about-claude/pricing，2026-12-11 读）。别家没公布，按同一个数。
 */
export const TOOL_PROMPT_BOUND = 1024

/** 被拒时抛给 chat() 的错（调用方先从 onDenied 拿到原因，这个只让这一轮停下）。 */
export class MeterDenied extends Error {
  readonly denial: BillingDenial
  constructor(denial: BillingDenial) {
    super(`billing denied: ${denial.reason}`)
    this.name = 'MeterDenied'
    this.denial = denial
  }
}

export type MeterHooks = {
  onReceipt?: (receipt: Receipt) => void
  onDenied?: (denial: BillingDenial) => void
}

const encoder = new TextEncoder()

/** 发出去的东西的 UTF-8 字节数（输入 token 的上界）。 */
export function inputBound(options: {
  systemPrompts?: unknown
  messages?: unknown
  tools?: readonly unknown[]
}): number {
  const tools = (options.tools ?? []).map((tool) => {
    const { name, description, inputSchema } = tool as { name?: unknown; description?: unknown; inputSchema?: unknown }
    return { name, description, inputSchema }
  })
  const body = JSON.stringify({ system: options.systemPrompts ?? [], messages: options.messages ?? [], tools })
  return encoder.encode(body).length + (tools.length > 0 ? TOOL_PROMPT_BOUND : 0)
}

/** 线协议：决定输出上限写在请求的哪个字段。fixture 是开发用的假模型，不发请求。 */
export type ChatWire = 'anthropic' | 'openai-chat' | 'openai-responses' | 'ollama' | 'fixture'

/** 把输出上限写进这次请求的 modelOptions（Anthropic max_tokens，OpenAI Chat max_completion_tokens，Responses max_output_tokens，Ollama options.num_predict）。 */
export function withOutputCap(modelOptions: unknown, wire: ChatWire | undefined, cap: number): unknown {
  const base =
    typeof modelOptions === 'object' && modelOptions !== null ? (modelOptions as Record<string, unknown>) : {}
  switch (wire) {
    case 'anthropic':
      return { ...base, max_tokens: cap }
    case 'openai-chat':
      return { ...base, max_completion_tokens: cap }
    case 'openai-responses':
      return { ...base, max_output_tokens: cap }
    case 'ollama':
      return { ...base, options: { ...(base.options as Record<string, unknown> | undefined), num_predict: cap } }
    default:
      return modelOptions
  }
}

/** 这些 RUN_ERROR 的 code 带的是最终用量（流走完了、被截断）。 */
const FINAL_ERRORS: ReadonlySet<string> = new Set(['max_tokens', CONTEXT_OVERFLOW_CODE])
const PRODUCED = /^(TEXT_MESSAGE_CONTENT|REASONING_|THINKING_|TOOL_CALL_)/

const aborted = (request: unknown) => {
  const signal = (request as { signal?: { aborted?: boolean } } | undefined)?.signal
  return signal?.aborted === true
}

export function meteredAdapter(
  adapter: AnyTextAdapter,
  {
    meter,
    caller,
    provider,
    model,
    wire,
    maxOutput,
    hooks = {},
  }: {
    meter: Meter
    caller: Caller
    provider: string
    model: string
    wire?: ChatWire | undefined
    /** 每次调用的输出上限（想要的）；每次发请求时才读，设置里改了下一次就生效。真正发的是被价目表最大输出截过的那个。 */
    maxOutput: () => number
    hooks?: MeterHooks
  },
): AnyTextAdapter {
  async function* chatStream(options: Parameters<AnyTextAdapter['chatStream']>[0]) {
    const admission = meter.begin({
      caller,
      provider,
      model,
      inputBound: inputBound(options),
      maxOutput: maxOutput(),
    })
    if (!admission.ok) {
      hooks.onDenied?.(admission.denial)
      throw new MeterDenied(admission.denial)
    }
    let usage: unknown = undefined
    let final = false
    let failed = false
    let produced = false
    try {
      const sent = { ...options, modelOptions: withOutputCap(options.modelOptions, wire, admission.maxOutput) }
      for await (const chunk of adapter.chatStream(sent as typeof options)) {
        const { type } = chunk as { type?: string }
        if (type !== undefined && PRODUCED.test(type)) produced = true
        if (type === 'RUN_FINISHED') {
          final = true
          usage = (chunk as { usage?: unknown }).usage
        } else if (type === 'RUN_ERROR') {
          failed = true
          if (FINAL_ERRORS.has((chunk as { code?: string }).code ?? '')) {
            final = true
            usage = (chunk as { usage?: unknown }).usage
          }
        }
        yield chunk
      }
    } catch (error) {
      failed = true
      throw error
    } finally {
      if (final && usage !== undefined) {
        const receipt = meter.settle(admission.key, usage)
        if (receipt) hooks.onReceipt?.(receipt)
        else meter.abandon(admission.key)
      } else if (failed && !produced && !aborted(options.request)) meter.release(admission.key)
      else meter.abandon(admission.key)
    }
  }
  const refuse = () => {
    throw new Error('this call is not metered: only chatStream goes through billing')
  }
  return new Proxy(adapter, {
    get(target, property) {
      if (property === 'chatStream') return chatStream
      if (property === 'structuredOutput' || property === 'structuredOutputStream' || property === 'compact')
        return property in target ? refuse : undefined
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
}
