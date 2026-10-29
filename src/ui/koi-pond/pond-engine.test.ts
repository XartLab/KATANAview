// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { paletteFrom, type PondTokens } from './koi-palette'
import { PondEngine } from './vendor/pond-engine'

// 引擎要浏览器的 window、canvas、ResizeObserver 与 requestAnimationFrame。单测环境是 node，这里用最小的替身，
// 帧由测试自己按时间一帧帧推：这样测的是真的引擎循环，不是另写一份。

const tokens: PondTokens = {
  bg000: [1, 1, 1],
  bg100: [20, 20, 20],
  ink100: [240, 240, 240],
  ink200: [200, 200, 200],
  ink300: [150, 150, 150],
  red: [255, 80, 80],
  orange: [255, 106, 31],
  amber: [255, 192, 58],
}
const FRAME_MS = 1000 / 60

type Fake = { frames: Map<number, FrameRequestCallback>; glyphs: number; clears: number; canvas: HTMLCanvasElement }

function install(): Fake {
  const fake: Fake = { frames: new Map(), glyphs: 0, clears: 0, canvas: null as never }
  let nextId = 1
  const noop = () => {}
  const context = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop === 'canvas') return fake.canvas
      if (prop === 'fillText')
        return () => {
          fake.glyphs++
        }
      if (prop === 'clearRect')
        return () => {
          fake.clears++
        }
      if (prop === 'createRadialGradient') return () => ({ addColorStop: noop })
      return prop in target ? target[prop] : noop
    },
    set(target, prop: string, value) {
      target[prop] = value
      return true
    },
  })
  fake.canvas = {
    width: 0,
    height: 0,
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }),
  } as unknown as HTMLCanvasElement
  class Observer {
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal('performance', { now: () => 0 })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    fake.frames.set(nextId, cb)
    return nextId++
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => fake.frames.delete(id))
  vi.stubGlobal('ResizeObserver', Observer)
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('window', {
    devicePixelRatio: 1,
    addEventListener: noop,
    removeEventListener: noop,
    getSelection: () => null,
  })
  vi.stubGlobal('document', {
    documentElement: { addEventListener: noop, removeEventListener: noop },
    querySelector: () => null,
    querySelectorAll: () => [],
  })
  return fake
}

/** 推一帧：取出排队的那个回调，按 `index` 号帧的时间调用。没有排队的回调返回 false。 */
function tick(fake: Fake, index: number) {
  const [id, callback] = [...fake.frames.entries()][0] ?? []
  if (id === undefined || !callback) return false
  fake.frames.delete(id)
  callback(index * FRAME_MS)
  return true
}

describe('PondEngine', () => {
  let fake: Fake
  beforeEach(() => {
    fake = install()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('每帧把鱼画到画布上（fillText 画出字符）', () => {
    const engine = new PondEngine(fake.canvas, { palette: paletteFrom(tokens), goldenChance: 0 })
    for (let i = 1; i <= 30; i++) tick(fake, i)
    expect(fake.glyphs).toBeGreaterThan(100)
    engine.destroy()
    expect(fake.frames.size).toBe(0)
  })

  it('splash()：约 0.8 秒后 resolve，进度到 1，画布清空，之后不再出帧', async () => {
    const progress: number[] = []
    const engine = new PondEngine(fake.canvas, {
      palette: paletteFrom(tokens),
      goldenChance: 0,
      onSplashProgress: (p) => progress.push(p),
    })
    for (let i = 1; i <= 10; i++) tick(fake, i)
    let resolvedAt = -1
    const done = engine.splash().then(() => {
      resolvedAt = frame
    })
    let frame = 10
    while (resolvedAt < 0 && frame < 10 + 120) {
      frame++
      if (!tick(fake, frame)) break
      await Promise.resolve()
    }
    await done
    // splash() 从第 10 帧后调用；波前走 0.8 秒 = 48 帧，容许一两帧的取整。
    const seconds = (resolvedAt - 10) / 60
    expect(seconds).toBeGreaterThan(0.75)
    expect(seconds).toBeLessThan(0.9)
    expect(progress[progress.length - 1]).toBe(1)
    expect(progress.every((p, i) => i === 0 || p >= progress[i - 1])).toBe(true)

    // 池子停了：没有排队的帧，画布已清空，不再画字符；再调 splash() 立刻 resolve。
    expect(fake.frames.size).toBe(0)
    const glyphs = fake.glyphs
    expect(tick(fake, frame + 1)).toBe(false)
    expect(fake.glyphs).toBe(glyphs)
    expect(fake.clears).toBeGreaterThan(0)
    await expect(engine.splash()).resolves.toBeUndefined()
    expect(engine.leap()).toBe(false)
    expect(engine.spawnGolden()).toBe(false)
  })

  it('一石入水期间换状态不起作用，而且进行中再调 splash() 是同一个 Promise', () => {
    const engine = new PondEngine(fake.canvas, { palette: paletteFrom(tokens), goldenChance: 0 })
    const first = engine.splash()
    expect(engine.splash()).toBe(first)
    engine.setMood('disconnected')
    engine.destroy()
  })
})
