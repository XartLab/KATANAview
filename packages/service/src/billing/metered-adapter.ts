// SPDX-License-Identifier: AGPL-3.0-only
// 给 TanStack AI 的文本适配器包一层计量（#2820，决策记录 0062）：chat() 一轮里会多次调模型（每次工具调用之后再调一次），每一次都经适配器的 chatStream，
// 所以包在这里就是「每一次调模型都过计量」：发请求前 begin（被拒就不调上游），流结束后按拿到的用量 settle，上游明确报错又没有用量就 release，
// 别的情况（被人停下且没拿到用量、流正常结束却没给用量、用量认不出）留在途，每分钟对账，30 分钟后按占用记成已花费。
// 输入上界：发出去的系统提示、消息、工具说明序列化成 JSON 的 UTF-8 字节数（一个 token 至少一个字节，字节数不少于 token 数），
// 加上供应商为工具另加的系统提示（TOOL_PROMPT_BOUND）。输出上界：请求里写了 max_tokens 就用它，没写就交一个极大的数，内核按价目表里这个模型的最大输出截。
// structuredOutput 与 compact 不经计量，现在没人用（自带对话与任务都不带 outputSchema）：调了直接报错，不让它悄悄绕过计量。

import type { AnyTextAdapter } from '@tanstack/ai'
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

/** 请求里写明的输出上限（各家的字段名不同）；没写是 null。 */
function requestedMaxOutput(modelOptions: unknown): number | null {
  if (typeof modelOptions !== 'object' || modelOptions === null) return null
  const record = modelOptions as Record<string, unknown>
  for (const key of ['max_tokens', 'max_output_tokens', 'max_completion_tokens', 'maxTokens'])
    if (typeof record[key] === 'number') return record[key]
  const ollama = record.options as Record<string, unknown> | undefined
  return typeof ollama?.num_predict === 'number' && ollama.num_predict > 0 ? ollama.num_predict : null
}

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
    hooks = {},
  }: {
    meter: Meter
    caller: Caller
    provider: string
    model: string
    hooks?: MeterHooks
  },
): AnyTextAdapter {
  async function* chatStream(options: Parameters<AnyTextAdapter['chatStream']>[0]) {
    const admission = meter.begin({
      caller,
      provider,
      model,
      inputBound: inputBound(options),
      maxOutput: requestedMaxOutput(options.modelOptions) ?? Number.MAX_SAFE_INTEGER,
    })
    if (!admission.ok) {
      hooks.onDenied?.(admission.denial)
      throw new MeterDenied(admission.denial)
    }
    let usage: unknown = undefined
    let failed = false
    try {
      for await (const chunk of adapter.chatStream(options)) {
        const { type } = chunk as { type?: string }
        if (type === 'RUN_FINISHED' || type === 'RUN_ERROR') {
          const seen = (chunk as { usage?: unknown }).usage
          if (seen !== undefined) usage = seen
          if (type === 'RUN_ERROR') failed = true
        }
        yield chunk
      }
    } catch (error) {
      failed = true
      throw error
    } finally {
      if (usage !== undefined) {
        const receipt = meter.settle(admission.key, usage)
        if (receipt) hooks.onReceipt?.(receipt)
      } else if (failed && !aborted(options.request)) meter.release(admission.key)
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
