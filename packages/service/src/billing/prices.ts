// SPDX-License-Identifier: AGPL-3.0-only
// 内置价目表（#2820，决策记录 0062）：键是 <供应商>/<模型>（供应商 = 环境变量那条的 anthropic / ollama，或凭据的预设 id），值是每百万 token 多少微美元。
// 只放核对过官方价格页的模型；没核对的不放（没定价：有预算管到时被拒、没有预算管到时放行并记「未定价」，设置里标出来、能自己填）。设置里改的价盖在这张表上（settings.json 的 prices）。
// Anthropic：platform.claude.com/docs/en/about-claude/pricing 的 Model pricing 表（Input、Output、5m cache writes、1h cache writes、Cache hits），
// 最大输出取 platform.claude.com/docs/en/about-claude/models/overview 的 Max output；2026-12-11 读。Claude 4.6 以后（不含 Haiku 5.5）整个 1M 上下文同一价，所以一个价就够。
// Haiku 5.5 按提示长短分两档价，内核一个模型只有一套价，没放（要用就在设置里按高的一档填）。
// OpenAI 的预设模型（gpt-6-astra、gpt-5.6-*、gpt-5.5）没放：2026-12-11 读 developers.openai.com/api/docs/pricing，页上已没有 gpt-5.6 与 gpt-5.5，
// gpt-6-astra 的标准档有长短上下文两套价、缓存写有 30 分钟与 12 小时两种，内核放不下也对不上用量里的字段；待核对，先在设置里自己填。
// Ollama 是本机模型，不花钱：ollama/<任何模型> 都记 0（catalogOf 按用到的模型补上）。

/** 一个模型的价：每百万 token 多少微美元；null 是没给（输入、输出缺一个就算没定价；缓存缺了内核按上界补）。 */
export type PriceSetting = {
  input: number | null
  output: number | null
  cacheRead: number | null
  cacheWrite: number | null
  cacheWrite1h: number | null
  /** 一次最多输出多少 token：只当上界，请求发的输出上限（设置里的对话上限、任务的上限）被它截，占用与请求发的是同一个数。 */
  maxOutput: number
}

const usd = (dollars: number) => Math.round(dollars * 1_000_000)

const anthropic = (input: number, output: number, read: number, write5m: number, write1h: number): PriceSetting => ({
  input: usd(input),
  output: usd(output),
  cacheRead: usd(read),
  cacheWrite: usd(write5m),
  cacheWrite1h: usd(write1h),
  maxOutput: 128_000,
})

export const BUILTIN_PRICES: Readonly<Record<string, PriceSetting>> = {
  // config.ts 的 DEFAULT_ANTHROPIC_MODEL
  'anthropic/claude-sonnet-5-5': anthropic(2, 10, 0.1, 2.5, 4),
  'anthropic/claude-opus-5-5': anthropic(4, 20, 0.2, 5, 8),
  // presets.ts 里 Anthropic 预设的模型
  'anthropic/claude-opus-5': anthropic(5, 25, 0.5, 6.25, 10),
  'anthropic/claude-sonnet-5': anthropic(2, 10, 0.2, 2.5, 4),
  'anthropic/claude-haiku-4-5': { ...anthropic(1, 5, 0.1, 1.25, 2), maxOutput: 64_000 },
  'anthropic/claude-opus-4-8': anthropic(5, 25, 0.5, 6.25, 10),
  'anthropic/claude-sonnet-4-6': anthropic(3, 15, 0.3, 3.75, 6),
}

/** 本机模型（不花钱）的供应商。 */
export const LOCAL_PROVIDERS: ReadonlySet<string> = new Set(['ollama'])

/** 本机模型记 0；max_output 随便给个正数（价是 0，占用总是 0）。 */
export const LOCAL_PRICE: PriceSetting = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  cacheWrite1h: 0,
  maxOutput: 1_000_000,
}

export const modelKey = (provider: string, model: string) => `${provider}/${model}`
