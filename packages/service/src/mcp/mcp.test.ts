// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createPageCallsService } from '../page-calls/queue.ts'
import { createLanes } from '../dev/lanes.ts'
import { simAdapter } from '../dev/sim-source.ts'
import { createService, type Service } from '../server.ts'
import { createScope, systemClock } from '../sources.ts'
import { goodHeaders, send } from '../test-support.ts'
import { MAX_WAITING_CALLS, NO_TOOLS_YET, NO_WINDOW, QUEUE_FULL } from './mcp-server.ts'
import { RATE_LIMITED_CODE } from './route.ts'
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
  const client = async (mcpToken: string, legacy = false) => {
    const client = new Client(
      { name: 'test-agent', version: '1' },
      { versionNegotiation: { mode: legacy ? 'legacy' : 'auto' } },
    )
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

it('2026-07-28 可直接发现服务，无须会话；请求头与正文必须一致', async () => {
  const { issue, raw } = await boot()
  const version = '2026-07-28'
  const headers = {
    authorization: `Bearer ${await issue('desk')}`,
    'mcp-protocol-version': version,
    'mcp-method': 'server/discover',
  }
  const body = {
    jsonrpc: '2.0',
    id: 'discover',
    method: 'server/discover',
    params: {
      _meta: { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {} },
    },
  }
  const reply = await raw('POST', headers, body)
  expect(reply.status).toBe(200)
  expect(reply.headers['mcp-session-id']).toBeUndefined()
  expect(JSON.parse(reply.body)).toMatchObject({
    id: 'discover',
    result: {
      resultType: 'complete',
      supportedVersions: [version],
      capabilities: { tools: {}, resources: { subscribe: true } },
      cacheScope: 'private',
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'katana-console', version: '9.9.9' } },
    },
  })
  const mismatch = await raw('POST', { ...headers, 'mcp-method': 'tools/list' }, body)
  expect(mismatch.status).toBe(400)
  expect(JSON.parse(mismatch.body)).toMatchObject({ id: 'discover', error: { code: -32020 } })
  const noMeta = await raw('POST', headers, { ...body, params: {} })
  expect(noMeta.status).toBe(400)
  expect(JSON.parse(noMeta.body)).toMatchObject({ error: { code: -32602 } })
  const read = await raw(
    'POST',
    { ...headers, 'mcp-method': 'resources/read', 'mcp-name': 'katana-chat://inbox/other' },
    { ...body, method: 'resources/read', params: { ...body.params, uri: 'katana-chat://inbox/desk' } },
  )
  expect(read.status).toBe(400)
  expect(JSON.parse(read.body)).toMatchObject({ error: { code: -32020 } })
})

const ADMIN = generateToken()

/** 带测试车道的服务：车道各有自己的 token（ui）与 agentToken（agent 角色），令牌与队列按车道分。 */
async function bootLanes() {
  const adapters = [simAdapter()]
  const pageCalls = createPageCallsService()
  const mcp = createMcpService({ pageCalls })
  const lanes = createLanes({
    adapters,
    main: createScope(adapters, systemClock),
    adminToken: ADMIN,
    pageCalls,
    mcp,
  })
  const token = generateToken()
  const service = createService({
    token,
    allowedOrigins: [ORIGIN],
    version: '9.9.9',
    hub: lanes,
    dev: lanes,
    pageCalls,
    mcp,
  })
  running.push(service)
  const port = await service.listen(0)
  const as = async (who: string, method: string, path: string, body?: unknown) => {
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
    return { status: reply.status, body: JSON.parse(reply.body || 'null') as Record<string, any> }
  }
  const newLane = async () => {
    const reply = await send({
      port,
      path: '/__test/lanes',
      method: 'POST',
      headers: {
        host: `127.0.0.1:${port}`,
        authorization: `Bearer ${ADMIN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ now: Date.UTC(2026, 9, 6) }),
    })
    return JSON.parse(reply.body) as { lane: string; token: string; agentToken: string }
  }
  const raw = (headers: Record<string, string>, body: unknown) =>
    send({
      port,
      path: '/mcp',
      method: 'POST',
      headers: {
        host: `127.0.0.1:${port}`,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    })
  return { token, port, pageCalls, as, newLane, raw }
}

/** 模拟页面：每 5 毫秒来取一次，把取到的调用交给 answer，结果交回。返回停掉它的函数。 */
function fakePage(
  ui: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: Record<string, any> }>,
  answer: (call: Record<string, any>) => { text: string; isError: boolean },
  seen: Record<string, any>[] = [],
) {
  let live = true
  // 停的时候服务可能已经在关：在飞的请求被重置（ECONNRESET），这里接住，不留没人接的 rejection（PR #2301 审查）。
  const loop = (async () => {
    while (live) {
      const { body } = await ui('GET', '/page-calls')
      for (const call of (body.calls ?? []) as Record<string, any>[]) {
        // 同真页面：执行前先 begin，服务说没了（超时、取消）就跳过
        if ((await ui('POST', `/page-calls/${call.callId}/begin`, {})).status !== 200) continue
        seen.push(call)
        await ui('POST', `/page-calls/${call.callId}/result`, answer(call))
      }
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  })().catch((error: unknown) => {
    if (live) throw error
  })
  return () => {
    live = false
    return loop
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
    expect(store.list()).toEqual([
      { name: 'codex', createdAt: 1000, lastUsedAt: 5000, perMinute: 120, limitedCount: 0, lastLimitedAt: null },
    ])
    const reopened = createTokenStore({ path })
    expect(reopened.resolve(token)).toEqual({ name: 'codex' })
    expect(reopened.list()[0]).toMatchObject({ name: 'codex', createdAt: 1000 })
    // 文件坏了：从空开始，不抛
    writeFileSync(path, '{not json')
    expect(createTokenStore({ path }).list()).toEqual([])
  })

  it('存档格式 version 2（加了每分钟上限与被限记录）：旧的 version 1 不迁移，从空开始（不保留兼容层）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-mcp-'))
    dirs.push(dir)
    const path = join(dir, 'mcp-tokens.json')
    const old = { name: 'codex', hash: 'a'.repeat(64), createdAt: 1, lastUsedAt: null }
    writeFileSync(path, JSON.stringify({ version: 1, tokens: [old] }))
    expect(createTokenStore({ path }).list()).toEqual([])
    // 上限、被限次数与时刻随令牌存盘，重启读得回来
    let at = 1000
    const store = createTokenStore({ path, now: () => at })
    store.issue('codex')
    expect(store.setLimit('codex', 1)).toMatchObject({ perMinute: 1 })
    expect(store.admit('codex')).toMatchObject({ allowed: true })
    at = 2000
    expect(store.admit('codex')).toMatchObject({ allowed: false, retryAfterSec: 59 })
    expect(JSON.parse(readFileSync(path, 'utf8')).version).toBe(2)
    expect(createTokenStore({ path }).list()[0]).toMatchObject({ perMinute: 1, limitedCount: 1, lastLimitedAt: 2000 })
  })

  it('改上限时先按旧上限结算（#3050 审查）：120 的上限同一刻用掉 100，过 30 秒改成 200，下一次剩 159 而不是 199', () => {
    let at = 1_000_000
    const store = createTokenStore({ now: () => at })
    store.issue('a')
    for (let i = 0; i < 100; i++) store.admit('a')
    at += 30_000
    store.setLimit('a', 200)
    // 30 秒按 120 / 分钟回了 60 次：剩 80，已用 40；新容量 200 - 40 = 160，这次用掉 1
    expect(store.admit('a')).toMatchObject({ allowed: true, remaining: 159 })
  })

  it('持续被限时被限记录照样每分钟落一次盘（#3050 审查）：每秒一次、上限 1，三分钟后文件里不止 1 次', () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-mcp-'))
    dirs.push(dir)
    const path = join(dir, 'mcp-tokens.json')
    let at = 1_000_000
    const store = createTokenStore({ path, now: () => at })
    store.issue('a')
    store.setLimit('a', 1)
    for (let i = 0; i < 180; i++) {
      store.admit('a')
      at += 1000
    }
    const memory = store.list()[0]!.limitedCount
    const saved = createTokenStore({ path }).list()[0]!.limitedCount
    // 落盘最多每分钟一次：文件里落后内存不超过一分钟的量（60 次）
    expect(memory - saved).toBeLessThanOrEqual(60)
  })

  it('改上限：不合法（负数、小数、超过 10000、不是数）不改；没有这个令牌回 null；换新令牌上限照旧、被限记录清零', () => {
    let at = 0
    const store = createTokenStore({ now: () => at })
    store.issue('a')
    for (const bad of [-1, 1.5, 10_001, Number.NaN]) expect(store.setLimit('a', bad)).toBe('invalid')
    expect(store.setLimit('nope', 5)).toBeNull()
    expect(store.admit('nope')).toBeNull()
    expect(store.setLimit('a', 1)).toMatchObject({ perMinute: 1 })
    store.admit('a')
    at = 10
    store.admit('a')
    expect(store.list()[0]).toMatchObject({ limitedCount: 1, lastLimitedAt: 10 })
    store.issue('a')
    expect(store.list()[0]).toMatchObject({ perMinute: 1, limitedCount: 0, lastLimitedAt: null })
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
    expect(listed.body.tokens).toEqual([
      {
        name: 'claude-code',
        createdAt: expect.any(Number),
        lastUsedAt: null,
        perMinute: 120,
        limitedCount: 0,
        lastLimitedAt: null,
      },
    ])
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
    expect((await c.listTools()).tools.map((tool) => tool.name)).toEqual(['describe', 'addPanel', 'chat_reply'])
    await c.close()
  })
})

describe('角色与车道', () => {
  it('非 ui 角色（车道的 agent 凭据）碰 /mcp/tokens、/mcp/tools、/page-calls 都是 403，令牌与队列没有被动过', async () => {
    const { as, newLane, pageCalls } = await bootLanes()
    const lane = await newLane()
    for (const [method, path, body] of [
      ['GET', '/mcp/tokens'],
      ['POST', '/mcp/tokens', { name: 'x' }],
      ['DELETE', '/mcp/tokens/x'],
      ['PUT', '/mcp/tools', { tools: TOOLS }],
      ['GET', '/page-calls'],
      ['POST', '/page-calls/abc/begin', {}],
      ['POST', '/page-calls/abc/result', { text: 't', isError: false }],
    ] as const)
      expect((await as(lane.agentToken, method, path, body)).status, `${method} ${path}`).toBe(403)
    expect((await as(lane.token, 'GET', '/mcp/tokens')).body).toEqual({ tokens: [] })
    expect(pageCalls.of(lane.lane).size()).toBe(0)
  })

  it('车道的 token 与运行 token 不是 MCP 令牌：/mcp 都是 401', async () => {
    const { raw, newLane, token } = await bootLanes()
    const lane = await newLane()
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
    expect((await raw({ authorization: `Bearer ${lane.token}` }, body)).status).toBe(401)
    expect((await raw({ authorization: `Bearer ${lane.agentToken}` }, body)).status).toBe(401)
    expect((await raw({ authorization: `Bearer ${token}` }, body)).status).toBe(401)
  })

  it('车道隔离：车道发的令牌只进车道的队列与工具表；main 的令牌碰不到车道，车道的页面也取不到 main 的调用', async () => {
    const { as, newLane, raw, pageCalls, token, port } = await bootLanes()
    const lane = await newLane()
    const laneToken = (await as(lane.token, 'POST', '/mcp/tokens', { name: 'in-lane' })).body.token as string
    const mainToken = (await as(token, 'POST', '/mcp/tokens', { name: 'in-main' })).body.token as string
    // 令牌表各自一份
    expect((await as(lane.token, 'GET', '/mcp/tokens')).body.tokens.map((t: any) => t.name)).toEqual(['in-lane'])
    expect((await as(token, 'GET', '/mcp/tokens')).body.tokens.map((t: any) => t.name)).toEqual(['in-main'])
    // 工具表各自一份：只有车道交了说明
    await as(lane.token, 'PUT', '/mcp/tools', { tools: TOOLS })
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
    const toolNames = async (who: string) =>
      JSON.parse((await raw({ authorization: `Bearer ${who}` }, list)).body).result.tools.map((t: any) => t.name)
    expect(await toolNames(laneToken)).toEqual(['describe', 'addPanel', 'chat_reply'])
    expect(await toolNames(mainToken)).toEqual(['chat_reply'])
    // 车道页面在取：车道令牌的调用在车道里被答；main 没有页面，main 令牌的调用立刻是「没有窗口」
    await as(token, 'PUT', '/mcp/tools', { tools: TOOLS })
    const seen: Record<string, any>[] = []
    const stop = fakePage(
      (method, path, body) => as(lane.token, method, path, body),
      (call) => ({ text: `lane saw ${call.identity.name}`, isError: false }),
      seen,
    )
    const connect = async (who: string) => {
      const c = new Client({ name: 'x', version: '1' }, { versionNegotiation: { mode: 'auto' } })
      await c.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
          requestInit: { headers: { authorization: `Bearer ${who}` } },
        }),
      )
      return c
    }
    await new Promise((resolve) => setTimeout(resolve, 30))
    const inLane = await connect(laneToken)
    expect(await inLane.callTool({ name: 'describe', arguments: {} })).toMatchObject({
      isError: false,
      content: [{ text: 'lane saw in-lane' }],
    })
    const inMain = await connect(mainToken)
    expect(await inMain.callTool({ name: 'describe', arguments: {} })).toMatchObject({
      isError: true,
      content: [{ text: NO_WINDOW }],
    })
    expect(seen.map((call) => call.identity.name)).toEqual(['in-lane'])
    expect(pageCalls.of('main').size()).toBe(0)
    await stop()
    await inLane.close()
    await inMain.close()
  })
})

describe('页面待执行队列的 begin', () => {
  it('POST /page-calls/<id>/begin：在队列里的调用 200 一次；没有的、已超时的 404', async () => {
    const { ui, pageCalls } = await boot()
    const queue = pageCalls.of('main')
    const call = queue.enqueue(
      { identity: { kind: 'cli', name: 'a' }, name: 'describe', arguments: {}, unattended: false },
      { timeoutMs: 30 },
    )
    expect((await ui('POST', `/page-calls/${call.callId}/begin`, {})).status).toBe(200)
    expect((await ui('POST', `/page-calls/${call.callId}/begin`, {})).status).toBe(404)
    expect((await ui('POST', '/page-calls/nope/begin', {})).status).toBe(404)
    expect((await ui('GET', `/page-calls/${call.callId}/begin`)).status).toBe(405)
    const late = queue.enqueue(
      { identity: { kind: 'cli', name: 'a' }, name: 'describe', arguments: {}, unattended: false },
      { timeoutMs: 20 },
    )
    await late.result
    expect((await ui('POST', `/page-calls/${late.callId}/begin`, {})).status).toBe(404)
    queue.close()
  })

  it('页面取走了但没来得及 begin、调用已超时：页面跳过，重试的第二次才是唯一一次执行', async () => {
    const { client, issue, ui } = await boot({ tuning: { replyMs: 150 } })
    const mcpToken = await issue('claude-code')
    await ui('PUT', '/mcp/tools', { tools: TOOLS })
    await ui('GET', '/page-calls')
    const c = await client(mcpToken)
    // 第一次：页面把调用取走后不动（卡住），到点调用方收到超时
    const first = c.callTool({ name: 'describe', arguments: {} })
    await new Promise((resolve) => setTimeout(resolve, 40))
    const { body } = await ui('GET', '/page-calls')
    const stale = (body.calls as Record<string, any>[])[0]!
    expect(await first).toMatchObject({ isError: true })
    // 页面这时才想执行：begin 是 404，跳过
    expect((await ui('POST', `/page-calls/${stale.callId}/begin`, {})).status).toBe(404)
    // 调用方重试，页面正常答：只执行一次
    const seen: Record<string, any>[] = []
    const stop = fakePage(ui, () => ({ text: 'done', isError: false }), seen)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(await c.callTool({ name: 'describe', arguments: {} })).toMatchObject({ isError: false })
    expect(seen).toHaveLength(1)
    await stop()
    await c.close()
  })

  it('begin 之后不再超时：慢调用比 replyMs 久也等到页面交回', async () => {
    const { client, issue, ui } = await boot({ tuning: { replyMs: 100 } })
    const mcpToken = await issue('claude-code')
    await ui('PUT', '/mcp/tools', { tools: TOOLS })
    await ui('GET', '/page-calls')
    const c = await client(mcpToken)
    const pending = c.callTool({ name: 'describe', arguments: {} })
    let call: Record<string, any> | undefined
    for (let waited = 0; !call && waited < 2000; waited += 10) {
      call = ((await ui('GET', '/page-calls')).body.calls as Record<string, any>[])[0]
      if (!call) await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect((await ui('POST', `/page-calls/${call!.callId}/begin`, {})).status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 300))
    await ui('POST', `/page-calls/${call!.callId}/result`, { text: 'slow but done', isError: false })
    expect(await pending).toMatchObject({ isError: false, content: [{ text: 'slow but done' }] })
    await c.close()
  })

  // 「功能不在就会失败」：作废不取消的话，begin 过的调用还在等，页面交回仍能送到。
  it('作废令牌：这个 Agent 已开始的调用一起放掉，调用方收到 cancelled，页面再交回是 404（PR #2301 审查）', async () => {
    const { client, issue, ui, pageCalls } = await boot()
    const mcpToken = await issue('claude-code')
    await ui('PUT', '/mcp/tools', { tools: TOOLS })
    await ui('GET', '/page-calls')
    const c = await client(mcpToken)
    const pending = c.callTool({ name: 'addPanel', arguments: {} })
    let call: Record<string, any> | undefined
    for (let waited = 0; !call && waited < 2000; waited += 10) {
      call = ((await ui('GET', '/page-calls')).body.calls as Record<string, any>[])[0]
      if (!call) await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect((await ui('POST', `/page-calls/${call!.callId}/begin`, {})).status).toBe(200)
    expect((await ui('DELETE', '/mcp/tokens/claude-code')).status).toBe(200)
    expect(await pending).toMatchObject({ isError: true, content: [{ text: 'cancelled' }] })
    expect(pageCalls.of('main').size()).toBe(0)
    expect((await ui('POST', `/page-calls/${call!.callId}/result`, { text: 'late', isError: false })).status).toBe(404)
    await c.close()
  })

  // 「功能不在就会失败」：没有上限的话第 MAX_WAITING_CALLS+1 个也排进去，等到超时才回。
  it(`同一范围里已有 ${MAX_WAITING_CALLS} 个调用等着：新的直接回错，不排队（PR #2301 审查）`, async () => {
    const { client, issue, ui, pageCalls } = await boot()
    const mcpToken = await issue('claude-code')
    await ui('PUT', '/mcp/tools', { tools: TOOLS })
    await ui('GET', '/page-calls')
    const queue = pageCalls.of('main')
    for (let index = 0; index < MAX_WAITING_CALLS; index += 1)
      queue.enqueue({ identity: { kind: 'cli', name: 'other' }, name: 'describe', arguments: {}, unattended: false })
    const c = await client(mcpToken)
    expect(await c.callTool({ name: 'describe', arguments: {} })).toMatchObject({
      isError: true,
      content: [{ text: QUEUE_FULL }],
    })
    expect(queue.size()).toBe(MAX_WAITING_CALLS)
    queue.close()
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

  it('GET、DELETE 没会话头回 405：GET 要 SSE 流、DELETE 要终止会话，都得指着一个会话', async () => {
    const { raw, issue } = await boot()
    const auth = { authorization: `Bearer ${await issue('claude-code')}` }
    expect((await raw('GET', auth)).status).toBe(405)
    expect((await raw('DELETE', auth)).status).toBe(405)
    // 带会话头但会话不存在（别人的/乱编的）：404，不让外人指着别人的会话开流
    expect((await raw('GET', { ...auth, 'mcp-session-id': 'someone-elses' })).status).toBe(404)
  })
})

describe('用 SDK 的 Client 真连 /mcp', () => {
  it('tools/list 回页面交来的说明；从没交过回空表，instructions 写原因', async () => {
    const { client, issue, ui } = await boot()
    const mcpToken = await issue('claude-code')
    const empty = await client(mcpToken)
    expect(await empty.listTools()).toMatchObject({ tools: [{ name: 'chat_reply' }] })
    expect(empty.getProtocolEra()).toBe('modern')
    expect(empty.getInstructions()).toBe(NO_TOOLS_YET)
    expect(empty.getServerVersion()).toMatchObject({ name: 'katana-console', version: '9.9.9' })
    await empty.close()
    await ui('PUT', '/mcp/tools', { tools: TOOLS })
    const c = await client(mcpToken)
    const listed = await c.listTools()
    expect(listed.tools.map((tool) => tool.name)).toEqual(['describe', 'addPanel', 'chat_reply'])
    expect(listed.tools[0]).toMatchObject({ description: 'describe the workspace', inputSchema: { type: 'object' } })
    expect(c.getInstructions()).toContain('cli:claude-code')
    // 外部 Agent 也照同一条规矩（#2378）：只描述状态与依据、不给买卖指令，引用数据集编号与来源。
    expect(c.getInstructions()).toContain('Never tell the person to buy, sell')
    expect(c.getInstructions()).toContain('dataset id')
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
    const legacy = await client(mcpToken, true)
    expect(legacy.getProtocolEra()).toBe('legacy')
    expect(await legacy.callTool({ name: 'describe', arguments: { args: ['legacy'] } })).toMatchObject({
      isError: false,
      content: [{ text: '{"echoed":{"args":["legacy"]}}' }],
    })
    await legacy.close()
    await stop()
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

describe('/mcp 按令牌限流（#3049）', () => {
  const LIST = { jsonrpc: '2.0', id: 7, method: 'tools/list' }

  it('默认每分钟 120 次：第 121 次回 429，带 Retry-After、RateLimit 头与 JSON-RPC 错误；等过 Retry-After 恢复', async () => {
    let at = Date.UTC(2026, 11, 24, 2, 0)
    const { raw, issue, ui } = await boot({ tuning: { now: () => at } })
    const auth = { authorization: `Bearer ${await issue('claude-code')}` }
    for (let i = 1; i <= 120; i++) {
      const ok = await raw('POST', auth, LIST)
      expect(ok.status).toBe(200)
      if (i === 1) {
        expect(ok.headers).toMatchObject({
          'ratelimit-policy': '"mcp";q=120;w=60',
          ratelimit: '"mcp";a=119;w=1',
          'ratelimit-limit': '120',
          'ratelimit-remaining': '119',
          'ratelimit-reset': '1',
        })
        expect(ok.headers['retry-after']).toBeUndefined()
      }
    }
    const limited = await raw('POST', auth, LIST)
    expect(limited.status).toBe(429)
    expect(limited.headers).toMatchObject({
      'retry-after': '1',
      'ratelimit-limit': '120',
      'ratelimit-remaining': '0',
      'ratelimit-reset': '60',
      ratelimit: '"mcp";a=0;w=60',
    })
    const body = JSON.parse(limited.body)
    expect(body).toMatchObject({
      jsonrpc: '2.0',
      id: 7,
      error: { code: RATE_LIMITED_CODE, data: { reason: 'rate_limited', limitPerMinute: 120, retryAfterSeconds: 1 } },
    })
    expect(body.error.message).toContain('Try again in 1 second;')
    // 被限的次数与时刻给界面看
    expect((await ui('GET', '/mcp/tokens')).body.tokens[0]).toMatchObject({ limitedCount: 1, lastLimitedAt: at })
    // 等过 Retry-After（1 秒）就放行
    at += 1000
    expect((await raw('POST', auth, LIST)).status).toBe(200)
  })

  it('每个令牌各算各的；改上限立即生效；0 = 不限且不带 RateLimit 头', async () => {
    const at = Date.UTC(2026, 11, 24, 2, 0)
    const { raw, issue, ui } = await boot({ tuning: { now: () => at } })
    const a = { authorization: `Bearer ${await issue('a')}` }
    const b = { authorization: `Bearer ${await issue('b')}` }
    expect((await ui('PUT', '/mcp/tokens/a/limit', { perMinute: 2 })).body.token).toMatchObject({ perMinute: 2 })
    expect((await raw('POST', a, LIST)).status).toBe(200)
    expect((await raw('POST', a, LIST)).status).toBe(200)
    expect((await raw('POST', a, LIST)).status).toBe(429)
    // b 不受 a 的影响
    expect((await raw('POST', b, LIST)).status).toBe(200)
    // 调高：已用 2 次，上限 5 → 马上还有 3 次
    await ui('PUT', '/mcp/tokens/a/limit', { perMinute: 5 })
    for (let i = 0; i < 3; i++) expect((await raw('POST', a, LIST)).status).toBe(200)
    expect((await raw('POST', a, LIST)).status).toBe(429)
    // 不限
    await ui('PUT', '/mcp/tokens/a/limit', { perMinute: 0 })
    const free = await raw('POST', a, LIST)
    expect(free.status).toBe(200)
    expect(Object.keys(free.headers).filter((name) => name.startsWith('ratelimit') || name === 'retry-after')).toEqual(
      [],
    )
    expect((await ui('GET', '/mcp/tokens')).body.tokens[0]).toMatchObject({ name: 'a', limitedCount: 2 })
  })

  it('改上限的接口：只给 ui；不合法 400；没有这个令牌 404；只收 PUT', async () => {
    const { ui, issue } = await boot()
    const mcpToken = await issue('a')
    expect((await ui('PUT', '/mcp/tokens/a/limit', { perMinute: -1 })).status).toBe(400)
    expect((await ui('PUT', '/mcp/tokens/a/limit', { perMinute: '60' })).status).toBe(400)
    expect((await ui('PUT', '/mcp/tokens/a/limit', {})).status).toBe(400)
    expect((await ui('PUT', '/mcp/tokens/nope/limit', { perMinute: 60 })).status).toBe(404)
    expect((await ui('POST', '/mcp/tokens/a/limit', { perMinute: 60 })).status).toBe(405)
    expect((await ui('PUT', '/mcp/tokens/a/limit', { perMinute: 60 }, mcpToken)).status).toBe(401)
  })

  it('被限前先过三关：没令牌是 401、不扣任何令牌的额度', async () => {
    const at = Date.UTC(2026, 11, 24, 2, 0)
    const { raw, issue, ui } = await boot({ tuning: { now: () => at } })
    const auth = { authorization: `Bearer ${await issue('a')}` }
    await ui('PUT', '/mcp/tokens/a/limit', { perMinute: 1 })
    for (let i = 0; i < 5; i++) expect((await raw('POST', {}, LIST)).status).toBe(401)
    expect((await raw('POST', auth, LIST)).status).toBe(200)
  })
})
