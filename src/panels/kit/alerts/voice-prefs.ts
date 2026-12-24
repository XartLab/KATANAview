// SPDX-License-Identifier: AGPL-3.0-only

// 语音播报的设置（#3048，「设置 › 声音 › 语音播报」）：开关、语音、语速、音量、念哪几档。跟账户走，所有工作区和标签页共用，
// 存法同提示音（个人偏好 katana.console.prefs.v1 的一个字段）。参考 TSP（MIT，e86be45）frontend/src/lib/voiceBroadcast.ts 的
// voice_broadcast_enabled / voice / rate 三项：它们各占一个 localStorage 键、只有开关、语音包、语速；我们多了音量与按档过滤（读的是同一份个人偏好）。

/** 事件的三档，同本机服务的 Tier（packages/service/src/monitor/events.ts）：要处理、请知悉、记录。 */
export const VOICE_TIERS = ['action', 'notice', 'record'] as const
export type VoiceTier = (typeof VOICE_TIERS)[number]

/** 语速范围：浏览器 SpeechSynthesisUtterance.rate 允许 0.1–10，太快太慢都听不清；照 TSP 的滑块取 0.5–2，步长 0.1。 */
export const VOICE_RATE = { min: 0.5, max: 2, step: 0.1 } as const

export type VoicePrefs = {
  /** 总开关，默认关（照 TSP：语音是额外的打扰，要用户自己开）。 */
  on: boolean
  /** 选定的语音（SpeechSynthesisVoice.voiceURI）；空串是自动：有中文语音就用中文的。 */
  voice: string
  /** 语速 0.5–2。 */
  rate: number
  /** 音量 0–100（念的时候换成 0–1）。 */
  volume: number
  /** 念哪几档；默认要处理与请知悉，记录不念（记录档本来就只进收件箱，不该出声）。 */
  tiers: readonly VoiceTier[]
}

export const DEFAULT_VOICE_PREFS: VoicePrefs = {
  on: false,
  voice: '',
  rate: 1,
  volume: 100,
  tiers: ['action', 'notice'],
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export function decodeVoicePrefs(value: unknown): VoicePrefs {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof VoicePrefs, unknown>>
  const rate = finite(raw.rate)
    ? Math.round(Math.min(VOICE_RATE.max, Math.max(VOICE_RATE.min, raw.rate)) * 10) / 10
    : DEFAULT_VOICE_PREFS.rate
  const volume = finite(raw.volume) ? Math.round(Math.min(100, Math.max(0, raw.volume))) : DEFAULT_VOICE_PREFS.volume
  // 档按固定次序存，去重；给的不是数组才用默认（空数组是用户全取消了，照存）。
  const tiers = Array.isArray(raw.tiers)
    ? VOICE_TIERS.filter((tier) => (raw.tiers as unknown[]).includes(tier))
    : DEFAULT_VOICE_PREFS.tiers
  return {
    on: raw.on === true,
    voice: typeof raw.voice === 'string' ? raw.voice.slice(0, 200) : '',
    rate,
    volume,
    tiers,
  }
}

export const sameVoicePrefs = (a: VoicePrefs, b: VoicePrefs) =>
  a.on === b.on &&
  a.voice === b.voice &&
  a.rate === b.rate &&
  a.volume === b.volume &&
  a.tiers.length === b.tiers.length &&
  a.tiers.every((tier, index) => b.tiers[index] === tier)
