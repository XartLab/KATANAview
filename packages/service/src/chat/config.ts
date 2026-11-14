// SPDX-License-Identifier: AGPL-3.0-only
// 自带对话用哪个模型（#1915 第二刀）：只看服务进程的环境变量，API key 不进页面、不进偏好、不进日志，也没有读回它的接口。
//   KATANA_CHAT_PROVIDER   anthropic | ollama；不给：有 ANTHROPIC_API_KEY 用 anthropic，否则给了 KATANA_CHAT_MODEL 用 ollama
//   ANTHROPIC_API_KEY      Anthropic 的 key
//   OLLAMA_HOST            Ollama 的地址，默认 http://127.0.0.1:11434（TanStack AI 的适配器自带的默认是 localhost）
//   KATANA_CHAT_MODEL      模型名；anthropic 不给用 DEFAULT_ANTHROPIC_MODEL，ollama 必须给（本地装了哪个模型服务不知道）
// 没配好就回 unavailable 和原因（界面上照原因说），不回假答复。

import type { Message } from '@katanaview/market/wire'
import { createAnthropicChat } from '@tanstack/ai-anthropic'
import { createOllamaChat } from '@tanstack/ai-ollama'
import type { ChatModel } from './engine.ts'

/** Anthropic 没指定模型时用的：TanStack AI 的 anthropic 适配器 1.0.0 模型表里的 claude-sonnet-5-5（2026-11-14 读 model-meta）。 */
export const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5'
export const DEFAULT_OLLAMA_HOST = 'http://127.0.0.1:11434'

export type ChatModelChoice = { ok: true; model: ChatModel } | { ok: false; reason: Message }

type Env = Readonly<Record<string, string | undefined>>

const nonEmpty = (value: string | undefined): string | undefined => (value?.trim() ? value.trim() : undefined)

export function chatModelFromEnv(env: Env): ChatModelChoice {
  const key = nonEmpty(env.ANTHROPIC_API_KEY)
  const model = nonEmpty(env.KATANA_CHAT_MODEL)
  const provider = nonEmpty(env.KATANA_CHAT_PROVIDER) ?? (key ? 'anthropic' : model ? 'ollama' : undefined)
  if (provider === 'anthropic') {
    if (!key)
      return {
        ok: false,
        reason: /*i18n*/ {
          id: 'service.chat.noAnthropicKey',
          message: '选了 Anthropic 但服务的环境里没有 ANTHROPIC_API_KEY',
        },
      }
    const name = model ?? DEFAULT_ANTHROPIC_MODEL
    return {
      ok: true,
      // 模型名来自环境变量，适配器的类型只认它模型表里的字面量；不认的名字由 Anthropic 回错，界面照实显示。
      model: {
        provider,
        model: name,
        adapter: createAnthropicChat(name as typeof DEFAULT_ANTHROPIC_MODEL, key),
        secrets: [key],
      },
    }
  }
  if (provider === 'ollama') {
    if (!model)
      return {
        ok: false,
        reason: /*i18n*/ {
          id: 'service.chat.noOllamaModel',
          message: '选了 Ollama 但服务的环境里没有 KATANA_CHAT_MODEL（要用本机装的哪个模型）',
        },
      }
    return {
      ok: true,
      model: { provider, model, adapter: createOllamaChat(model, nonEmpty(env.OLLAMA_HOST) ?? DEFAULT_OLLAMA_HOST) },
    }
  }
  if (provider !== undefined)
    return {
      ok: false,
      reason: /*i18n*/ { id: 'service.chat.badProvider', message: 'KATANA_CHAT_PROVIDER 只认 anthropic 或 ollama' },
    }
  return {
    ok: false,
    reason: /*i18n*/ {
      id: 'service.chat.notConfigured',
      message: '服务的环境里没有配模型：设 ANTHROPIC_API_KEY，或 KATANA_CHAT_MODEL（用本机的 Ollama）后重启服务',
    },
  }
}
