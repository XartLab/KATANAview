// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createMcpTokensClient, parseTokens } from './mcp-tokens'

// MCP 令牌的客户端（#3049 的限流字段）：列表认每分钟上限与被限记录，缺了按默认补；改上限走 PUT /mcp/tokens/<名字>/limit。

const ENDPOINT = { url: 'http://127.0.0.1:7731', token: 'run-token' }

describe('MCP 令牌的客户端', () => {
  it('parseTokens：带出每分钟上限、被限次数与时刻；服务没给的按默认（120、0、null）补', () => {
    expect(
      parseTokens({
        tokens: [
          { name: 'a', createdAt: 1, lastUsedAt: 2, perMinute: 0, limitedCount: 3, lastLimitedAt: 4 },
          { name: 'b', createdAt: 1 },
          { name: 3 },
        ],
      }),
    ).toEqual([
      { name: 'a', createdAt: 1, lastUsedAt: 2, perMinute: 0, limitedCount: 3, lastLimitedAt: 4 },
      { name: 'b', createdAt: 1, lastUsedAt: null, perMinute: 120, limitedCount: 0, lastLimitedAt: null },
    ])
  })

  it('setLimit：PUT 到 /mcp/tokens/<名字>/limit，带运行 token；成功回改后的这一条，失败或没连上回 null', async () => {
    const seen: { url: string; init?: RequestInit }[] = []
    const client = createMcpTokensClient(
      () => Promise.resolve(ENDPOINT),
      (url, init) => {
        seen.push({ url, ...(init ? { init } : {}) })
        const ok = url.includes('/a%20b/')
        return Promise.resolve(
          new Response(
            JSON.stringify(ok ? { token: { name: 'a b', createdAt: 1, perMinute: 60 } } : { error: 'not_found' }),
            { status: ok ? 200 : 404 },
          ),
        )
      },
    )
    expect(await client.setLimit('a b', 60)).toMatchObject({ name: 'a b', perMinute: 60 })
    expect(seen[0]).toMatchObject({
      url: 'http://127.0.0.1:7731/mcp/tokens/a%20b/limit',
      init: { method: 'PUT', body: '{"perMinute":60}', headers: { Authorization: 'Bearer run-token' } },
    })
    expect(await client.setLimit('nope', 60)).toBeNull()
    expect(await createMcpTokensClient(() => Promise.resolve(null)).setLimit('a', 1)).toBeNull()
  })
})
