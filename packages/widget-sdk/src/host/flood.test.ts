// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vite-plus/test'
import type { Messenger } from 'penpal'
import { boundedSize, countingMessenger, createRateGate } from './flood'

describe('createRateGate', () => {
  it('窗口里超过上限的那一条返回 true，窗口滑过去就恢复', () => {
    let now = 0
    const gate = createRateGate(3, 1000, () => now)
    expect([gate(), gate(), gate()]).toEqual([false, false, false])
    expect(gate()).toBe(true)
    now = 1500
    expect(gate()).toBe(false)
  })
})

describe('boundedSize', () => {
  it('小的值量出大概的大小，大的值在上限处就停', () => {
    expect(boundedSize({ a: 'abc', b: [1, 2] }, 1000)).toBeLessThan(40)
    expect(boundedSize('x'.repeat(1_000_000), 1000)).toBe(1001)
    expect(
      boundedSize(
        Array.from({ length: 100_000 }, () => 1),
        1000,
      ),
    ).toBe(1001)
  })
  it('有环的值也会因为超限而停', () => {
    const loop: Record<string, unknown> = { name: 'loop' }
    loop.self = loop
    expect(boundedSize(loop, 1000)).toBe(1001)
  })
  it('300 MB 的字符串：不序列化、瞬间返回（量的是 length）', () => {
    const big = 'x'.repeat(300_000_000)
    const started = performance.now()
    expect(boundedSize([big], 65_536)).toBe(65_537)
    expect(performance.now() - started).toBeLessThan(50)
  })
})

describe('countingMessenger', () => {
  function fake() {
    const handlers = new Set<(message: never) => void>()
    const inner = {
      initialize: () => ({ promise: Promise.resolve(), destroy() {} }),
      sendMessage() {},
      addMessageHandler: (handler: (message: never) => void) => handlers.add(handler),
      removeMessageHandler: (handler: (message: never) => void) => handlers.delete(handler),
      destroy() {},
    }
    return {
      inner: inner as unknown as Messenger,
      deliver: (message: object) => handlers.forEach((handler) => handler(message as never)),
    }
  }

  it('同一条消息挂了几个处理函数也只算一次，每个处理函数都收到它', () => {
    const { inner, deliver } = fake()
    let counted = 0
    const received: string[] = []
    const messenger = countingMessenger(inner, { onMessage: () => (counted += 1), size: () => true })
    for (const name of ['a', 'b', 'c', 'd']) messenger.addMessageHandler(() => received.push(name))
    deliver({ type: 'CALL' })
    expect(counted).toBe(1)
    expect(received).toEqual(['a', 'b', 'c', 'd'])
    deliver({ type: 'CALL' })
    expect(counted).toBe(2)
  })

  it('太大的消息谁也不交，也只量一次', () => {
    const { inner, deliver } = fake()
    let measured = 0
    const received: string[] = []
    const messenger = countingMessenger(inner, {
      onMessage: () => {},
      size: () => {
        measured += 1
        return false
      },
    })
    messenger.addMessageHandler(() => received.push('a'))
    messenger.addMessageHandler(() => received.push('b'))
    deliver({ type: 'CALL' })
    expect(received).toEqual([])
    expect(measured).toBe(1)
  })
})
