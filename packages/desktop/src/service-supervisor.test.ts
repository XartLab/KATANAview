// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { HostMessage, InitMessage } from '@katanaview/service/protocol'
import { startService, type ServiceChild } from './service-supervisor.ts'

const INIT: InitMessage = { type: 'init', token: 't'.repeat(43), allowedOrigins: ['katana://app'], version: '1' }

/** 假的 utilityProcess 子进程：测试从外面让它回消息、退出；kill 立刻让它退出（退出码 137）。 */
function fakeChild() {
  const messageListeners: ((message: unknown) => void)[] = []
  const exitListeners: ((code: number) => void)[] = []
  const posted: HostMessage[] = []
  const state = { killed: 0 }
  const die = (code: number) => exitListeners.forEach((listener) => listener(code))
  const child: ServiceChild = {
    postMessage: (message) => void posted.push(message),
    on: ((event: string, listener: never) => {
      if (event === 'message') messageListeners.push(listener)
      else exitListeners.push(listener)
    }) as ServiceChild['on'],
    kill: () => {
      state.killed++
      die(137)
      return true
    },
  }
  return {
    child,
    posted,
    state,
    reply: (data: unknown) => messageListeners.forEach((listener) => listener(data)),
    die,
  }
}

describe('监管本机服务进程', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('引擎跑不跑的消息交给 onEngine，不当成端口；就绪前后都认', async () => {
    const fake = fakeChild()
    const seen: boolean[] = []
    const handle = startService({
      fork: () => fake.child,
      init: INIT,
      onExit: () => {},
      onEngine: (on) => seen.push(on),
    })
    fake.reply({ type: 'engine', running: true })
    fake.reply({ type: 'ready', port: 43210 })
    expect(await handle.ready).toBe(43210)
    fake.reply({ type: 'engine', running: false })
    expect(seen).toEqual([true, false])
  })

  it('拉起后发 init（token 走消息通道），收到 ready 给出端口', async () => {
    const fake = fakeChild()
    const handle = startService({ fork: () => fake.child, init: INIT, onExit: () => {} })
    expect(fake.posted).toEqual([INIT])
    fake.reply({ type: 'ready', port: 43210 })
    expect(await handle.ready).toBe(43210)
  })

  it('系统代理变了就发给服务（#1609）；服务停了或在停就不发', async () => {
    const fake = fakeChild()
    const handle = startService({ fork: () => fake.child, init: INIT, onExit: () => {} })
    fake.reply({ type: 'ready', port: 1 })
    await handle.ready
    handle.setSystemProxy('http://127.0.0.1:7890')
    handle.setSystemProxy(null)
    expect(fake.posted).toEqual([
      INIT,
      { type: 'system-proxy', url: 'http://127.0.0.1:7890' },
      { type: 'system-proxy', url: null },
    ])
    const stopping = handle.stop()
    handle.setSystemProxy('http://127.0.0.1:1')
    fake.die(0)
    await stopping
    expect(fake.posted.at(-1)).toEqual({ type: 'shutdown' })
  })

  it('限时没就绪：杀掉子进程、等它走了再报错', async () => {
    const fake = fakeChild()
    const handle = startService({ fork: () => fake.child, init: INIT, onExit: () => {}, readyTimeoutMs: 1000 })
    const failure = expect(handle.ready).rejects.toThrow('限定时间')
    await vi.advanceTimersByTimeAsync(1000)
    await failure
    expect(fake.state.killed).toBe(1)
  })

  it('启动时就退出：报错带退出码，不再杀', async () => {
    const fake = fakeChild()
    const handle = startService({ fork: () => fake.child, init: INIT, onExit: () => {} })
    const failure = expect(handle.ready).rejects.toThrow('退出码 3')
    fake.die(3)
    await failure
  })

  it('启动时发来认不得的消息：启动失败，子进程被杀', async () => {
    const fake = fakeChild()
    const handle = startService({ fork: () => fake.child, init: INIT, onExit: () => {} })
    const failure = expect(handle.ready).rejects.toThrow('认不得')
    fake.reply({ type: 'surprise' })
    await failure
    expect(fake.state.killed).toBe(1)
  })

  it('就绪之后意外退出：回调 onExit 带退出码', async () => {
    const fake = fakeChild()
    const exits: number[] = []
    const handle = startService({ fork: () => fake.child, init: INIT, onExit: (code) => void exits.push(code) })
    fake.reply({ type: 'ready', port: 1000 })
    await handle.ready
    fake.die(9)
    await vi.advanceTimersByTimeAsync(0)
    expect(exits).toEqual([9])
  })

  it('我们请它退出的不算意外：先发 shutdown，它自己走了就不强杀、不回调', async () => {
    const fake = fakeChild()
    const exits: number[] = []
    const handle = startService({ fork: () => fake.child, init: INIT, onExit: (code) => void exits.push(code) })
    fake.reply({ type: 'ready', port: 1000 })
    await handle.ready
    const stopped = handle.stop()
    expect(fake.posted.at(-1)).toEqual({ type: 'shutdown' })
    fake.die(0)
    await stopped
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fake.state.killed).toBe(0)
    expect(exits).toEqual([])
  })

  it('请它退出但限时没走：强杀，并等到它真的退出', async () => {
    const fake = fakeChild()
    const handle = startService({ fork: () => fake.child, init: INIT, onExit: () => {}, killAfterMs: 2000 })
    fake.reply({ type: 'ready', port: 1000 })
    await handle.ready
    let done = false
    const stopped = handle.stop().then(() => (done = true))
    await vi.advanceTimersByTimeAsync(1999)
    expect(fake.state.killed).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    await stopped
    expect(fake.state.killed).toBe(1)
    expect(done).toBe(true)
  })

  it('stop 可以重复调用，只发一次 shutdown；启动到一半也能 stop', async () => {
    const fake = fakeChild()
    const handle = startService({ fork: () => fake.child, init: INIT, onExit: () => {}, killAfterMs: 100 })
    const first = handle.stop()
    const second = handle.stop()
    await vi.advanceTimersByTimeAsync(100)
    await Promise.all([first, second])
    expect(fake.posted.filter((message) => message.type === 'shutdown')).toHaveLength(1)
    await expect(handle.ready).rejects.toThrow()
  })

  it('已经退出的进程 stop 直接完成', async () => {
    const fake = fakeChild()
    const handle = startService({ fork: () => fake.child, init: INIT, onExit: () => {} })
    fake.reply({ type: 'ready', port: 1000 })
    await handle.ready
    fake.die(1)
    await handle.stop()
    expect(fake.posted.some((message) => message.type === 'shutdown')).toBe(false)
  })
})
