// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { withBrief, type ChatMessage } from '../../connections/chat-backend'
import { chatItems, summarizeInput } from './chat-items'

const user = (text: string): ChatMessage => ({ role: 'user', content: text })

describe('对话条目', () => {
  it('第一句话后面附的说明不画出来，只画用户自己写的', () => {
    expect(chatItems([user(withBrief('做个工具', '[分析工具的说明]'))], null)).toEqual([
      { kind: 'user', key: 'm0', text: '做个工具' },
    ])
  })

  it('两句用户的话之间算一轮：思考、工具调用、结果挂回调用、最后的回复', () => {
    const items = chatItems(
      [
        user('看看自选'),
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: '先读列表' },
            { type: 'toolCall', id: 't1', name: 'katana.watchlist', arguments: { list: '主力' } },
          ],
        },
        {
          role: 'toolResult',
          toolCallId: 't1',
          toolName: 'katana.watchlist',
          content: [{ type: 'text', text: '4 个品种' }],
          isError: false,
        },
        { role: 'assistant', content: [{ type: 'text', text: '**主力**里有 4 个' }] },
        user('谢谢'),
      ],
      null,
    )
    expect(items.map((item) => item.kind)).toEqual(['user', 'assistant', 'user'])
    const turn = items[1] as Extract<(typeof items)[number], { kind: 'assistant' }>
    expect(turn.blocks).toEqual([
      { kind: 'thinking', text: '先读列表' },
      {
        kind: 'tool',
        id: 't1',
        name: 'katana.watchlist',
        summary: '主力',
        input: '{\n  "list": "主力"\n}',
        result: '4 个品种',
        failed: false,
      },
      { kind: 'text', text: '**主力**里有 4 个' },
    ])
    expect(turn.streaming).toBe(false)
  })

  it('正在写的那一条接在最后、标上 streaming；提示与认不出的记录各自一条', () => {
    const items = chatItems([user('嗨'), { role: 'notice', text: '已停止' }, { role: 'unknown', value: { x: 1 } }], {
      role: 'assistant',
      content: [{ type: 'text', text: '在写' }],
    })
    expect(items.map((item) => item.kind)).toEqual(['user', 'notice', 'unknown', 'assistant'])
    expect(items[3]).toMatchObject({ streaming: true, blocks: [{ kind: 'text', text: '在写' }] })
  })

  it('找不到调用的工具结果单独成一项，失败的标出来', () => {
    const items = chatItems(
      [{ role: 'toolResult', toolCallId: 'x', toolName: 'katana.stats', content: '超时', isError: true }],
      null,
    )
    expect(items[0]).toMatchObject({
      kind: 'assistant',
      blocks: [{ kind: 'tool', name: 'katana.stats', result: '超时', failed: true }],
    })
  })

  it('时间线原料：这一轮的消息带上它前面那一条；最后一轮在忙时标 running，pi 会话标 pi', () => {
    const call: ChatMessage = {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 't1', name: 'katana.x', arguments: {} }],
      timestamp: 20,
    }
    const result: ChatMessage = {
      role: 'toolResult',
      toolCallId: 't1',
      toolName: 'katana.x',
      content: 'ok',
      isError: false,
      timestamp: 30,
    }
    const first: ChatMessage = { role: 'user', content: '一', timestamp: 10 }
    const second: ChatMessage = { role: 'user', content: '二', timestamp: 40 }
    const idle = chatItems([first, call, result, second], null)
    expect(idle.map((item) => (item.kind === 'assistant' ? item.trace : null))[1]).toEqual({
      messages: [first, call, result],
      streaming: false,
      running: false,
      pi: false,
    })
    // 忙的时候只有最后一轮没结束；前面的轮不算。
    const busy = chatItems([first, call, result, second, { ...call, timestamp: 50 }], null, { busy: true, agent: 'pi' })
    const traces = busy.flatMap((item) => (item.kind === 'assistant' ? [item.trace] : []))
    expect(traces.map((trace) => trace.running)).toEqual([false, true])
    expect(traces.map((trace) => trace.pi)).toEqual([true, true])
    // 还在写的那条标 streaming。
    const writing = chatItems([first], { role: 'assistant', content: [{ type: 'text', text: '在写' }] }, { busy: true })
    expect(writing[1]).toMatchObject({
      trace: { streaming: true, running: true, messages: [first, expect.anything()] },
    })
  })

  it('参数摘要：先找路径、品种这类字段，太长截断', () => {
    expect(summarizeInput({ symbols: ['A', 'B'], count: 3 })).toBe('A, B')
    expect(summarizeInput({ count: 3 })).toBe('3')
    expect(summarizeInput({ query: 'x'.repeat(80) })).toHaveLength(60)
    expect(summarizeInput({ nested: { a: 1 } })).toBeNull()
  })
})
