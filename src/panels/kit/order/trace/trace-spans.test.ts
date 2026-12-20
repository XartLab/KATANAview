// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { ChatMessage } from '../../../../connections/agent/chat-backend'
import { latestStamp, spansFromMessages } from './trace-spans'

const user = (timestamp?: number): ChatMessage => ({
  role: 'user',
  content: '看看',
  ...(timestamp === undefined ? {} : { timestamp }),
})
const asks = (calls: { id: string; name?: string }[], timestamp?: number, text?: string): ChatMessage => ({
  role: 'assistant',
  content: [
    ...(text ? [{ type: 'text' as const, text }] : []),
    ...calls.map((call) => ({
      type: 'toolCall' as const,
      id: call.id,
      name: call.name ?? 'katana.describe',
      arguments: { id: call.id },
    })),
  ],
  ...(timestamp === undefined ? {} : { timestamp }),
})
const answers = (id: string, timestamp?: number, isError = false, content = '结果'): ChatMessage => ({
  role: 'toolResult',
  toolCallId: id,
  toolName: 'katana.describe',
  content,
  isError,
  ...(timestamp === undefined ? {} : { timestamp }),
})

const tools = (spans: ReturnType<typeof spansFromMessages>) => spans.filter((span) => span.kind === 'tool')

describe('spansFromMessages 一轮消息推 span', () => {
  it('toolCall 到同 id 的 toolResult 是 tool span；之前模型在写的时间是 model span，tool 挂在它下面', () => {
    const spans = spansFromMessages(
      [user(1000), asks([{ id: 'a' }], 1400), answers('a', 2000), asks([], 2300, '写完了')],
      {
        turnEndedAt: 2300,
      },
    )
    expect(spans).toEqual([
      expect.objectContaining({ id: 'model-1', kind: 'model', startedAt: 1000, endedAt: 1400, status: 'done' }),
      expect.objectContaining({
        id: 'a',
        parentId: 'model-1',
        kind: 'tool',
        name: 'katana.describe',
        startedAt: 1400,
        endedAt: 2000,
        status: 'done',
        output: '结果',
      }),
      expect.objectContaining({ id: 'model-3', kind: 'model', startedAt: 2000, endedAt: 2300, output: '写完了' }),
    ])
    expect(JSON.parse(spans[1].input ?? '')).toEqual({ id: 'a' })
  })

  it('缺时间戳：span 在，startedAt 是 null（画行不画条），不编时间', () => {
    const spans = spansFromMessages(
      [user(), asks([{ id: 'a' }]), answers('a'), asks([{ id: 'b' }], 5000), answers('b')],
      {
        turnEndedAt: 6000,
      },
    )
    expect(spans.map((span) => [span.id, span.startedAt, span.endedAt])).toEqual([
      ['model-1', null, undefined],
      ['a', null, undefined],
      ['model-3', null, undefined],
      ['b', null, undefined],
    ])
    expect(tools(spans).map((span) => span.status)).toEqual(['done', 'done'])
  })

  it('没有结果：这一轮还在跑是 running（没有结束时间）；已经结束标 failed，结束时间取回合结束', () => {
    const messages = [user(1000), asks([{ id: 'a' }], 1500)]
    expect(tools(spansFromMessages(messages))[0]).toMatchObject({ status: 'running', startedAt: 1500 })
    expect(tools(spansFromMessages(messages))[0].endedAt).toBeUndefined()
    const ended = tools(spansFromMessages(messages, { turnEndedAt: 4000 }))[0]
    expect(ended).toMatchObject({ status: 'failed', startedAt: 1500, endedAt: 4000 })
    expect(ended).toMatchObject({ noResult: true })
    expect(ended.error).toBeUndefined()
  })

  it('失败：isError 的结果标 failed，错误原文进 error，不进 output', () => {
    const spans = spansFromMessages(
      [user(1000), asks([{ id: 'a' }], 1200), answers('a', 1900, true, '数据源没有这个品种')],
      {
        turnEndedAt: 1900,
      },
    )
    expect(tools(spans)[0]).toMatchObject({
      status: 'failed',
      error: '数据源没有这个品种',
      startedAt: 1200,
      endedAt: 1900,
    })
    expect(tools(spans)[0].output).toBeUndefined()
  })

  it('同一条 assistant 消息里的几个 toolCall 共用开始时刻，标 startShared', () => {
    const spans = spansFromMessages(
      [
        user(1000),
        asks([{ id: 'a' }, { id: 'b' }], 1500),
        answers('a', 2000),
        answers('b', 3000),
        asks([], 3200, '好'),
      ],
      {
        turnEndedAt: 3200,
      },
    )
    const [a, b] = tools(spans)
    expect([a.startedAt, b.startedAt]).toEqual([1500, 1500])
    expect([a.startShared, b.startShared]).toEqual([true, true])
    // 模型要等所有结果回来才接着写：下一段 model 从最晚的结果算起。
    expect(spans.at(-1)).toMatchObject({ kind: 'model', startedAt: 3000, endedAt: 3200 })
    // 只有一个调用时开始时刻是准的，不标。
    expect(
      tools(spansFromMessages([user(1), asks([{ id: 'c' }], 2), answers('c', 3)], { turnEndedAt: 3 }))[0].startShared,
    ).toBeUndefined()
  })

  it('正在写的 assistant 消息：model span 是 running，没有结束时间', () => {
    const spans = spansFromMessages([user(1000), asks([], undefined, '写着')], { streaming: true })
    expect(spans).toEqual([expect.objectContaining({ kind: 'model', startedAt: 1000, status: 'running' })])
    expect(spans[0].endedAt).toBeUndefined()
  })

  it('Pi 会话（时间戳语义待核对）：不出 model span，tool span 从 assistant 的时间算并标含模型生成时间', () => {
    const spans = spansFromMessages([user(1000), asks([{ id: 'a' }], 1100), answers('a', 2000), asks([], 2100, '好')], {
      pi: true,
      turnEndedAt: 2100,
    })
    expect(spans).toEqual([
      expect.objectContaining({ id: 'a', kind: 'tool', startedAt: 1100, endedAt: 2000, includesModel: true }),
    ])
    expect(spans[0].parentId).toBeUndefined()
  })

  it('孤立的 toolResult（前面没有对应的调用）：有行没有条', () => {
    const spans = spansFromMessages([user(1), answers('z', 5, true, '断线')], { turnEndedAt: 5 })
    expect(spans).toEqual([
      expect.objectContaining({ id: 'z', kind: 'tool', startedAt: null, status: 'failed', error: '断线' }),
    ])
  })

  it('latestStamp：取最晚的时间戳，一个都没有是 null', () => {
    expect(latestStamp([user(3), asks([], 9), answers('a', 5)])).toBe(9)
    expect(latestStamp([user(), asks([])])).toBeNull()
  })
})
