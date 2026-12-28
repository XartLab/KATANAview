// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { importMySound, MAX_SOUND_BYTES, measureSound, type MySound, type MySoundStore } from './my-sounds'

// 录音怎么响、读不到时怎么办、试听怎么停，和导入自己的音频。录音的长度与内容不写死：文件以后会按原名重新导出。

/** 记下起了哪些录音、哪些经典音（振荡器）、停了哪些。 */
function fakeAudio() {
  const log = {
    samples: [] as { rate: number; stopped: boolean; length?: number }[],
    oscillators: [] as { stopped: number }[],
    /** 线性淡出：落到多少、在什么时刻。 */
    fades: [] as number[][],
  }
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    setTargetAtTime() {},
    exponentialRampToValueAtTime() {},
    linearRampToValueAtTime: (value: number, at: number) => log.fades.push([value, at]),
  })
  const node = () => ({ connect: <T>(next: T) => next })
  class FakeContext {
    state = 'running'
    currentTime = 0
    destination = node()
    resume = () => Promise.resolve()
    createGain = () => ({ ...node(), gain: param() })
    createOscillator = () => {
      const entry = { stopped: 0 }
      return {
        ...node(),
        frequency: param(),
        start: () => log.oscillators.push(entry),
        stop: () => (entry.stopped += 1),
      }
    }
    createBufferSource = () => {
      const entry: (typeof log.samples)[number] = { rate: 1, stopped: false }
      const playbackRate = param()
      playbackRate.value = 1
      return {
        ...node(),
        buffer: null,
        playbackRate,
        start: (_at: number, _offset: number, length?: number) => {
          entry.length = length
          entry.rate = playbackRate.value
          log.samples.push(entry)
        },
        stop: () => {
          entry.stopped = true
        },
      }
    }
  }
  vi.stubGlobal('AudioContext', FakeContext)
  return log
}

/** 能读到文件、解得开（解出来 0.3 秒的一段）。 */
function readableFiles() {
  const fetch = vi.fn(async (_url: string) => new Response(new Uint8Array(8)))
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = async () => ({ duration: 0.3 })
    },
  )
  return fetch
}

const load = async () => ({
  ...(await import('./alert-sound')),
  ...(await import('./sound-events')),
  ...(await import('./sound-clips')),
})

describe('录音提示音', () => {
  beforeEach(() => {
    // 这组单测与别的文件共用模块缓存：别的文件留下的冷却记录和音频上下文不能带进来。
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['performance'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('读好了就放录音；同一件事 0.4 秒内只响一次，两个断开事件算同一件', async () => {
    const audio = fakeAudio()
    const fetch = readableFiles()
    const { playEvent, preloadEventSounds, loadClip } = await load()
    preloadEventSounds()
    await Promise.all(['wood-sourceDown', 'wood-serviceDown', 'wood-tape'].map(loadClip))
    expect(fetch).toHaveBeenCalledTimes(14)
    playEvent('sourceDown')
    playEvent('serviceDown')
    expect([audio.samples.length, audio.oscillators.length]).toEqual([1, 0])
    vi.advanceTimersByTime(400)
    playEvent('serviceDown')
    expect(audio.samples.length).toBe(2)
    // 磁带提醒的高低音是变速，三个音高不互相挡。
    playEvent('tape', 'tick-low')
    playEvent('tape', 'tick-high')
    playEvent('tape', 'tick-high')
    expect(audio.samples.slice(2).map((sample) => Number(sample.rate.toFixed(3)))).toEqual([0.794, 1.189])
  })

  it('文件读不到：断开提醒照样响（经典音），下次再读', async () => {
    const audio = fakeAudio()
    const fetch = vi.fn(async () => {
      throw new TypeError('offline')
    })
    vi.stubGlobal('fetch', fetch)
    const { playEvent, loadClip, readyClip } = await load()
    playEvent('sourceDown')
    // 紧急警告：三声，每声三个振荡器。
    expect([audio.samples.length, audio.oscillators.length]).toEqual([0, 9])
    await loadClip('wood-sourceDown')
    expect(readyClip('wood-sourceDown')).toBeUndefined()
    const tried = fetch.mock.calls.length
    await loadClip('wood-sourceDown')
    expect(fetch.mock.calls.length).toBe(tried + 1)
  })

  it('两个断开、两个恢复不管各选的是哪种声音，0.4 秒内只响一声', async () => {
    const audio = fakeAudio()
    readableFiles()
    const { playEvent, setSoundEvents, decodeSoundEvents, loadClip } = await load()
    await Promise.all(['wood-serviceDown', 'wood-serviceUp', 'wood-sourceDown'].map(loadClip))
    // 数据源断开是以前选过的经典音，连上换成经典套。
    setSoundEvents(decodeSoundEvents({ sourceDown: { sound: 'alert' }, sourceUp: { sound: 'classic' } }))
    playEvent('serviceDown')
    playEvent('sourceDown')
    expect([audio.samples.length, audio.oscillators.length]).toEqual([1, 0])
    playEvent('serviceUp')
    playEvent('sourceUp')
    expect([audio.samples.length, audio.oscillators.length]).toEqual([2, 0])
  })

  it('选中的自己的音频不在这台电脑上：启动时就把套装那段读好，第一声用套装', async () => {
    const audio = fakeAudio()
    const fetch = readableFiles()
    const { setSoundEvents, decodeSoundEvents, preloadEventSounds, playEvent, readyClip } = await load()
    setSoundEvents(decodeSoundEvents({ priceAlert: { sound: 'mine', file: { name: 'a.wav', rev: 1 } } }))
    vi.spyOn((await import('./my-sounds')).mySounds, 'get').mockResolvedValue(undefined)
    preloadEventSounds()
    await vi.waitFor(() => expect(readyClip('wood-price')).toBeDefined())
    expect(fetch).toHaveBeenCalled()
    playEvent('priceAlert')
    expect([audio.samples.length, audio.oscillators.length]).toEqual([1, 0])
  })

  it('本机存的那份版本对不上（备份换回了旧的选择）：算不在这台电脑上', async () => {
    fakeAudio()
    readableFiles()
    const { loadClip, clipMissing, myClip } = await load()
    const { mySounds } = await import('./my-sounds')
    vi.spyOn(mySounds, 'get').mockResolvedValue({
      event: 'priceAlert',
      rev: 2,
      data: new ArrayBuffer(8),
      gain: 1,
      offset: 0,
    })
    expect(await loadClip(myClip('priceAlert', 1))).toBeUndefined()
    expect(clipMissing(myClip('priceAlert', 1))).toBe(true)
    expect(await loadClip(myClip('priceAlert', 2))).toBeDefined()
  })

  it('盘口大单还是原来那声经典轻提醒，不跟套装和磁带提醒的选择走', async () => {
    const audio = fakeAudio()
    readableFiles()
    const { playBigLot, setSoundEvents, decodeSoundEvents, loadClip } = await load()
    await loadClip('jazz-tape')
    setSoundEvents(decodeSoundEvents({ tape: { sound: 'jazz' } }))
    playBigLot()
    expect([audio.samples.length, audio.oscillators.length]).toEqual([0, 3])
  })

  it('试听：开始新的一段先停掉前一段，也不占掉真提醒的冷却；静音时不放', async () => {
    const audio = fakeAudio()
    readableFiles()
    const { previewSounds, eventSound, playEvent, setSoundSettings, DEFAULT_SOUND, loadClip } = await load()
    const follow = { on: true, sound: 'follow' } as const
    await previewSounds([eventSound('priceAlert', follow, 'wood'), eventSound('sourceDown', follow, 'wood')])
    expect(audio.samples.map((sample) => sample.stopped)).toEqual([false, false])
    await previewSounds([eventSound('priceAlert', follow, 'jazz')])
    expect(audio.samples.map((sample) => sample.stopped)).toEqual([true, true, false])
    await loadClip('wood-price')
    playEvent('priceAlert')
    expect(audio.samples.length).toBe(4)
    setSoundSettings({ ...DEFAULT_SOUND, muted: true })
    await previewSounds([eventSound('priceAlert', follow, 'wood')])
    expect(audio.samples.length).toBe(4)
  })
})

/** 单声道一段：lead 秒静音，然后 amp 幅度的正弦。 */
function tone(seconds: number, amp: number, lead = 0): AudioBuffer {
  const rate = 8000
  const data = new Float32Array(Math.round(seconds * rate))
  for (let i = Math.round(lead * rate); i < data.length; i += 1)
    data[i] = amp * Math.sin((2 * Math.PI * 440 * i) / rate)
  return {
    duration: seconds,
    numberOfChannels: 1,
    sampleRate: rate,
    getChannelData: () => data,
  } as unknown as AudioBuffer
}

function memory(put?: () => Promise<void>): MySoundStore & { saved: Map<string, MySound> } {
  const saved = new Map<string, MySound>()
  return {
    saved,
    get: async (event) => saved.get(event),
    put: put ?? (async (sound) => void saved.set(sound.event, sound)),
    remove: async (event) => void saved.delete(event),
  }
}
const file = (size = 100) => ({ size, arrayBuffer: async () => new ArrayBuffer(8) })
const measure = (buffer: AudioBuffer) => measureSound([buffer.getChannelData(0)], buffer.sampleRate)

describe('导入自己的音频', () => {
  const reference = measure(tone(0.5, 0.2))
  const run = (store: MySoundStore, input: ReturnType<typeof file>, buffer: () => Promise<AudioBuffer>) =>
    importMySound('priceAlert', input, reference, { store, decode: buffer, duration: async () => 1 })

  it('响度压到和内置声音差不多，起头的静音跳过', async () => {
    const store = memory()
    const loud = tone(1.5, 1, 0.5)
    const result = await run(store, file(), async () => loud)
    const saved = store.saved.get('priceAlert')!
    expect(result).toEqual({ ok: true, rev: saved.rev })
    expect(saved.gain * measure(loud).rms).toBeCloseTo(reference.rms, 3)
    expect(saved.offset).toBeGreaterThan(0.49)
    expect(saved.offset).toBeLessThanOrEqual(0.5)
  })

  it('很轻的放大到参照响度，但峰值不超过音量拧满也不削波的上限', async () => {
    const store = memory()
    const spike = tone(1, 0.001)
    spike.getChannelData(0)[10] = 0.5
    await run(store, file(), async () => spike)
    expect(store.saved.get('priceAlert')!.gain * 0.5).toBeLessThanOrEqual(0.49 + 1e-9)
  })

  it.each([
    ['超过 1 MB', file(MAX_SOUND_BYTES + 1), async () => tone(1, 0.5), { reason: 'tooBig' }],
    ['解不开', file(), () => Promise.reject(new Error('EncodingError')), { reason: 'unreadable' }],
    ['超过 5.2 秒', file(), async () => tone(5.5, 0.5), { reason: 'tooLong', seconds: 5.5 }],
    ['整段没声', file(), async () => tone(1, 0), { reason: 'silent' }],
    ['几乎没声（峰值低于 −40 dB）', file(), async () => tone(1, 0.005), { reason: 'silent' }],
  ] as const)('%s：说清原因，原来存着的那份不动', async (_name, input, decode, failure) => {
    const store = memory()
    const before = { event: 'priceAlert', rev: 1, data: new ArrayBuffer(1), gain: 1, offset: 0 }
    store.saved.set('priceAlert', before)
    expect(await run(store, input, decode)).toEqual({ ok: false, ...failure })
    expect(store.saved.get('priceAlert')).toBe(before)
  })

  it('时长先看元数据：超长的文件不整段解码', async () => {
    const decode = vi.fn(async () => tone(1, 0.5))
    const deps = { store: memory(), decode, duration: async () => 600 }
    expect(await importMySound('priceAlert', file(), reference, deps)).toEqual({
      ok: false,
      reason: 'tooLong',
      seconds: 600,
    })
    expect(decode).not.toHaveBeenCalled()
  })

  it('超出 5 秒不到 0.2 秒的收下，放到 5 秒、尾巴淡出', async () => {
    const audio = fakeAudio()
    readableFiles()
    const store = memory()
    expect((await run(store, file(), async () => tone(5.15, 0.5))).ok).toBe(true)
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        decodeAudioData = async () => ({ duration: 5.15 })
      },
    )
    const { previewSounds, myClip } = await load()
    const { mySounds } = await import('./my-sounds')
    const saved = store.saved.get('priceAlert')!
    vi.spyOn(mySounds, 'get').mockResolvedValue(saved)
    await previewSounds([{ clip: myClip('priceAlert', saved.rev), rate: 1, key: 'priceAlert', fallback: 'alert' }])
    expect(audio.samples.map((sample) => sample.length)).toEqual([5 - saved.offset])
    expect(audio.fades).toEqual([[0, 5 - saved.offset]])
    vi.unstubAllGlobals()
  })

  it('本机存不下：说出来', async () => {
    const store = memory(() => Promise.reject(new DOMException('full', 'QuotaExceededError')))
    const result = await run(store, file(), async () => tone(1, 0.5))
    expect(result).toEqual({ ok: false, reason: 'store' })
  })
})
