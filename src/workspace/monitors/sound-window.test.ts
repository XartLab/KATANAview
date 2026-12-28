// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'

// 几个窗口只有一个出声：两份模块实例当两个窗口，共用一把假的 Web Locks。

function fakeLocks() {
  let tail = Promise.resolve<unknown>(undefined)
  return {
    request: (_: string, __: unknown, run: () => Promise<void>) => (tail = tail.then(run)),
  } as unknown as LockManager
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('出声的窗口', () => {
  it('同一时刻只有一个；它关掉后轮到下一个', async () => {
    const locks = fakeLocks()
    const open = async () => {
      vi.resetModules()
      const module = await import('./sound-window')
      const stopped = vi.fn()
      const close = module.runInSoundWindow(() => stopped, locks)
      await tick()
      return { held: module.holdsSoundWindow, close, stopped }
    }
    const first = await open()
    const second = await open()
    expect([first.held(), second.held()]).toEqual([true, false])
    first.close()
    await tick()
    expect([first.held(), second.held()]).toEqual([false, true])
    expect(first.stopped).toHaveBeenCalledOnce()
    second.close()
  })
})
