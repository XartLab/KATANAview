// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { readSession, writeSession } from './agent-session'

const alice = { connected: 'openalice' } as const
const sim = { connected: 'sim' } as const
const desk = (createdAt: number, name = 'desk') => ({ connected: 'mcp', mcp: { name, createdAt } }) as const

describe('面板记住的会话', () => {
  it('连同是哪个 Agent 的：换了 Agent 或没连就不认', () => {
    const stored = writeSession({ wsId: 'w', sessionId: 's' }, alice)
    expect(readSession(stored, alice)).toEqual({ wsId: 'w', sessionId: 's' })
    expect(readSession(stored, sim)).toBeNull()
    expect(readSession(stored, { connected: null })).toBeNull()
  })

  it('MCP 收件人按名字加发放时间认：换人、同名换发都不认', () => {
    const stored = writeSession({ wsId: 'desk', sessionId: 's1' }, desk(100))
    expect(readSession(stored, desk(100))).toEqual({ wsId: 'desk', sessionId: 's1' })
    expect(readSession(stored, desk(200))).toBeNull()
    expect(readSession(stored, desk(100, 'other'))).toBeNull()
    expect(readSession(stored, { connected: 'builtin' })).toBeNull()
  })

  it('空的、坏的、缺字段的都当没有', () => {
    expect(readSession('', sim)).toBeNull()
    expect(readSession('{坏', sim)).toBeNull()
    expect(readSession('{"agent":"sim"}', sim)).toBeNull()
  })
})
