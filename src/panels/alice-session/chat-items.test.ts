// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { withBrief, type ChatMessage } from '../../connections/chat-backend'
import { chatItems, rowsOf, summarizeInput } from './chat-items'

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
        durationMs: null,
        rows: null,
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

  // 工具足迹的耗时与行数（#2378，TSP H03）：「功能不在就会失败」——把 measureTools 里取耗时的一行去掉，头一条的 durationMs 变回 null；
  // 把 rowsOf 的读取去掉，头一条与第三条的 rows 变回 null。
  describe('工具足迹：耗时与读到几行', () => {
    const read = (stamp: number | undefined, extra: object = {}): ChatMessage => ({
      role: 'assistant',
      content: [
        { type: 'toolCall', id: 't1', name: 'datasets_read', arguments: { args: ['cn.ladder', { date: 'x' }] } },
      ],
      ...(stamp === undefined ? {} : { timestamp: stamp }),
      ...extra,
    })
    const result = (text: string, stamp?: number): ChatMessage => ({
      role: 'toolResult',
      toolCallId: 't1',
      toolName: 'datasets_read',
      content: text,
      isError: false,
      ...(stamp === undefined ? {} : { timestamp: stamp }),
    })
    const tool = (messages: ChatMessage[], options = {}) => {
      const turn = chatItems(messages, null, options).find((item) => item.kind === 'assistant')
      return (turn as Extract<NonNullable<typeof turn>, { kind: 'assistant' }>).blocks.find(
        (block) => block.kind === 'tool',
      ) as Extract<Extract<NonNullable<typeof turn>, { kind: 'assistant' }>['blocks'][number], { kind: 'tool' }>
    }
    const body = JSON.stringify({ ok: true, dataset: 'cn.ladder', rowCount: 38, totalRows: 38, rows: [] })

    it('耗时是调用那条消息到结果的时间差；参数摘要是 args 里的数据集编号；行数取自结果', () => {
      const block = tool([user('今天连板梯队怎么样'), read(1_000), result(body, 1_180)])
      expect(block).toMatchObject({ durationMs: 180, summary: 'cn.ladder', rows: { shown: 38, total: 38 } })
    })

    it('没有时间戳、还没结果、并行调用共用开始时刻、pi 会话：不写耗时，不写假精度', () => {
      expect(tool([user('a'), read(undefined), result(body)]).durationMs).toBeNull()
      expect(tool([user('a'), read(1_000)]).durationMs).toBeNull()
      const two: ChatMessage = {
        role: 'assistant',
        timestamp: 1_000,
        content: [
          { type: 'toolCall', id: 't1', name: 'datasets_read', arguments: {} },
          { type: 'toolCall', id: 't2', name: 'datasets_read', arguments: {} },
        ],
      }
      expect(tool([user('a'), two, result(body, 1_200)]).durationMs).toBeNull()
      expect(tool([user('a'), read(1_000), result(body, 1_200)], { agent: 'pi' }).durationMs).toBeNull()
    })

    it('被截断时两个数都在；结果读不出（别的工具、被截断的 JSON、失败的文字）没有行数', () => {
      expect(rowsOf(JSON.stringify({ rowCount: 120, totalRows: 5000 }))).toEqual({ shown: 120, total: 5000 })
      expect(rowsOf('[1,2,3]')).toBeNull()
      expect(rowsOf('{"rowCount":')).toBeNull()
      expect(rowsOf('没有连接提供数据集 cn.x')).toBeNull()
      expect(rowsOf(JSON.stringify({ rowCount: '3' }))).toBeNull()
      expect(rowsOf(null)).toBeNull()
    })
  })

  it('参数摘要：先找路径、品种这类字段，太长截断', () => {
    expect(summarizeInput({ symbols: ['A', 'B'], count: 3 })).toBe('A, B')
    expect(summarizeInput({ count: 3 })).toBe('3')
    expect(summarizeInput({ query: 'x'.repeat(80) })).toHaveLength(60)
    expect(summarizeInput({ nested: { a: 1 } })).toBeNull()
    // 自带助手与 MCP 的工具参数：位置参数放在 args 里，读数据集的第一个就是数据集编号。
    expect(summarizeInput({ args: ['cn.ladder', { date: '2026-11-26' }] })).toBe('cn.ladder')
    expect(summarizeInput({ args: [{ kind: 'accounts' }] })).toBeNull()
  })
})
