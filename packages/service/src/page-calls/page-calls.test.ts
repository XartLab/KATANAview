// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createPageCallQueue, createPageCallsService } from './queue.ts'

// 页面待执行队列（#451，决策记录 0060 第 1 节）：入队、页面取走（每个调用只交给一个窗口）、交回、超时、取消、「页面最近来过」。
// 经 HTTP 的取与交回、与任务和 MCP 的接线在 tasks/tasks.test.ts 与 mcp/mcp.test.ts。

const input = {
  identity: { kind: 'cli' as const, name: 'a' },
  name: 'describe',
  arguments: { args: [] },
  unattended: false,
}

describe('页面待执行队列', () => {
  it('取走一次就不再列；交回后调用方拿到结果；没有的调用交回是 false', async () => {
    const queue = createPageCallQueue()
    const call = queue.enqueue(input)
    expect(queue.size()).toBe(1)
    const taken = queue.take()
    expect(taken).toEqual([{ ...input, callId: call.callId }])
    expect(queue.take()).toEqual([])
    expect(queue.deliver('nope', { text: 'x', isError: false })).toBe(false)
    expect(queue.deliver(call.callId, { text: 'done', isError: false })).toBe(true)
    expect(await call.result).toEqual({ text: 'done', isError: false })
    expect(queue.size()).toBe(0)
    expect(queue.deliver(call.callId, { text: 'again', isError: false })).toBe(false)
  })

  it('超时：回设定的话（isError），调用从队列里没了，之后交回也没用', async () => {
    const queue = createPageCallQueue()
    const call = queue.enqueue(input, { timeoutMs: 10, timeoutText: 'too slow' })
    expect(await call.result).toEqual({ text: 'too slow', isError: true })
    expect(queue.size()).toBe(0)
    expect(queue.deliver(call.callId, { text: 'late', isError: false })).toBe(false)
  })

  it('begin：调用还在且没开始回 true；开始过、不存在、已交回都是 false', () => {
    const queue = createPageCallQueue()
    const call = queue.enqueue(input)
    expect(queue.begin(call.callId)).toBe(true)
    expect(queue.begin(call.callId)).toBe(false)
    expect(queue.begin('nope')).toBe(false)
    queue.deliver(call.callId, { text: 'x', isError: false })
    expect(queue.begin(call.callId)).toBe(false)
  })

  it('超时后 begin 是 false（页面不该执行）；取消后也是', async () => {
    const queue = createPageCallQueue()
    const slow = queue.enqueue(input, { timeoutMs: 10, timeoutText: 'too slow' })
    queue.take()
    expect(await slow.result).toEqual({ text: 'too slow', isError: true })
    expect(queue.begin(slow.callId)).toBe(false)
    const gone = queue.enqueue(input)
    gone.cancel()
    expect(queue.begin(gone.callId)).toBe(false)
  })

  it('begin 之后超时计时不再生效：一直等到交回或取消', async () => {
    const queue = createPageCallQueue()
    const call = queue.enqueue(input, { timeoutMs: 20, timeoutText: 'too slow' })
    expect(queue.begin(call.callId)).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(queue.size()).toBe(1)
    expect(queue.deliver(call.callId, { text: 'late but fine', isError: false })).toBe(true)
    expect(await call.result).toEqual({ text: 'late but fine', isError: false })
    const again = queue.enqueue(input, { timeoutMs: 20 })
    queue.begin(again.callId)
    again.cancel()
    expect(await again.result).toBeNull()
  })

  it('取消与关队列：结果是 null，已取走的也一样', async () => {
    const queue = createPageCallQueue()
    const first = queue.enqueue(input)
    const second = queue.enqueue(input)
    queue.take()
    first.cancel()
    expect(await first.result).toBeNull()
    queue.close()
    expect(await second.result).toBeNull()
    expect(queue.size()).toBe(0)
  })

  it('页面最近一次来过的时间（取、begin、交回都算）：从没来过是 null；窗口开着按「多久之内来过」算', () => {
    let at = 1000
    const queue = createPageCallQueue({ now: () => at })
    expect(queue.lastSeenAt()).toBeNull()
    expect(queue.windowOpen(3000, 50_000)).toBe(false)
    queue.take()
    expect(queue.lastSeenAt()).toBe(1000)
    at = 3999
    expect(queue.windowOpen(3000, 50_000)).toBe(true)
    at = 4001
    expect(queue.windowOpen(3000, 50_000)).toBe(false)
    const call = queue.enqueue(input)
    at = 5000
    queue.begin(call.callId)
    expect(queue.lastSeenAt()).toBe(5000)
    at = 6000
    queue.deliver(call.callId, { text: 'x', isError: false })
    expect(queue.lastSeenAt()).toBe(6000)
  })

  it('页面手上有已开始的调用也算窗口开着（慢调用期间不来取），但只算 runningMs 之内开始的', () => {
    let at = 1000
    const queue = createPageCallQueue({ now: () => at })
    const slow = queue.enqueue(input)
    queue.take()
    queue.begin(slow.callId)
    at = 9000
    expect(queue.windowOpen(3000, 50_000)).toBe(true)
    // 超过 runningMs：无人值守的调用没有超时，页面关了它一直挂着，不能把窗口一直算开着
    at = 1000 + 50_001
    expect(queue.windowOpen(3000, 50_000)).toBe(false)
    at = 9000
    queue.deliver(slow.callId, { text: 'done', isError: false })
    at = 20_000
    expect(queue.windowOpen(3000, 50_000)).toBe(false)
  })

  it('只取走没开始的调用不算「手上有」：页面一走窗口就算关了', () => {
    let at = 1000
    const queue = createPageCallQueue({ now: () => at })
    queue.enqueue(input)
    queue.take()
    at = 9000
    expect(queue.windowOpen(3000, 50_000)).toBe(false)
  })

  it('每个范围一个队列：别的范围取不到', () => {
    const service = createPageCallsService()
    service.of('main').enqueue(input)
    expect(service.of('lane-1').take()).toEqual([])
    expect(service.of('main').take()).toHaveLength(1)
    service.detach('main')
    expect(service.of('main').size()).toBe(0)
  })
})
