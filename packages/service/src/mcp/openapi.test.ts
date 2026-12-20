// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { Validator } from '@seriousme/openapi-schema-validator'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createPageCallsService } from '../page-calls/queue.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { MCP_ROUTES, openApiDocument, type RouteSpec } from './openapi.ts'
import { createMcpService } from './service.ts'

// MCP 开放面的契约（#2778，TSP O05）：开放面过滤的金样例、契约快照（golden/openapi.snapshot.json）、用 OpenAPI 校验器验合法、
// 真服务上 /openapi.json 的关与内容、表里每条开放面在真服务上都分派得到（表与实现不漂）。
// 改了接口（表里的路径、方法、回答、组件）不更新快照就红：确认改动是有意的，跑 `pnpm exec vp test run src/mcp/openapi.test.ts -u` 更新快照并一起提交。

const golden = JSON.parse(readFileSync(new URL('./golden/openapi-surface.golden.json', import.meta.url), 'utf8')) as {
  routes: RouteSpec[]
  expectPaths: Record<string, string[]>
  expectOpenSurface: Record<string, string[]>
}

/** 快照用的工具表：两个工具，形状同页面交来的（src/agent/builtin-tools.ts：参数是 { args: [...] }）。 */
const TOOLS = [
  {
    name: 'describe',
    description: 'Describe the current workspace.',
    inputSchema: { type: 'object', properties: { args: { type: 'array', maxItems: 0 } }, required: ['args'] },
  },
  {
    name: 'alerts_list',
    description: 'List price alerts.',
    inputSchema: {
      type: 'object',
      properties: { args: { type: 'array', prefixItems: [{ type: 'string', description: 'symbol' }] } },
    },
  },
]

const methodsByPath = (document: Record<string, any>) =>
  Object.fromEntries(
    Object.entries(document.paths as Record<string, object>).map(([path, item]) => [path, Object.keys(item)]),
  )

const ORIGIN = 'http://127.0.0.1:5173'
const running: Service[] = []
afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
})

describe('MCP 开放面的契约（#2778）', () => {
  it('开放面过滤（金样例）：只留 surface 为 open 的', () => {
    expect(methodsByPath(openApiDocument({ routes: golden.routes, tools: null, version: '0', port: 1 }))).toEqual(
      golden.expectPaths,
    )
    expect(methodsByPath(openApiDocument({ tools: null, version: '0', port: 1 }))).toEqual(golden.expectOpenSurface)
  })

  it('契约快照：改了接口不更新快照就红', async () => {
    const document = openApiDocument({ tools: TOOLS, version: '0.0.0-snapshot', port: 7731 })
    await expect(`${JSON.stringify(document, null, 2)}\n`).toMatchFileSnapshot('./golden/openapi.snapshot.json')
  })

  it('是合法的 OpenAPI 3.1（有工具表、没交过工具表都是）', async () => {
    for (const tools of [TOOLS, null]) {
      const validator = new Validator()
      const result = await validator.validate(openApiDocument({ tools, version: '1.0.0', port: 7731 }))
      expect(result.errors ?? null).toBeNull()
      expect(result.valid).toBe(true)
      expect(validator.version).toBe('3.1')
    }
  })

  it('真服务：GET /openapi.json 同 /mcp 的关；内容是这个范围里页面交来的工具表，没有管理接口', async () => {
    const token = generateToken()
    const mcp = createMcpService({ pageCalls: createPageCallsService() })
    const service = createService({ token, allowedOrigins: [ORIGIN], version: '9.9.9', mcp })
    running.push(service)
    const port = await service.listen(0)
    const ui = (method: string, path: string, body?: unknown) =>
      send({
        port,
        path,
        method,
        headers: { ...goodHeaders(port, ORIGIN, token), 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    expect((await ui('PUT', '/mcp/tools', { tools: TOOLS })).status).toBe(200)
    const mcpToken = JSON.parse((await ui('POST', '/mcp/tokens', { name: 'claude-code' })).body).token as string
    const get = (headers: Record<string, string>, method = 'GET') =>
      send({ port, path: '/openapi.json', method, headers: { host: `127.0.0.1:${port}`, ...headers } })
    expect((await get({})).status).toBe(401)
    expect((await get({ authorization: `Bearer ${token}` })).status).toBe(401)
    expect((await get({ authorization: `Bearer ${mcpToken}`, origin: ORIGIN })).status).toBe(403)
    expect((await get({ authorization: `Bearer ${mcpToken}` }, 'POST')).status).toBe(405)
    const reply = await get({ authorization: `Bearer ${mcpToken}` })
    expect(reply.status).toBe(200)
    const document = JSON.parse(reply.body) as Record<string, any>
    expect(document).toEqual(openApiDocument({ tools: TOOLS, version: '9.9.9', port }))
    expect(Object.keys(document.paths)).not.toContain('/mcp/tokens')
    expect(Object.keys(document.components.schemas)).toEqual(
      expect.arrayContaining(['tool.describe', 'tool.alerts_list']),
    )
  })

  it('表与实现不漂：表里每条开放面在真服务上都分派得到（方法对不是 404 / 405，方法不对 405），管理接口不在开放面上', async () => {
    const token = generateToken()
    const mcp = createMcpService({ pageCalls: createPageCallsService() })
    const service = createService({ token, allowedOrigins: [ORIGIN], version: '9.9.9', mcp })
    running.push(service)
    const port = await service.listen(0)
    const issued = await send({
      port,
      path: '/mcp/tokens',
      method: 'POST',
      headers: { ...goodHeaders(port, ORIGIN, token), 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'probe' }),
    })
    const auth = { host: `127.0.0.1:${port}`, authorization: `Bearer ${JSON.parse(issued.body).token as string}` }
    for (const route of MCP_ROUTES.filter((item) => item.surface === 'open')) {
      const right = await send({
        port,
        path: route.path,
        method: route.method.toUpperCase(),
        headers: { ...auth, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        ...(route.method === 'post' ? { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) } : {}),
      })
      // 开流要票据（这里没给，401），别的都该过关
      expect([200, 401], `${route.method} ${route.path}`).toContain(right.status)
      if (route.auth === 'mcpToken') expect(right.status, `${route.method} ${route.path}`).toBe(200)
      const wrong = await send({
        port,
        path: route.path,
        method: route.method === 'get' ? 'POST' : 'GET',
        headers: auth,
      })
      expect(wrong.status, `${route.path} 方法不对`).toBe(405)
    }
    // 管理接口不走开放面：MCP 令牌碰它是 403（没有 Origin，走原有三关）
    expect((await send({ port, path: '/mcp/tokens', headers: auth })).status).toBe(403)
  })
})
