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

  it('页面最近一次来取的时间：从没来过是 null；窗口开着按「多久之内来过」算', () => {
    let at = 1000
    const queue = createPageCallQueue({ now: () => at })
    expect(queue.lastTakeAt()).toBeNull()
    expect(queue.windowOpen(3000)).toBe(false)
    queue.take()
    expect(queue.lastTakeAt()).toBe(1000)
    at = 3999
    expect(queue.windowOpen(3000)).toBe(true)
    at = 4001
    expect(queue.windowOpen(3000)).toBe(false)
  })

  it('页面手上有没交回的调用也算窗口开着：慢的调用执行期间不来取，别的调用不误报「没开窗口」', () => {
    let at = 1000
    const queue = createPageCallQueue({ now: () => at })
    const slow = queue.enqueue(input)
    queue.take()
    at = 9000
    expect(queue.windowOpen(3000)).toBe(true)
    queue.deliver(slow.callId, { text: 'done', isError: false })
    expect(queue.windowOpen(3000)).toBe(false)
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
