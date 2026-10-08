// KATANA 的提示音（#99，用户 2026-10-08 定）：音色沿用原来的「叮咚」，按告警声的心理学与人机工程学分级，
// 规格与依据见 docs/design/sound.md。这一轮用到两级：轻提醒（磁带提醒，低 / 中 / 高三个音高）与告警（价格告警）；
// 紧急警告、确认 · 恢复的规格写在文档里，有地方用时再加。
// 用 Web Audio 现合成，不带音频文件。浏览器不让出声（页面还没交互过、没有音频设备）时就不响，不报错；
// 声音从来不是唯一的提示，提示框、行高亮照旧。

export type Pitch = 'low' | 'mid' | 'high'
/** 轻提醒的三个音高：A 大三和弦的三个音（A5、C♯6、E6），几条提醒叠在一起是和声，不是一团噪声。 */
export const PITCHES: readonly (readonly [Pitch, string])[] = [['low', '低音'], ['mid', '中音'], ['high', '高音']]
export type Sound = 'alert' | `tick-${Pitch}`

/** 每个声音：几个音符（相对开头的延迟秒、频率 Hz）、相对告警的振幅、每个音符多长（秒）。 */
const VOICES: Record<Sound, { notes: readonly (readonly [number, number])[]; amp: number; decay: number }> = {
  // 轻提醒：一声，最短最轻（实测比告警低约 9 dB）。最常响，所以不能吵。
  'tick-low': { notes: [[0, 880]], amp: 0.4, decay: 0.16 },
  'tick-mid': { notes: [[0, 1108.73]], amp: 0.4, decay: 0.16 },
  'tick-high': { notes: [[0, 1318.51]], amp: 0.4, decay: 0.16 },
  // 告警：原来的叮咚，两声往上走一个纯五度（A5 → E6），听起来是「来看一下」。
  alert: { notes: [[0, 880], [0.12, 1318.51]], amp: 1, decay: 0.25 },
}
/** 基音加两层很弱的泛音：在风扇、键盘声里更容易听清，音色仍是叮咚。 */
const PARTIALS = [[1, 1], [2, 0.18], [3, 0.06]] as const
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
  const volume = typeof raw.volume === 'number' && Number.isFinite(raw.volume) ? Math.round(Math.min(100, Math.max(0, raw.volume))) : DEFAULT_SOUND.volume
  return { muted: raw.muted === true, volume }
}

/** 音量按平方换成增益，听感更均匀；默认音量时增益是 1。 */
export const volumeGain = (volume: number) => (volume / DEFAULT_SOUND.volume) ** 2

let context: AudioContext | null = null
let output: GainNode | null = null
let settings = DEFAULT_SOUND
const played = new Map<Sound, number>()

/** 换总音量与静音（个人偏好变了时由入口调）。 */
export function setSoundSettings(next: SoundSettings): void {
  settings = next
  if (context && output) output.gain.setValueAtTime(volumeGain(next.volume), context.currentTime)
}

export function playSound(sound: Sound): void {
  if (settings.muted || settings.volume <= 0) return
  const now = Date.now()
  if (now - (played.get(sound) ?? -Infinity) < SOUND_GAP_MS) return
  try {
    context ??= new AudioContext()
    // 还没被允许出声（页面没交互过）：这一声不排。挂起时时钟不走，排进去的会在第一次点击时一齐响出来。
    if (context.state !== 'running') {
      void context.resume().catch(() => {})
      return
    }
    played.set(sound, now)
    if (!output) {
      output = context.createGain()
      output.gain.value = volumeGain(settings.volume)
      output.connect(context.destination)
    }
    const { notes, amp, decay } = VOICES[sound]
    for (const [delay, frequency] of notes) {
      const start = context.currentTime + delay
      for (const [ratio, level] of PARTIALS) {
        const oscillator = context.createOscillator()
        const gain = context.createGain()
        oscillator.frequency.value = frequency * ratio
        // 起音 10 ms 指数升（不是瞬间炸开，不吓人），再指数落。
        gain.gain.setValueAtTime(0.0001, start)
        gain.gain.exponentialRampToValueAtTime(LEVEL * amp * level, start + 0.01)
        gain.gain.exponentialRampToValueAtTime(0.0001, start + decay)
        oscillator.connect(gain).connect(output)
        oscillator.start(start)
        oscillator.stop(start + decay + 0.05)
      }
    }
  } catch {
    // 浏览器不让出声就算了：画面上的提示照样有。
  }
}
