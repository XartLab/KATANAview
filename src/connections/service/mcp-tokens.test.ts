// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { isTight, parseTokens, windowMax } from './mcp-tokens'

describe('MCP 令牌列表的解析', () => {
  it('带近一分钟用量（#2778）；用量形状不对或服务不是这一版（没有 usage）记 null，行照样留着', () => {
    const usage = { used: 21, denied: 3, perMinute: 120, burst: 20 }
    expect(
      parseTokens({
        tokens: [
          { name: 'claude-code', createdAt: 1, lastUsedAt: 2, usage, events: ['alert'] },
          { name: 'codex', createdAt: 1, lastUsedAt: null },
          { name: 'bad', createdAt: 1, lastUsedAt: null, usage: { ...usage, perMinute: 0 } },
          { name: 'worse', createdAt: 1, lastUsedAt: null, usage: { ...usage, used: -1 } },
          { createdAt: 1 },
        ],
      }),
    ).toEqual([
      { name: 'claude-code', createdAt: 1, lastUsedAt: 2, usage, events: ['alert'] },
      { name: 'codex', createdAt: 1, lastUsedAt: null, usage: null, events: null },
      { name: 'bad', createdAt: 1, lastUsedAt: null, usage: null, events: null },
      { name: 'worse', createdAt: 1, lastUsedAt: null, usage: null, events: null },
    ])
    expect(parseTokens({})).toBeNull()
  })

  it('用量条的满格是任意 60 秒里最多放行的次数：攒着的突发加一分钟补的', () => {
    expect(windowMax({ used: 0, denied: 0, perMinute: 120, burst: 20 })).toBe(140)
  })

  it('用量到满格八成或有被拒的才变警示色', () => {
    const usage = { used: 111, denied: 0, perMinute: 120, burst: 20 }
    expect(isTight(usage)).toBe(false)
    expect(isTight({ ...usage, used: 112 })).toBe(true)
    expect(isTight({ ...usage, used: 3, denied: 1 })).toBe(true)
  })
})
