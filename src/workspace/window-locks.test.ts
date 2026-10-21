// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'

/** 锁是浏览器在回调的 Promise 结束后才放的，放掉以后等一拍再让别的窗口来拿。 */
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

import { createWindowsEnv } from './windows-test-env'
import { createWindowLocks } from './window-locks'

describe('窗口持有的工作区锁', () => {
  it('第二个窗口拿不到已被占着的工作区；放掉以后拿得到', async () => {
    const env = createWindowsEnv()
    const a = env.openWindow().locks
    const b = env.openWindow().locks
    expect(await a.claim('ws-1')).toBe(true)
    expect(await b.claim('ws-1')).toBe(false)
    // 本窗口已持有的再要一次还是拿得到（不是被自己的锁挡住）。
    expect(await a.claim('ws-1')).toBe(true)
    a.release('ws-1')
    await tick()
    expect(await b.claim('ws-1')).toBe(true)
    expect([...b.held()]).toEqual(['ws-1'])
  })

  it('同一个工作区同时来两次合成一次', async () => {
    const env = createWindowsEnv()
    const a = env.openWindow().locks
    expect(await Promise.all([a.claim('ws-1'), a.claim('ws-1')])).toEqual([true, true])
  })

  it('知道别的窗口占着哪些，自己占的不算；放掉后跟着更新', async () => {
    const env = createWindowsEnv()
    const a = env.openWindow().locks
    const b = env.openWindow().locks
    await a.claim('ws-1')
    await b.claim('ws-2')
    await a.refresh()
    expect([...a.elsewhere()]).toEqual(['ws-2'])
    const listener = vi.fn()
    a.subscribe(listener)
    b.release('ws-2')
    await tick()
    await a.refresh()
    expect([...a.elsewhere()]).toEqual([])
    expect(listener).toHaveBeenCalled()
  })

  it('没有 Web Locks 的环境谁都拿得到，也没有「别处占着」', async () => {
    const locks = createWindowLocks({ manager: null, channel: null })
    expect(locks.supported).toBe(false)
    expect(await locks.claim('ws-1')).toBe(true)
    expect([...locks.held()]).toEqual(['ws-1'])
    await locks.refresh()
    expect([...locks.elsewhere()]).toEqual([])
  })

  it('不合法的工作区 id 拿不到', async () => {
    const locks = createWindowLocks({ manager: null, channel: null })
    expect(await locks.claim('../x')).toBe(false)
  })
})
