// SPDX-License-Identifier: AGPL-3.0-only
// KATANA 的提示音（#99，用户 2026-10-08 定）：音色沿用原来的「叮咚」，按告警声的心理学与人机工程学分级，
// 规格与依据见 docs/design/sound.md。四级都接上了：轻提醒（磁带提醒，低 / 中 / 高三个音高）、告警（价格告警）、
// 紧急警告（数据源、本机服务断开，#744）、确认 · 恢复（数据源、本机服务恢复，#744、#1307）。哪个事件响哪个音在 sound-events.ts 里，用户可以改。
// 用 Web Audio 现合成，不带音频文件。浏览器不让出声（页面还没交互过、没有音频设备）时就不响，不报错；
// 声音从来不是唯一的提示，提示框、行高亮照旧。

import { msg } from '@lingui/core/macro'
import type { Text } from '../../../i18n/text'

export type Pitch = 'low' | 'mid' | 'high'
/** 轻提醒的三个音高：A 大三和弦的三个音（A5、C♯6、E6），几条提醒叠在一起是和声，不是一团噪声。名字用 textOf 翻。 */
export const PITCHES: readonly (readonly [Pitch, Text])[] = [
  ['low', msg`低音`],
  ['mid', msg`中音`],
  ['high', msg`高音`],
]
export type Sound = 'alert' | 'urgent' | 'confirm' | `tick-${Pitch}`

/** 基音加两层很弱的泛音：在风扇、键盘声里更容易听清，音色仍是叮咚。 */
const PARTIALS = [
  [1, 1],
  [2, 0.18],
  [3, 0.06],
] as const

type Voice = {
  /** 几个音符：相对开头的延迟秒、频率 Hz。 */
  notes: readonly (readonly [number, number])[]
  /** 相对告警的振幅。 */
  amp: number
  /** 每个音符多长（秒）。 */
  decay: number
  /** 泛音（倍频、相对基音的振幅）；没写用叮咚的那两层。 */
  partials?: readonly (readonly [number, number])[]
  /** 上滑：多少秒内滑到基音的几倍。 */
  glide?: { ratio: number; seconds: number }
}

/** 每个声音的规格，照 docs/design/sound.md 的四级表。 */
const VOICES: Record<Sound, Voice> = {
  // 轻提醒：一声，最短最轻（比告警低约 9 dB）。最常响，所以不能吵。
  'tick-low': { notes: [[0, 880]], amp: 0.4, decay: 0.16 },
  'tick-mid': { notes: [[0, 1108.73]], amp: 0.4, decay: 0.16 },
  'tick-high': { notes: [[0, 1318.51]], amp: 0.4, decay: 0.16 },
  // 告警：原来的叮咚，两声往上走一个纯五度（A5 → E6），听起来是「来看一下」。
  alert: {
    notes: [
      [0, 880],
      [0.12, 1318.51],
    ],
    amp: 1,
    decay: 0.25,
  },
  // 紧急警告：三声，间隔 100 ms，E6、E6、A♯5，最后落一个三全音，听起来是「出问题了」；泛音重一些，只比告警响一点（约 +2 dB）。
  urgent: {
    notes: [
      [0, 1318.51],
      [0.1, 1318.51],
      [0.2, 932.33],
    ],
    amp: 1.2,
    decay: 0.09,
    partials: [
      [1, 1],
      [2, 0.3],
      [3, 0.15],
    ],
  },
  // 确认 · 恢复：一声 C♯6 在 50 ms 内上滑到 F♯6（纯四度），听起来是「好了」；比告警轻（约 −8 dB）。
  confirm: { notes: [[0, 1108.73]], amp: 0.4, decay: 0.15, glide: { ratio: 1479.98 / 1108.73, seconds: 0.05 } },
}
/** 告警在默认音量下每个音符的峰值，跟原来的叮咚一样响。 */
const LEVEL = 0.12
/** 同一个声音最快多久响一次：一阵密集的提醒别连成一片（不管来自哪个面板）。 */
export const SOUND_GAP_MS = 400

/** 总音量（0–100）与静音，跟账户走（个人偏好）。 */
export type SoundSettings = { muted: boolean; volume: number }
export const DEFAULT_SOUND: SoundSettings = { muted: false, volume: 70 }

/** 从存储读回来的总音量与静音：不合法的项用默认值，音量取整夹在 0–100。 */
export function decodeSoundSettings(value: unknown): SoundSettings {
  const raw = (value ?? {}) as Partial<SoundSettings>
  const volume =
    typeof raw.volume === 'number' && Number.isFinite(raw.volume)
      ? Math.round(Math.min(100, Math.max(0, raw.volume)))
      : DEFAULT_SOUND.volume
  return { muted: raw.muted === true, volume }
}

/** 实际听不到：静音，或者音量拧到 0。 */
export const soundOff = (sound: SoundSettings) => sound.muted || sound.volume === 0

/** 一键开关：听得到就静音；听不到就打开，音量是 0 的回到默认音量。 */
export const toggledSound = (sound: SoundSettings): SoundSettings =>
  soundOff(sound) ? { muted: false, volume: sound.volume || DEFAULT_SOUND.volume } : { ...sound, muted: true }

/** 音量按平方换成增益，听感更均匀；默认音量时增益是 1。 */
export const volumeGain = (volume: number) => (volume / DEFAULT_SOUND.volume) ** 2

/** 挂起的音频要恢复时，多久之内恢复了才补响这一声（点试听按钮那种马上就恢复；页面没交互过时一直等着的不补）。 */
const RESUME_WINDOW_MS = 300

let context: AudioContext | null = null
let output: GainNode | null = null
let settings = DEFAULT_SOUND
const played = new Map<Sound, number>()

/** 换总音量与静音（个人偏好变了时由入口调）；增益平滑过渡，正在响的不会咔一下。 */
export function setSoundSettings(next: SoundSettings): void {
  settings = next
  if (context && output) output.gain.setTargetAtTime(volumeGain(next.volume), context.currentTime, 0.02)
}

export function playSound(sound: Sound): void {
  if (soundOff(settings)) return
  if (performance.now() - (played.get(sound) ?? -Infinity) < SOUND_GAP_MS) return
  try {
    context ??= new AudioContext()
    if (context.state === 'running') return schedule(context, sound)
    // 还没被允许出声（页面没交互过）：现在不排（挂起时时钟不走，排进去的会在第一次点击时一齐响出来）。
    // 要求恢复；是点按钮触发的（试听）会马上恢复，那就补上这一声。
    const asked = performance.now()
    const waiting = context
    void waiting
      .resume()
      .then(() => {
        if (performance.now() - asked < RESUME_WINDOW_MS && !soundOff(settings)) schedule(waiting, sound)
      })
      .catch(() => {})
  } catch {
    // 浏览器不让出声就算了：画面上的提示照样有。
  }
}

function schedule(audio: AudioContext, sound: Sound) {
  if (performance.now() - (played.get(sound) ?? -Infinity) < SOUND_GAP_MS) return
  played.set(sound, performance.now())
  if (!output) {
    output = audio.createGain()
    output.gain.value = volumeGain(settings.volume)
    output.connect(audio.destination)
  }
  const { notes, amp, decay, partials = PARTIALS, glide } = VOICES[sound]
  for (const [delay, frequency] of notes) {
    const start = audio.currentTime + delay
    for (const [ratio, level] of partials) {
      const oscillator = audio.createOscillator()
      const gain = audio.createGain()
      oscillator.frequency.value = frequency * ratio
      if (glide) {
        oscillator.frequency.setValueAtTime(frequency * ratio, start)
        oscillator.frequency.exponentialRampToValueAtTime(frequency * ratio * glide.ratio, start + glide.seconds)
      }
      // 起音 10 ms 指数升（不是瞬间炸开，不吓人），再指数落。
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(LEVEL * amp * level, start + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + decay)
      oscillator.connect(gain).connect(output)
      oscillator.start(start)
      oscillator.stop(start + decay + 0.05)
    }
  }
}
