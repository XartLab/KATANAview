// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { DEFAULT_SOUND, soundOff, toggledSound, volumeGain } from './alert-sound'

// 换掉 AudioContext：记下建了哪些节点、怎么连的、起音的峰值、音什么时候开始。
type FakeNode = {
  kind: 'destination' | 'oscillator' | 'gain'
  to: FakeNode[]
  connect: (next: FakeNode) => FakeNode
  frequency?: { value: number; glideTo?: number; glideAt?: number }
  startedAt?: number
  gain?: { value: number; target?: number; ramps: number[] }
}

function fakeAudio({
  state = 'running',
  resume = () => Promise.resolve(),
}: { state?: string; resume?: () => Promise<void> } = {}) {
  const nodes: FakeNode[] = []
  const log = { resumed: 0 }
  const make = (kind: FakeNode['kind'], extra: Partial<FakeNode> = {}): FakeNode => {
    const node: FakeNode = {
      kind,
      to: [],
      connect: (next) => {
        node.to.push(next)
        return next
      },
      ...extra,
    }
    nodes.push(node)
    return node
  }
  class FakeContext {
    state = state
    currentTime = 0
    destination = make('destination')
    resume() {
      log.resumed += 1
      return resume().then(() => {
        this.state = 'running'
      })
    }
    createOscillator() {
      const frequency: NonNullable<FakeNode['frequency']> & Record<string, unknown> = { value: 0 }
      Object.assign(frequency, {
        setValueAtTime(value: number) {
          frequency.value = value
        },
        exponentialRampToValueAtTime(value: number, at: number) {
          frequency.glideTo = value
          frequency.glideAt = at
        },
      })
      const node = make('oscillator', { frequency })
      return Object.assign(node, {
        start: (at: number) => {
          node.startedAt = at
        },
        stop() {},
      })
    }
    createGain() {
      const gain = { value: 1, target: undefined as number | undefined, ramps: [] as number[] }
      const node = make('gain', { gain })
      Object.assign(gain, {
        setValueAtTime(value: number) {
          gain.value = value
        },
        setTargetAtTime(value: number) {
          gain.target = value
        },
        exponentialRampToValueAtTime(value: number) {
          gain.ramps.push(value)
        },
      })
      return node
    }
  }
  vi.stubGlobal('AudioContext', FakeContext)
  /** 起了的音：频率、开始时刻、起音峰值，以及它最后连到了哪里。 */
  const tones = () =>
    nodes
      .filter((node) => node.kind === 'oscillator' && node.startedAt !== undefined)
      .map((node) => {
        const envelope = node.to[0]
        const output = envelope.to[0]
        return {
          frequency: Math.round(node.frequency!.value),
          start: node.startedAt!,
          peak: envelope.gain!.ramps[0],
          output,
          end: output.to[0]?.kind,
        }
      })
  return { tones, log, nodes }
}

const flush = async () => {
  for (let i = 0; i < 3; i++) await Promise.resolve()
}

describe('提示音', () => {
  beforeEach(() => {
    // 这组单测与别的文件共用模块缓存：别的文件留下的冷却记录和音频上下文不能带进来。
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('提醒是两声往上走一个纯五度，每个音符带两层泛音；都经同一个总音量节点出声', async () => {
    const audio = fakeAudio()
    const { playSound } = await import('./alert-sound')
    playSound('alert')
    const tones = audio.tones()
    expect(tones.map((tone) => [tone.frequency, tone.start])).toEqual([
      [880, 0],
      [1760, 0],
      [2640, 0],
      [1319, 0.12],
      [2637, 0.12],
      [3956, 0.12],
    ])
    expect(tones.map((tone) => tone.peak)).toEqual([0.12, 0.12 * 0.18, 0.12 * 0.06, 0.12, 0.12 * 0.18, 0.12 * 0.06])
    expect(new Set(tones.map((tone) => tone.output)).size).toBe(1)
    expect(tones[0].end).toBe('destination')
  })

  it('轻提醒是一声，三个音高是 A 大三和弦；比提醒轻（振幅 0.4）', async () => {
    const audio = fakeAudio()
    const { playSound } = await import('./alert-sound')
    playSound('tick-low')
    playSound('tick-mid')
    playSound('tick-high')
    const fundamentals = audio.tones().filter((_, index) => index % 3 === 0)
    expect(fundamentals.map((tone) => [tone.frequency, tone.start])).toEqual([
      [880, 0],
      [1109, 0],
      [1319, 0],
    ])
    expect(fundamentals[0].peak).toBeCloseTo(0.12 * 0.4)
  })

  it('紧急警告是三声 E6、E6、A♯5（间隔 100 ms），泛音重一些、比提醒响一点；确认是一声 C♯6 在 50 ms 内上滑到 F♯6（#744）', async () => {
    const audio = fakeAudio()
    const { playSound } = await import('./alert-sound')
    playSound('urgent')
    const urgent = audio.tones()
    expect(urgent.filter((_, index) => index % 3 === 0).map((tone) => [tone.frequency, tone.start])).toEqual([
      [1319, 0],
      [1319, 0.1],
      [932, 0.2],
    ])
    expect(urgent.slice(0, 3).map((tone) => tone.peak)).toEqual([0.12 * 1.2, 0.12 * 1.2 * 0.3, 0.12 * 1.2 * 0.15])
    playSound('confirm')
    const confirm = audio.nodes.filter((node) => node.kind === 'oscillator').slice(9)
    expect(confirm.map((node) => Math.round(node.frequency!.value))).toEqual([1109, 2217, 3326])
    expect([Math.round(confirm[0].frequency!.glideTo!), confirm[0].frequency!.glideAt]).toEqual([1480, 0.05])
    expect(audio.tones()[9].peak).toBeCloseTo(0.12 * 0.4)
  })

  it('同一个声音 0.4 秒内只响一次，不同的声音不互相挡', async () => {
    const audio = fakeAudio()
    const { playSound } = await import('./alert-sound')
    playSound('tick-mid')
    vi.advanceTimersByTime(399)
    playSound('tick-mid')
    playSound('tick-high')
    expect(audio.tones().length).toBe(6)
    vi.advanceTimersByTime(1)
    playSound('tick-mid')
    expect(audio.tones().length).toBe(9)
  })

  it('静音或音量为 0 时不响；改音量时总音量节点平滑过渡到新的增益', async () => {
    const audio = fakeAudio()
    const { playSound, setSoundSettings } = await import('./alert-sound')
    setSoundSettings({ ...DEFAULT_SOUND, muted: true })
    playSound('alert')
    setSoundSettings({ ...DEFAULT_SOUND, volume: 0 })
    playSound('alert')
    expect(audio.tones().length).toBe(0)
    setSoundSettings({ ...DEFAULT_SOUND, volume: 35 })
    playSound('alert')
    const output = audio.tones()[0].output
    expect(output.gain!.value).toBe(0.25)
    setSoundSettings({ ...DEFAULT_SOUND, volume: 100 })
    expect(output.gain!.target).toBeCloseTo(volumeGain(100))
  })

  it('一键开关：听得到就静音，听不到就打开（音量是 0 的回到默认）；音量按平方换成增益', () => {
    expect(toggledSound({ muted: false, volume: 40, set: 'jazz' })).toEqual({ muted: true, volume: 40, set: 'jazz' })
    expect(toggledSound({ muted: true, volume: 40, set: 'jazz' })).toEqual({ muted: false, volume: 40, set: 'jazz' })
    expect(toggledSound({ ...DEFAULT_SOUND, volume: 0 })).toEqual(DEFAULT_SOUND)
    expect([soundOff({ ...DEFAULT_SOUND, volume: 0 }), soundOff({ ...DEFAULT_SOUND, volume: 1 })]).toEqual([
      true,
      false,
    ])
    expect([volumeGain(70), volumeGain(0), volumeGain(35)]).toEqual([1, 0, 0.25])
  })

  it('挂起时：马上恢复的（点试听按钮）补上这一声；等了很久才恢复的（页面没交互过）不补', async () => {
    const quick = fakeAudio({ state: 'suspended' })
    const first = await import('./alert-sound')
    first.playSound('alert')
    expect(quick.tones().length).toBe(0)
    await flush()
    expect([quick.tones().length, quick.log.resumed]).toEqual([6, 1])

    vi.resetModules()
    let allow = () => {}
    const slow = fakeAudio({
      state: 'suspended',
      resume: () =>
        new Promise<void>((resolve) => {
          allow = resolve
        }),
    })
    const second = await import('./alert-sound')
    second.playSound('alert')
    vi.advanceTimersByTime(5_000)
    allow()
    await flush()
    expect(slow.tones().length).toBe(0)
    // 恢复以后再来的照常响。
    second.playSound('alert')
    expect(slow.tones().length).toBe(6)
  })

  it('浏览器不让建音频（没有 AudioContext）时不报错', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new Error('not allowed')
        }
      },
    )
    const { playSound } = await import('./alert-sound')
    expect(() => playSound('alert')).not.toThrow()
  })
})
