import { afterEach, describe, expect, it, vi } from 'vitest'

describe('提示音', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

  it('还没被允许出声（挂起）时这一声不排，只请求恢复；放开之后才排音符', async () => {
    let started = 0
    let resumed = 0
    const node = { connect: (next: unknown) => next }
    class FakeContext {
      state = 'suspended'
      currentTime = 0
      destination = {}
      resume() { resumed += 1; return Promise.resolve() }
      createOscillator() { return { ...node, type: '', frequency: { value: 0 }, start: () => { started += 1 }, stop() {} } }
      createGain() { return { ...node, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } } }
    }
    let context: FakeContext | null = null
    vi.stubGlobal('AudioContext', class extends FakeContext { constructor() { super(); context = this } })
    const { playTone } = await import('./alert-sound')
    playTone('chime')
    playTone('ping')
    expect([started, resumed]).toEqual([0, 2])
    context!.state = 'running'
    playTone('chime')
    expect(started).toBe(2)
  })

  it('浏览器不让建音频（没有 AudioContext）时不报错', async () => {
    vi.stubGlobal('AudioContext', class { constructor() { throw new Error('not allowed') } })
    const { playTone } = await import('./alert-sound')
    expect(() => playTone('buzz')).not.toThrow()
  })
})
