// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { toThreadMessage } from './chat-messages'

const TRACE = { messages: [], streaming: true, running: true, pi: false }

describe('对话条目转成 assistant-ui 的消息', () => {
  it('Agent 的一轮：思考、工具调用（带结果与摘要）、数据、话；正在写的标 running', () => {
    expect(
      toThreadMessage({
        kind: 'assistant',
        key: 'm1',
        streaming: true,
        trace: TRACE,
        blocks: [
          { kind: 'thinking', text: '想' },
          {
            kind: 'tool',
            id: 't1',
            name: 'katana.x',
            summary: 'A',
            input: '{}',
            result: '好',
            failed: false,
            durationMs: 120,
            rows: { shown: 3, total: 5 },
            lookup: null,
          },
          {
            kind: 'tool',
            id: 't2',
            name: 'katana.y',
            summary: null,
            input: '',
            result: null,
            failed: false,
            durationMs: null,
            rows: null,
            lookup: null,
          },
          { kind: 'data', json: '1' },
          { kind: 'text', text: '答' },
        ],
      }),
    ).toEqual({
      id: 'm1',
      role: 'assistant',
      status: { type: 'running' },
      // 这一轮的时间线原料原样带过去，ChatTurn 从 metadata.custom 读。
      metadata: { custom: { trace: TRACE, basis: [] } },
      content: [
        { type: 'reasoning', text: '想' },
        {
          type: 'tool-call',
          toolCallId: 't1',
          toolName: 'katana.x',
          argsText: '{}',
          artifact: { summary: 'A', durationMs: 120, rows: { shown: 3, total: 5 }, lookup: null },
          result: '好',
          isError: false,
        },
        {
          type: 'tool-call',
          toolCallId: 't2',
          toolName: 'katana.y',
          argsText: '',
          artifact: { summary: null, durationMs: null, rows: null, lookup: null },
        },
        { type: 'data-json', data: '1' },
        { type: 'text', text: '答' },
      ],
    })
  })

  it('用户的话是 user；提示与认不出的记录是 system，靠 custom.kind 分开', () => {
    expect(toThreadMessage({ kind: 'user', key: 'u', text: '嗨' })).toEqual({
      id: 'u',
      role: 'user',
      content: [{ type: 'text', text: '嗨' }],
    })
    expect(toThreadMessage({ kind: 'notice', key: 'n', text: '停了' })).toMatchObject({
      role: 'system',
      content: [{ type: 'text', text: '停了' }],
      metadata: { custom: { kind: 'notice' } },
    })
    expect(toThreadMessage({ kind: 'unknown', key: 'x', json: '{}' })).toMatchObject({
      role: 'system',
      metadata: { custom: { kind: 'unknown' } },
    })
  })
})
