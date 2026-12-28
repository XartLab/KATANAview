// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { FootprintGpuHost } from './footprint-gpu'

const made = vi.hoisted(() => ({ created: 0, disposed: 0, built: [] as [number, boolean][], textVisible: true }))
vi.mock('./footprint-instances', async (original) => ({
  ...(await original<typeof import('./footprint-instances')>()),
  buildChunk: (_frame: unknown, bar: { time: number }, config: { text: boolean }) => {
    made.built.push([bar.time, config.text])
    return { cells: new Float32Array(0), glyphs: new Float32Array(0), plain: false }
  },
}))
vi.mock('../gpu/footprint-layer', () => ({
  FootprintGpu: class {
    lost = false
    backend = 'mock'
    layer = {
      reserveCells: () => new Float32Array(0),
      reserveGlyphs: () => new Float32Array(0),
      commitCells: () => {},
      commitGlyphs: () => {},
      setTextVisible: (visible: boolean) => {
        made.textVisible = visible
      },
    }
    draw() {
      return true
    }
    constructor(ready: () => void) {
      made.created++
      queueMicrotask(ready)
    }
    dispose() {
      made.disposed++
    }
  },
}))

const touch = (host: FootprintGpuHost) =>
  // 第一次画触发加载（状态 idle → loading）；还没好，返回 null。
  host.draw({} as never, {} as never, { from: 0, to: 0 }, {} as never, undefined, 0)
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('足迹 GPU 宿主的释放', () => {
  it('建了又拆 20 次：每个渲染器都释放了', async () => {
    made.created = 0
    made.disposed = 0
    for (let i = 0; i < 20; i++) {
      const host = new FootprintGpuHost(() => {})
      expect(touch(host)).toBeNull()
      await settle()
      host.dispose()
    }
    expect(made.created).toBe(20)
    expect(made.disposed).toBe(20)
  })

  it('加载还没回来就拆：之后不再建渲染器', async () => {
    made.created = 0
    const host = new FootprintGpuHost(() => {})
    touch(host)
    host.dispose()
    await settle()
    expect(made.created).toBe(0)
    expect(touch(host)).toBeNull()
  })
})

describe('足迹 GPU 宿主的缓存', () => {
  const bars = Array.from({ length: 400 }, (_, time) => ({ time }))
  const frame = {
    bars,
    layout: { dpr: 1, paneWidth: 800, paneHeight: 600 },
    options: { font: '12px sans-serif', footprint: {}, colors: {} },
    price: { yOf: (price: number) => 300 - price },
    time: { xOf: (index: number) => index, barSpacing: 8 },
  }
  const ready = async () => {
    const host = new FootprintGpuHost(() => {})
    Object.assign(host, { atlasFor: () => ({ key: 'a', levels: 4, minSize: 8, advance: [] }) })
    touch(host)
    await vi.waitFor(() => expect(host).toMatchObject({ state: 'ready' }))
    const ctx = { getTransform: () => ({ e: 0, f: 0 }) }
    return (from: number, text: boolean, rowPx = 12) => {
      made.built = []
      const shape = { group: rowPx, tick: 1, text, rowPx, width: 6 }
      expect(
        host.draw(ctx as never, frame as never, { from, to: from + 9 }, shape as never, undefined, 0),
      ).not.toBeNull()
      return made.built
    }
  }

  it('藏数字、再显示：不重建', async () => {
    const draw = await ready()
    expect(draw(0, true).length).toBeGreaterThan(0)
    expect(draw(0, false)).toEqual([])
    expect(made.textVisible).toBe(false)
    expect(draw(0, true)).toEqual([])
    expect(made.textVisible).toBe(true)
  })

  it('藏着数字时平移过的柱，再显示时补上数字，只补缺的', async () => {
    const draw = await ready()
    const seen = draw(0, true).map(([time]) => time)
    const hidden = draw(20, false).map(([time]) => time)
    expect(hidden.length).toBeGreaterThan(0)
    expect(hidden.some((time) => seen.includes(time))).toBe(false)
    expect(draw(20, true)).toEqual(hidden.map((time) => [time, true]))
  })

  it('缩放换档再回来：用缓存；超过四档丢最久没用的', async () => {
    const draw = await ready()
    draw(0, true, 12)
    draw(0, true, 13)
    expect(draw(0, true, 12)).toEqual([])
    for (const row of [14, 15, 16]) draw(0, true, row)
    expect(draw(0, true, 12)).toEqual([])
    expect(draw(0, true, 13).length).toBeGreaterThan(0)
  })
})
