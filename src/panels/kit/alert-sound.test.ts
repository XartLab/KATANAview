import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// 换掉 AudioContext：记下起了哪些音（频率、开始时刻）和总音量。
function fakeAudio(state = 'running') {
  const tones: { frequency: number; start: number }[] = []
  const log = { resumed: 0, outputGain: [] as number[] }
  const node = { connect: (next: unknown) => next }
  class FakeContext {
    state = state
    currentTime = 0
    destination = {}
    resume() { log.resumed += 1; return Promise.resolve() }
    createOscillator() {
      const oscillator = { ...node, frequency: { value: 0 }, start: (at: number) => { tones.push({ frequency: oscillator.frequency.value, start: at }) }, stop() {} }
      return oscillator
    }
    createGain() {
      const gain = { value: 1, setValueAtTime(value: number) { gain.value = value; log.outputGain.push(value) }, exponentialRampToValueAtTime() {} }
      return { ...node, gain }
    }
  }
  let context: FakeContext | null = null
  vi.stubGlobal('AudioContext', class extends FakeContext { constructor() { super(); context = this } })
  return { tones, log, context: () => context! }
}

describe('提示音', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0) })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules() })

  it('告警是两声往上走一个纯五度，轻提醒是一声；每个音符带两层泛音', async () => {
    const { tones } = fakeAudio()
    const { playSound } = await import('./alert-sound')
    playSound('alert')
    expect(tones.map((tone) => [Math.round(tone.frequency), tone.start])).toEqual([[880, 0], [1760, 0], [2640, 0], [1319, 0.12], [2637, 0.12], [3956, 0.12]])
    tones.length = 0
    playSound('tick-low')
    playSound('tick-mid')
    playSound('tick-high')
    expect(tones.filter((_, index) => index % 3 === 0).map((tone) => Math.round(tone.frequency))).toEqual([880, 1109, 1319])
  })

  it('同一个声音 0.4 秒内只响一次，不同的声音不互相挡', async () => {
    const { tones } = fakeAudio()
    const { playSound } = await import('./alert-sound')
    playSound('tick-mid')
    vi.setSystemTime(399)
    playSound('tick-mid')
    playSound('tick-high')
    expect(tones.length).toBe(6)
    vi.setSystemTime(400)
    playSound('tick-mid')
    expect(tones.length).toBe(9)
  })

  it('静音或音量为 0 时不响；音量按平方换成增益，默认 70 时是 1', async () => {
    const { tones, log } = fakeAudio()
    const { playSound, setSoundSettings, volumeGain } = await import('./alert-sound')
    expect([volumeGain(70), volumeGain(0), volumeGain(35)]).toEqual([1, 0, 0.25])
    setSoundSettings({ muted: true, volume: 70 })
    playSound('alert')
    setSoundSettings({ muted: false, volume: 0 })
    playSound('alert')
    expect(tones.length).toBe(0)
    setSoundSettings({ muted: false, volume: 35 })
    playSound('alert')
    expect(tones.length).toBe(6)
    // 已经建好输出以后再改音量，增益跟着变。
    setSoundSettings({ muted: false, volume: 100 })
    expect(log.outputGain.at(-1)).toBeCloseTo(volumeGain(100))
  })

  it('还没被允许出声（挂起）时这一声不排，只请求恢复，也不算进「0.4 秒只响一次」', async () => {
    const audio = fakeAudio('suspended')
    const { playSound } = await import('./alert-sound')
    playSound('alert')
    playSound('tick-mid')
    expect([audio.tones.length, audio.log.resumed]).toEqual([0, 2])
    audio.context().state = 'running'
    playSound('alert')
    expect(audio.tones.length).toBe(6)
  })

  it('浏览器不让建音频（没有 AudioContext）时不报错', async () => {
    vi.stubGlobal('AudioContext', class { constructor() { throw new Error('not allowed') } })
    const { playSound } = await import('./alert-sound')
    expect(() => playSound('alert')).not.toThrow()
  })
})
