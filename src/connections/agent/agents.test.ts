// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { agentClient, decodeAgentPref, DEFAULT_AGENT } from './agents'

describe('Agent 连接的个人偏好', () => {
  it('读不出来的回到默认：没连、本机的 OpenAlice 地址', () => {
    expect(decodeAgentPref(undefined)).toEqual(DEFAULT_AGENT)
    expect(decodeAgentPref({ connected: 'gpt', url: 'ftp://x', credential: null })).toEqual(DEFAULT_AGENT)
  })

  it('地址只留 origin；测试构建里认得模拟 Agent', () => {
    expect(decodeAgentPref({ connected: 'openalice', url: 'http://localhost:47331/x', credential: null })).toEqual({
      connected: 'openalice',
      url: 'http://localhost:47331',
      credential: null,
    })
    expect(decodeAgentPref({ connected: 'sim' }).connected).toBe('sim')
  })

  it('MCP 收件人：只在连着 mcp 且收件人齐全时记着（名字 + 发放时刻）；不成样的收件人当没连', () => {
    expect(
      decodeAgentPref({
        connected: 'mcp',
        url: 'http://x:1',
        credential: null,
        mcp: { name: 'claude-code', createdAt: 100 },
      }),
    ).toEqual({ connected: 'mcp', url: 'http://x:1', credential: null, mcp: { name: 'claude-code', createdAt: 100 } })
    // 换到别的后端：收件人不再记着，不串台。
    expect(
      decodeAgentPref({ connected: 'openalice', mcp: { name: 'claude-code', createdAt: 100 } }).mcp,
    ).toBeUndefined()
    expect(decodeAgentPref({ connected: null, mcp: { name: 'claude-code', createdAt: 100 } }).mcp).toBeUndefined()
    // 收件人缺字段、时刻不对：没连，不拿着半截去找服务。
    expect(decodeAgentPref({ connected: 'mcp', mcp: { name: 'claude-code' } })).toEqual(DEFAULT_AGENT)
    expect(decodeAgentPref({ connected: 'mcp', mcp: { name: '', createdAt: 100 } }).connected).toBeNull()
    expect(decodeAgentPref({ connected: 'mcp', mcp: { name: 'claude-code', createdAt: 0 } }).connected).toBeNull()
    expect(decodeAgentPref({ connected: 'mcp', mcp: { name: 'claude-code', createdAt: '100' } }).connected).toBeNull()
    expect(decodeAgentPref({ connected: 'mcp' }).connected).toBeNull()
    expect(decodeAgentPref({ connected: 'gpt', mcp: { name: 'claude-code', createdAt: 100 } })).toEqual(DEFAULT_AGENT)
  })

  it('客户端：没连是 null，同一个地址总是同一个对象', () => {
    expect(agentClient(DEFAULT_AGENT)).toBeNull()
    const a = agentClient({ connected: 'openalice', url: 'http://127.0.0.1:47331', credential: null })
    expect(a).not.toBeNull()
    expect(agentClient({ connected: 'openalice', url: 'http://127.0.0.1:47331', credential: null })).toBe(a)
    expect(agentClient({ connected: 'sim', url: '', credential: null })).toBe(
      agentClient({ connected: 'sim', url: 'x', credential: null }),
    )
  })

  it('MCP 客户端：同收件人同对象，换收件人（或换发放时刻）是新对象，没收件人是 null', () => {
    const first = { connected: 'mcp' as const, url: '', credential: null, mcp: { name: 'claude-code', createdAt: 100 } }
    const again = agentClient({ ...first })
    expect(again).not.toBeNull()
    expect(agentClient({ ...first })).toBe(again)
    expect(agentClient({ ...first, mcp: { name: 'claude-code', createdAt: 200 } })).not.toBe(again)
    expect(agentClient({ ...first, mcp: { name: 'codex', createdAt: 100 } })).not.toBe(again)
    expect(again?.id).toBe('mcp:claude-code@100')
    expect(agentClient({ connected: 'mcp', url: '', credential: null })).toBeNull()
    // 别的后端不受收件人影响：切走再切回来，同收件人还是同一个对象。
    expect(agentClient(first)).toBe(again)
  })
})
