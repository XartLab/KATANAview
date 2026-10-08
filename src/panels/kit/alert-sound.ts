// 提醒的提示音（磁带的提醒先用，全局告警 #40 以后也用）：几种内置的短音，用 Web Audio 现合成，不带音频文件。
// ATAS 是从安装目录挑声音文件；浏览器里我们内置几种（#36）。浏览器不让出声（页面还没交互过、没有音频设备）时就不响，不报错。

export type Tone = 'chime' | 'ping' | 'buzz'
export const TONES: readonly (readonly [Tone, string])[] = [['chime', '叮咚'], ['ping', '叮'], ['buzz', '嗡']]

/** 每种音：几个音符（频率 Hz、相对开头的延迟秒）与波形。 */
const NOTES: Record<Tone, { wave: OscillatorType; notes: readonly (readonly [number, number])[] }> = {
  chime: { wave: 'sine', notes: [[880, 0], [1320, 0.12]] },
  ping: { wave: 'sine', notes: [[1046, 0]] },
  buzz: { wave: 'square', notes: [[220, 0]] },
}
/** 音量（0–1）与每个音符多长（秒）：提示音要听得见，不能吓人。 */
const VOLUME = 0.12
const LENGTH = 0.25

let context: AudioContext | null = null

export function playTone(tone: Tone): void {
  try {
    context ??= new AudioContext()
    // 还没被允许出声（页面没交互过）：这一声不排。挂起时时钟不走，排进去的会在第一次点击时一齐响出来。
    if (context.state !== 'running') {
      void context.resume().catch(() => {})
      return
    }
    const { wave, notes } = NOTES[tone]
    for (const [frequency, delay] of notes) {
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.type = wave
      oscillator.frequency.value = frequency
      const start = context.currentTime + delay
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(VOLUME, start + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + LENGTH)
      oscillator.connect(gain).connect(context.destination)
      oscillator.start(start)
      oscillator.stop(start + LENGTH + 0.05)
    }
  } catch {
    // 浏览器不让出声就算了：提醒的底色照样有。
  }
}
