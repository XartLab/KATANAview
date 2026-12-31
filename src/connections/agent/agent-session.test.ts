// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { readSession, writeSession } from './agent-session'

describe('面板记住的会话', () => {
  it('写进去再读出来；换了 Agent 不认', () => {
    const stored = writeSession({ wsId: 'w', sessionId: 's' }, 'openalice')
    expect(readSession(stored, 'openalice')).toEqual({ wsId: 'w', sessionId: 's' })
    expect(readSession(stored, 'sim')).toBeNull()
    expect(readSession(stored, null)).toBeNull()
  })

  it('MCP 会话：wsId 是令牌名、agent 是 mcp；换收件人或换后端都不认（不串台）', () => {
    const stored = writeSession({ wsId: 'claude-code', sessionId: 's1' }, 'mcp')
    expect(readSession(stored, 'mcp')).toEqual({ wsId: 'claude-code', sessionId: 's1' })
    expect(readSession(stored, 'builtin')).toBeNull()
    expect(readSession(stored, 'openalice')).toBeNull()
    // 调用方再按当前收件人核对 wsId：换了令牌的旧会话当没有（收件人切换在面板层处理）。
    expect(readSession(stored, 'mcp')?.wsId).toBe('claude-code')
  })

  it('读不出来的是没有会话', () => {
    expect(readSession('', 'sim')).toBeNull()
    expect(readSession('{坏', 'sim')).toBeNull()
    expect(readSession('{"agent":"sim"}', 'sim')).toBeNull()
  })
})
