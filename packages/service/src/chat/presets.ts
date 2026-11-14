// SPDX-License-Identifier: AGPL-3.0-only
// 模型供应商预设（#1915）：每个预设写明它的线协议、官方 / 网关地址和建议的模型（建议，不是锁，用户可以填别的）。
// 移植自 OpenAlice（TraderAlice/OpenAlice，AGPL-3.0）89f6eed 的 src/ai-providers/preset-catalog.ts（2026-11-14 读取）：
// 保留「预设 → 各线协议的地址」的结构与 Anthropic / OpenAI / OpenRouter / Custom 的地址与模型表，
// 去掉它的 Agent CLI 运行时（agent-sdk / codex / 订阅登录）与别的供应商，加上 Ollama（本机、不要 key）。模型表照它当天的内容，会过期，用户可改。
// 预设里没有界面文字：说明、提示在页面按预设 id 翻译（服务不写界面文字）。

/** 线协议：同一把 key 在不同供应商那里可能说几种互不兼容的协议，各有各的地址。ollama 是 Ollama 自己的接口。 */
export type WireShape = 'anthropic' | 'openai-chat' | 'openai-responses' | 'ollama'

export type PresetId = 'anthropic' | 'openai' | 'openrouter' | 'ollama' | 'custom'

export type ModelOption = { id: string; label: string }

export type PresetDef = {
  id: PresetId
  label: string
  /** 能选的线协议，每个带它的默认地址（'' = 该协议的官方地址）；custom 哪个都能选，地址自己填。 */
  wires: Partial<Record<WireShape, string>>
  /** key 要不要：Ollama 不要；custom 可以不填（本机的 LM Studio 之类不验）。 */
  key: 'required' | 'optional' | 'none'
  models: readonly ModelOption[]
}

export const DEFAULT_OLLAMA_HOST = 'http://127.0.0.1:11434'

export const PRESETS: readonly PresetDef[] = [
  {
    id: 'anthropic',
    label: 'Anthropic',
    wires: { anthropic: '' },
    key: 'required',
    models: [
      { id: 'claude-opus-5', label: 'Claude Opus 5' },
      { id: 'claude-sonnet-5', label: 'Claude Sonnet 5' },
      { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
      { id: 'claude-opus-4-8', label: 'Claude Opus 4.8' },
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    // Responses 是 OpenAI 现在的接口，Chat Completions 是旧的；同一把 key、同一个地址。
    wires: { 'openai-responses': '', 'openai-chat': '' },
    key: 'required',
    models: [
      { id: 'gpt-6-astra', label: 'GPT 6 Astra' },
      { id: 'gpt-5.6-sol', label: 'GPT 5.6 Sol' },
      { id: 'gpt-5.6-terra', label: 'GPT 5.6 Terra' },
      { id: 'gpt-5.6-luna', label: 'GPT 5.6 Luna' },
      { id: 'gpt-5.5', label: 'GPT 5.5' },
    ],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    // OpenAI 的 SDK 自己接 /chat/completions 与 /responses；Anthropic 的 SDK 接 /v1/messages，所以它的 Anthropic 皮是 /api，不带 /v1（OpenAlice 的注释）。
    wires: {
      'openai-chat': 'https://openrouter.ai/api/v1',
      'openai-responses': 'https://openrouter.ai/api/v1',
      anthropic: 'https://openrouter.ai/api',
    },
    key: 'required',
    models: [
      { id: 'openai/gpt-5.6-luna', label: 'GPT 5.6 Luna' },
      { id: 'anthropic/claude-sonnet-5', label: 'Claude Sonnet 5' },
      { id: 'anthropic/claude-opus-5', label: 'Claude Opus 5' },
      { id: 'google/gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
      { id: 'deepseek/deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
    ],
  },
  { id: 'ollama', label: 'Ollama', wires: { ollama: DEFAULT_OLLAMA_HOST }, key: 'none', models: [] },
  {
    id: 'custom',
    label: 'Custom',
    wires: { 'openai-chat': '', 'openai-responses': '', anthropic: '' },
    key: 'optional',
    models: [],
  },
]

export const presetOf = (id: unknown): PresetDef | undefined => PRESETS.find((preset) => preset.id === id)
