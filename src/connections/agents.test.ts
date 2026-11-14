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

  it('客户端：没连是 null，同一个地址总是同一个对象', () => {
    expect(agentClient(DEFAULT_AGENT)).toBeNull()
    const a = agentClient({ connected: 'openalice', url: 'http://127.0.0.1:47331', credential: null })
    expect(a).not.toBeNull()
    expect(agentClient({ connected: 'openalice', url: 'http://127.0.0.1:47331', credential: null })).toBe(a)
    expect(agentClient({ connected: 'sim', url: '', credential: null })).toBe(
      agentClient({ connected: 'sim', url: 'x', credential: null }),
    )
  })
})
