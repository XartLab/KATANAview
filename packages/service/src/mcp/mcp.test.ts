// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createPageCallsService } from '../page-calls/queue.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { NO_TOOLS_YET, NO_WINDOW } from './route.ts'
import { createMcpService, type McpTuning } from './service.ts'
import { createTokenStore, MAX_TOKENS } from './tokens.ts'

// 本机服务的 MCP（#451，决策记录 0060）：令牌的发放与存盘、/mcp 的三关、用官方 SDK 的 Client 真连 /mcp，
// 工具调用经页面待执行队列到一个模拟的页面轮询者（身份 cli:<令牌名>），没页面立刻回「没有打开的窗口」，超时回「没有在 N 秒内答复」。

const ORIGIN = 'http://127.0.0.1:5173'
const TOOLS = [
  {
    name: 'describe',
    description: 'describe the workspace',
    inputSchema: { type: 'object', properties: { args: { type: 'array' } } },
  },
  {
    name: 'addPanel',
    description: 'add a panel',
    inputSchema: { type: 'object', properties: { args: { type: 'array' } } },
  },
]

const dirs: string[] = []
const running: Service[] = []
afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function boot(options: { dataDir?: string; tuning?: McpTuning } = {}) {
  const token = generateToken()
  const pageCalls = createPageCallsService()
  const mcp = createMcpService({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    pageCalls,
    tuning: options.tuning,
  })
  const service = createService({ token, allowedOrigins: [ORIGIN], version: '9.9.9', pageCalls, mcp })
  running.push(service)
  const port = await service.listen(0)
  /** 界面那头：带运行 token 与 Origin。 */
  const ui = async (method: string, path: string, body?: unknown, who = token) => {
    const reply = await send({
      port,
      path,
      method,
      headers: {
        ...goodHeaders(port, ORIGIN, who),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return {
      status: reply.status,
      headers: reply.headers,
      body: JSON.parse(reply.body || 'null') as Record<string, any>,
    }
  }
  /** Agent 那头：没有 Origin，Bearer 是 MCP 令牌。 */
  const raw = (method: string, headers: Record<string, string>, body?: unknown) =>
    send({
      port,
      path: '/mcp',
      method,
      headers: {
        host: `127.0.0.1:${port}`,
        accept: 'application/json, text/event-stream',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const client = async (mcpToken: string) => {
    const client = new Client({ name: 'test-agent', version: '1' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${mcpToken}` } },
      }),
    )
    return client
  }
  const issue = async (name: string) => (await ui('POST', '/mcp/tokens', { name })).body.token as string
  return { token, port, pageCalls, mcp, ui, raw, client, issue }
}

/** 模拟页面：每 5 毫秒来取一次，把取到的调用交给 answer，结果交回。返回停掉它的函数。 */
function fakePage(
  ui: Awaited<ReturnType<typeof boot>>['ui'],
  answer: (call: Record<string, any>) => { text: string; isError: boolean },
  seen: Record<string, any>[] = [],
) {
  let live = true
  void (async () => {
    while (live) {
      const { body } = await ui('GET', '/page-calls')
      for (const call of (body.calls ?? []) as Record<string, any>[]) {
        seen.push(call)
        await ui('POST', `/page-calls/${call.callId}/result`, answer(call))
      }
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  })()
  return () => {
    live = false
  }
}

describe('令牌存储', () => {
  it('名字规则、32 字节随机、同名重发即换新、上限、作废', () => {
    const store = createTokenStore()
    expect(store.issue('Bad Name')).toEqual({ ok: false, reason: 'name' })
    expect(store.issue('')).toEqual({ ok: false, reason: 'name' })
    expect(store.issue('x'.repeat(65))).toEqual({ ok: false, reason: 'name' })
    const first = store.issue('claude-code')
    expect(first.ok && Buffer.from(first.token, 'base64url').length).toBe(32)
    expect(store.resolve((first as { token: string }).token)).toEqual({ name: 'claude-code' })
    const again = store.issue('claude-code')
    expect(store.list()).toHaveLength(1)
    // 同名换新：旧的立即作废
    expect(store.resolve((first as { token: string }).token)).toBeNull()
    expect(store.resolve((again as { token: string }).token)).toEqual({ name: 'claude-code' })
    expect(store.resolve('')).toBeNull()
    expect(store.resolve('nope')).toBeNull()
    for (let at = 0; at < MAX_TOKENS - 1; at += 1) expect(store.issue(`a-${at}`).ok).toBe(true)
    expect(store.issue('one-more')).toEqual({ ok: false, reason: 'too_many' })
    // 满了以后同名换新还行
    expect(store.issue('claude-code').ok).toBe(true)
    expect(store.revoke('claude-code')).toBe(true)
    expect(store.revoke('claude-code')).toBe(false)
  })

  it('存盘的是 sha256 摘要，文件里没有明文；重启读得回来；最近使用被记下', () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-mcp-'))
    dirs.push(dir)
    const path = join(dir, 'mcp-tokens.json')
    let at = 1000
    const store = createTokenStore({ path, now: () => at })
    const issued = store.issue('codex')
    const token = (issued as { token: string }).token
    const text = readFileSync(path, 'utf8')
    expect(text).not.toContain(token)
    expect(text).toMatch(/"hash": "[0-9a-f]{64}"/)
    at = 5000
    expect(store.resolve(token)).toEqual({ name: 'codex' })
    expect(store.list()).toEqual([{ name: 'codex', createdAt: 1000, lastUsedAt: 5000 }])
    const reopened = createTokenStore({ path })
    expect(reopened.resolve(token)).toEqual({ name: 'codex' })
    expect(reopened.list()[0]).toMatchObject({ name: 'codex', createdAt: 1000 })
    // 文件坏了：从空开始，不抛
    writeFileSync(path, '{not json')
    expect(createTokenStore({ path }).list()).toEqual([])
  })
})

describe('令牌与工具说明的接口', () => {
  it('发放 → 列表（没有明文）→ 作废；只给 ui，要运行 token 与 Origin', async () => {
    const { ui, port } = await boot()
    expect((await ui('GET', '/mcp/tokens')).body).toEqual({ tokens: [] })
    const made = await ui('POST', '/mcp/tokens', { name: 'claude-code' })
    expect(made.status).toBe(200)
    expect(made.body).toMatchObject({ name: 'claude-code', url: `http://127.0.0.1:${port}/mcp` })
    expect(typeof made.body.token).toBe('string')
    const listed = await ui('GET', '/mcp/tokens')
    expect(listed.body.tokens).toEqual([{ name: 'claude-code', createdAt: expect.any(Number), lastUsedAt: null }])
    expect(JSON.stringify(listed.body)).not.toContain(made.body.token)
    expect((await ui('POST', '/mcp/tokens', { name: 'Bad Name' })).body).toEqual({ error: 'invalid_name' })
    expect((await ui('DELETE', '/mcp/tokens/nope')).status).toBe(404)
    expect((await ui('DELETE', '/mcp/tokens/claude-code')).status).toBe(200)
    expect((await ui('GET', '/mcp/tokens')).body).toEqual({ tokens: [] })
    // 没有 token、错的 token：401；没有 Origin：403（走原有三关）
    expect((await ui('GET', '/mcp/tokens', undefined, 'wrong')).status).toBe(401)
    const noOrigin = await send({
      port,
      path: '/mcp/tokens',
      headers: { host: `127.0.0.1:${port}`, authorization: 'x' },
    })
    expect(noOrigin.status).toBe(403)
  })

  it('工具说明：PUT 存下、形状不对 400；不是令牌能碰的接口（MCP 令牌调 /mcp/tools 是 401）', async () => {
    const { ui, issue } = await boot()
    const mcpToken = await issue('a')
    expect((await ui('PUT', '/mcp/tools', { tools: TOOLS })).body).toEqual({ ok: true })
    expect(
      (await ui('PUT', '/mcp/tools', { tools: [{ name: 'bad name', description: '', inputSchema: {} }] })).status,
    ).toBe(400)
    expect((await ui('PUT', '/mcp/tools', { tools: 'x' })).status).toBe(400)
    expect((await ui('PUT', '/mcp/tools', { tools: TOOLS }, mcpToken)).status).toBe(401)
  })

  it('有数据目录：令牌与工具说明重启后还在（mcp-tokens.json、mcp-tools.json）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-mcp-'))
    dirs.push(dir)
    const first = await boot({ dataDir: dir })
    const mcpToken = await first.issue('claude-code')
    await first.ui('PUT', '/mcp/tools', { tools: TOOLS })
    await running.splice(0)[0]!.close()
    const second = await boot({ dataDir: dir })
    const c = await second.client(mcpToken)
    expect((await c.listTools()).tools.map((tool) => tool.name)).toEqual(['describe', 'addPanel'])
    await c.close()
  })
})

describe('POST /mcp 的三关', () => {
  it('Host 不对 403；有 Origin 一律 403 且不带 CORS 头（连预检也是）', async () => {
    const { raw, issue, port } = await boot()
    const mcpToken = await issue('claude-code')
    const auth = { authorization: `Bearer ${mcpToken}` }
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
    expect((await raw('POST', { ...auth, host: `evil.example:${port}` }, body)).status).toBe(403)
    const withOrigin = await raw('POST', { ...auth, origin: ORIGIN }, body)
    expect(withOrigin.status).toBe(403)
    expect(Object.keys(withOrigin.headers).filter((name) => name.startsWith('access-control'))).toEqual([])
    const preflight = await raw('OPTIONS', { origin: ORIGIN, 'access-control-request-method': 'POST' })
    expect(preflight.status).toBe(403)
    expect(Object.keys(preflight.headers).filter((name) => name.startsWith('access-control'))).toEqual([])
    // 令牌对了、Origin 是 null 之类的怪值也一样拒
    expect((await raw('POST', { ...auth, origin: 'null' }, body)).status).toBe(403)
    expect((await raw('POST', auth, body)).status).toBe(200)
  })

  it('没令牌、错令牌、运行 token、测试车道 token 都是 401；作废后同一个令牌 401', async () => {
    const { raw, issue, ui, token } = await boot()
    const mcpToken = await issue('claude-code')
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
    expect((await raw('POST', {}, body)).status).toBe(401)
    expect((await raw('POST', { authorization: 'Bearer nope' }, body)).status).toBe(401)
    expect((await raw('POST', { authorization: 'Basic abc' }, body)).status).toBe(401)
    // 运行 token 不认
    expect((await raw('POST', { authorization: `Bearer ${token}` }, body)).status).toBe(401)
    expect((await raw('POST', { authorization: `Bearer ${mcpToken}` }, body)).status).toBe(200)
    expect((await ui('DELETE', '/mcp/tokens/claude-code')).status).toBe(200)
    const revoked = await raw('POST', { authorization: `Bearer ${mcpToken}` }, body)
    expect(revoked.status).toBe(401)
    expect(Object.keys(revoked.headers).filter((name) => name.startsWith('access-control'))).toEqual([])
  })

  it('GET、DELETE 回 405', async () => {
    const { raw, issue } = await boot()
    const auth = { authorization: `Bearer ${await issue('claude-code')}` }
    expect((await raw('GET', auth)).status).toBe(405)
    expect((await raw('DELETE', auth)).status).toBe(405)
  })
})

describe('用 SDK 的 Client 真连 /mcp', () => {
  it('tools/list 回页面交来的说明；从没交过回空表，instructions 写原因', async () => {
    const { client, issue, ui } = await boot()
    const mcpToken = await issue('claude-code')
    const empty = await client(mcpToken)
    expect(await empty.listTools()).toMatchObject({ tools: [] })
    expect(empty.getInstructions()).toBe(NO_TOOLS_YET)
    expect(empty.getServerVersion()).toMatchObject({ name: 'katana-console', version: '9.9.9' })
    await empty.close()
    await ui('PUT', '/mcp/tools', { tools: TOOLS })
    const c = await client(mcpToken)
    const listed = await c.listTools()
    expect(listed.tools.map((tool) => tool.name)).toEqual(['describe', 'addPanel'])
    expect(listed.tools[0]).toMatchObject({ description: 'describe the workspace', inputSchema: { type: 'object' } })
    expect(c.getInstructions()).toContain('cli:claude-code')
    await c.close()
  })

  it('tools/call 经页面队列到页面轮询者：身份是 cli:<令牌名>、不是无人值守，结果原样回来', async () => {
    const { client, issue, ui } = await boot()
    const mcpToken = await issue('claude-code')
    await ui('PUT', '/mcp/tools', { tools: TOOLS })
    const seen: Record<string, any>[] = []
    const stop = fakePage(
      ui,
      (call) => ({ text: JSON.stringify({ echoed: call.arguments }), isError: call.name === 'addPanel' }),
      seen,
    )
    const c = await client(mcpToken)
    // 页面先来取过一次才算窗口开着
    await new Promise((resolve) => setTimeout(resolve, 30))
    const read = await c.callTool({ name: 'describe', arguments: { args: ['x'] } })
    expect(read).toMatchObject({ isError: false, content: [{ type: 'text', text: '{"echoed":{"args":["x"]}}' }] })
    expect(seen[0]).toMatchObject({
      identity: { kind: 'cli', name: 'claude-code' },
      name: 'describe',
      arguments: { args: ['x'] },
      unattended: false,
    })
    // 页面报的错原样回成 isError
    const failed = await c.callTool({ name: 'addPanel', arguments: { args: ['chart'] } })
    expect(failed.isError).toBe(true)
    // 工具表里没有的名字：不进队列
    const unknown = await c.callTool({ name: 'nope', arguments: {} })
    expect(unknown).toMatchObject({ isError: true, content: [{ text: 'unknown tool: nope' }] })
    expect(seen).toHaveLength(2)
    stop()
    await c.close()
  })

  it('没页面在取：立刻回「没有打开的窗口」，不排队', async () => {
    const { client, issue, ui, pageCalls } = await boot()
    const mcpToken = await issue('claude-code')
    await ui('PUT', '/mcp/tools', { tools: TOOLS })
    const c = await client(mcpToken)
    const began = Date.now()
    const result = await c.callTool({ name: 'describe', arguments: {} })
    expect(result).toMatchObject({ isError: true, content: [{ text: NO_WINDOW }] })
    expect(Date.now() - began).toBeLessThan(1000)
    expect(pageCalls.of('main').size()).toBe(0)
    await c.close()
  })

  it('页面来过但超过窗口时间没再来：也算没开着', async () => {
    const { client, issue, ui } = await boot({ tuning: { windowMs: 40 } })
    const mcpToken = await issue('claude-code')
    await ui('PUT', '/mcp/tools', { tools: TOOLS })
    await ui('GET', '/page-calls')
    await new Promise((resolve) => setTimeout(resolve, 120))
    const c = await client(mcpToken)
    expect(await c.callTool({ name: 'describe', arguments: {} })).toMatchObject({
      isError: true,
      content: [{ text: NO_WINDOW }],
    })
    await c.close()
  })

  it('窗口开着但没交回：到点回「没有在 N 秒内答复」（时限可调，这里压成 1 秒）', async () => {
    const { client, issue, ui, pageCalls } = await boot({ tuning: { replyMs: 1000 } })
    const mcpToken = await issue('claude-code')
    await ui('PUT', '/mcp/tools', { tools: TOOLS })
    await ui('GET', '/page-calls')
    const c = await client(mcpToken)
    const result = await c.callTool({ name: 'describe', arguments: {} })
    expect(result).toMatchObject({
      isError: true,
      content: [{ text: "KATANA's window did not answer within 1 seconds" }],
    })
    expect(pageCalls.of('main').size()).toBe(0)
    await c.close()
  })

  it('Agent 断开：等着的调用从队列里拿掉', async () => {
    const { client, issue, ui, pageCalls } = await boot()
    const mcpToken = await issue('claude-code')
    await ui('PUT', '/mcp/tools', { tools: TOOLS })
    await ui('GET', '/page-calls')
    const c = await client(mcpToken)
    const pending = c.callTool({ name: 'describe', arguments: {} }).catch(() => null)
    for (let waited = 0; pageCalls.of('main').size() === 0 && waited < 2000; waited += 10)
      await new Promise((resolve) => setTimeout(resolve, 10))
    expect(pageCalls.of('main').size()).toBe(1)
    await c.close()
    await pending
    for (let waited = 0; pageCalls.of('main').size() > 0 && waited < 2000; waited += 10)
      await new Promise((resolve) => setTimeout(resolve, 10))
    expect(pageCalls.of('main').size()).toBe(0)
  })
})
