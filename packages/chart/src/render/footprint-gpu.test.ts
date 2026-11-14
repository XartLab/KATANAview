// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { FootprintGpuHost } from './footprint-gpu'

const made = vi.hoisted(() => ({ created: 0, disposed: 0 }))
vi.mock('../gpu/footprint-layer', () => ({
  FootprintGpu: class {
    lost = false
    backend = 'mock'
    constructor() {
      made.created++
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
