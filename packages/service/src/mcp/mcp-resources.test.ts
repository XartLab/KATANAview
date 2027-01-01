// SPDX-License-Identifier: AGPL-3.0-only
import { request } from 'node:http'
import { Client, StreamableHTTPClientTransport, type ResourceUpdatedNotification } from '@modelcontextprotocol/client'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createPageCallsService } from '../page-calls/queue.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { createMcpService, type McpTuning } from './service.ts'

// MCP chat mailbox 传输（附加流模型，Streamable HTTP 会话 + resources）：
// resources/list 只列调用方自己的收件箱；订阅后每条用户消息都会推一个不带正文的会话 handle。
// handle 限定一段对话，原 URI 跨对话。两者默认只读最新一条，limit 可多取，读取不消费消息。
// 用户侧 start/prompt 的 200 只在全部订阅者都收到后才回：没人订 503 not_subscribed、流断 503 stream_disconnected、
// 发送失败 503 notification_failed，且失败不留下消息或空会话（不重试）。
// chat_reply 是唯一一条服务侧回复路径：追加进指定会话的消息流（可多次追加，没有轮次锁），错身份/错会话拒绝，全程不进页面队列。
// 会话与令牌（名字 + createdAt）绑定：作废/轮换后旧会话的流被关、再用是 401/404；无会话头的 POST 仍可一次性调用。
// 这里用 service.ts 自己创建的真 mailbox（SQLite 内存库），测的是 route+mailbox 的真实投递门。

const ORIGIN = 'http://127.0.0.1:5173'

type StreamMessage = { sessionId: string; role: 'user' | 'assistant'; message: string; sentAt: number }

const running: Service[] = []
const clients: Client[] = []
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close().catch(() => undefined)))
  await Promise.all(running.splice(0).map((service) => service.close()))
})

async function boot(tuning: McpTuning = {}) {
  const token = generateToken()
  const pageCalls = createPageCallsService()
  const mcp = createMcpService({ pageCalls, tuning })
  const mailbox = mcp.of('main').mailbox
  const service = createService({ token, allowedOrigins: [ORIGIN], version: '9.9.9', pageCalls, mcp })
  running.push(service)
  const port = await service.listen(0)
  const ui = async (method: string, path: string, body?: unknown) => {
    const reply = await send({
      port,
      path,
      method,
      headers: {
        ...goodHeaders(port, ORIGIN, token),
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
  const issue = async (name: string) => (await ui('POST', '/mcp/tokens', { name })).body.token as string
  const versionOf = (name: string) =>
    mcp
      .of('main')
      .tokens.list()
      .find((t) => t.name === name)?.createdAt as number
  /** 用户侧真发送：POST /mcp/chat 与 /prompt（走完整投递门与 503）。 */
  const startChat = (name: string, message: string) =>
    ui('POST', '/mcp/chat', { name, createdAt: versionOf(name), message })
  const promptChat = (sessionId: string, message: string) => ui('POST', `/mcp/chat/${sessionId}/prompt`, { message })
  const listChats = async (name: string) =>
    (await ui('GET', `/mcp/chat?name=${name}&createdAt=${versionOf(name)}`)).body.sessions as any[]
  /** 带 resources 通知收集的真 SDK 客户端（禁自动重连：断开就是断开，不许客户端自己续上掩盖门）。 */
  const connect = async (mcpToken: string, era: 'modern' | 'legacy' = 'legacy') => {
    const updates: ResourceUpdatedNotification[] = []
    const client = new Client(
      { name: 'test-agent', version: '1' },
      { versionNegotiation: { mode: era === 'modern' ? { pin: '2026-07-28' } : 'legacy' } },
    )
    client.setNotificationHandler('notifications/resources/updated', (notification) => {
      updates.push(notification)
    })
    clients.push(client)
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${mcpToken}` } },
        reconnectionOptions: {
          initialReconnectionDelay: 100,
          maxReconnectionDelay: 100,
          reconnectionDelayGrowFactor: 1,
          maxRetries: 0,
        },
      }),
    )
    return { client, updates }
  }
  /** Agent 那头的一次性原始请求：没有 Origin，Bearer 是 MCP 令牌。 */
  const raw = (method: string, headers: Record<string, string>, path = '/mcp', body?: unknown) =>
    send({
      port,
      path,
      method,
      headers: {
        host: `127.0.0.1:${port}`,
        accept: 'application/json, text/event-stream',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  return {
    token,
    port,
    pageCalls,
    mcp,
    mailbox,
    service,
    ui,
    issue,
    versionOf,
    startChat,
    promptChat,
    listChats,
    connect,
    raw,
  }
}

const until = async (found: () => boolean, what: string, timeoutMs = 3000) => {
  const deadline = Date.now() + timeoutMs
  while (!found()) {
    if (Date.now() > deadline) throw new Error(`等不到：${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const readStream = async (client: Client, uri: string) => {
  const result = await client.readResource({ uri })
  const content = result.contents[0] as { text?: string }
  return JSON.parse(content.text ?? 'null') as { messages: StreamMessage[] }
}

describe('MCP resources：chat 收件箱附加流（katana-chat://inbox/<令牌名>）', () => {
  it('2026 订阅只确认本令牌的信箱，新旧客户端收到同一条通知，读写同一段对话', async () => {
    const { connect, issue, startChat, ui } = await boot()
    const token = await issue('alpha')
    const uri = 'katana-chat://inbox/alpha'
    const modern = await connect(token, 'modern')
    const legacy = await connect(token)
    expect(modern.client.getProtocolEra()).toBe('modern')
    expect(legacy.client.getProtocolEra()).toBe('legacy')
    expect((await modern.client.listResources()).resources.map((item) => item.uri)).toEqual([uri])
    const refused = await modern.client.listen({ resourceSubscriptions: ['katana-chat://inbox/beta'] })
    expect(refused.honoredFilter).toEqual({})
    expect(await refused.closed).toBe('graceful')
    expect((await startChat('alpha', '还没有订自己的信箱')).status).toBe(503)
    const sub = await modern.client.listen({ resourceSubscriptions: [uri, 'katana-chat://inbox/beta'] })
    expect(sub.honoredFilter).toEqual({ resourceSubscriptions: [uri] })
    await legacy.client.subscribeResource({ uri })
    const { sessionId } = (await startChat('alpha', '看这笔成交')).body.session
    await until(() => modern.updates.length === 1 && legacy.updates.length === 1, '两种协议的信箱通知')
    const handle = modern.updates[0]!.params._meta!.handle as string
    expect(new URL(handle).searchParams.get('sessionId')).toBe(sessionId)
    expect(modern.updates[0]!.params).toMatchObject({ uri, _meta: { sessionId, handle } })
    expect(legacy.updates[0]!.params).toMatchObject({ uri, _meta: { sessionId, handle } })
    expect((await readStream(modern.client, handle)).messages).toMatchObject([{ message: '看这笔成交' }])
    await expect(modern.client.readResource({ uri: 'katana-chat://inbox/beta' })).rejects.toMatchObject({
      code: -32602,
    })
    const answer = await modern.client.callTool({ name: 'chat_reply', arguments: { sessionId, message: '已核对' } })
    expect(answer.isError).toBe(false)
    expect((await readStream(legacy.client, `${uri}?sessionId=${sessionId}`)).messages).toMatchObject([
      { role: 'assistant', message: '已核对' },
    ])
    expect(
      (await readStream(modern.client, `${uri}?sessionId=${sessionId}&limit=2`)).messages.map((m) => m.message),
    ).toEqual(['看这笔成交', '已核对'])
    await ui('POST', '/mcp/tokens', { name: 'alpha' })
    expect(await sub.closed).toBe('graceful')
    expect(modern.updates).toHaveLength(1)
    expect((await startChat('alpha', '新令牌')).status).toBe(503)
  })

  it('2026 关闭订阅后发送失败，不存消息；重订后可手动重发', async () => {
    const { connect, issue, startChat, promptChat, mailbox } = await boot()
    const { client, updates } = await connect(await issue('alpha'), 'modern')
    const filter = { resourceSubscriptions: ['katana-chat://inbox/alpha'] }
    const first = await client.listen(filter)
    const { sessionId } = (await startChat('alpha', '第一条')).body.session
    await until(() => updates.length === 1, '首条通知')
    await first.close()
    expect((await promptChat(sessionId, '不能送达')).status).toBe(503)
    expect(mailbox.read('alpha', sessionId, 2).messages.map((m) => m.message)).toEqual(['第一条'])
    const next = await client.listen(filter)
    expect((await promptChat(sessionId, '手动重发')).status).toBe(200)
    await until(() => updates.length === 2, '重订后收到手动发送的通知')
    await next.close()
    expect(mailbox.read('alpha', sessionId, 3).messages.map((m) => m.message)).toEqual(['第一条', '手动重发'])
  })

  it('resources/list 只列自己的收件箱；读会话或信箱都不消费消息', async () => {
    const { connect, issue, startChat } = await boot()
    const alpha = await issue('alpha')
    const beta = await issue('beta')
    const a = await connect(alpha)
    const b = await connect(beta)
    await a.client.subscribeResource({ uri: 'katana-chat://inbox/alpha' })
    await b.client.subscribeResource({ uri: 'katana-chat://inbox/beta' })
    expect((await startChat('alpha', 'hello alpha')).status).toBe(200)
    expect((await startChat('beta', 'hello beta')).status).toBe(200)
    expect(a.client.getServerCapabilities()).toMatchObject({ resources: { subscribe: true } })
    expect(await a.client.listResources()).toMatchObject({
      resources: [{ uri: 'katana-chat://inbox/alpha', mimeType: 'application/json' }],
    })
    const allAlpha = await readStream(a.client, 'katana-chat://inbox/alpha')
    expect(allAlpha.messages.map((m) => [m.role, m.message])).toEqual([['user', 'hello alpha']])
    expect(await readStream(a.client, 'katana-chat://inbox/alpha')).toEqual(allAlpha)
    // 从通知句柄读取单个对话，不会把该收件人其他对话混进来。
    expect(
      (
        await readStream(
          a.client,
          `katana-chat://inbox/alpha?sessionId=${encodeURIComponent(allAlpha.messages[0]!.sessionId)}`,
        )
      ).messages,
    ).toEqual(allAlpha.messages)
    // 读别人的收件箱或对话 URI、订阅别人的收件箱：都拒绝，不泄露 beta 的消息。
    await expect(a.client.readResource({ uri: 'katana-chat://inbox/beta' })).rejects.toThrow(/unknown resource/)
    await expect(a.client.subscribeResource({ uri: 'katana-chat://inbox/beta' })).rejects.toThrow(/unknown resource/)
    const betaRead = await readStream(b.client, 'katana-chat://inbox/beta')
    expect(betaRead.messages.map((m) => [m.role, m.message])).toEqual([['user', 'hello beta']])
  })

  it('收件箱和对话默认读最新一条，limit 在各自范围内取最近几条，按写入顺序返回', async () => {
    const { connect, issue, startChat, promptChat } = await boot()
    const { client, updates } = await connect(await issue('alpha'))
    const uri = 'katana-chat://inbox/alpha'
    await client.subscribeResource({ uri })
    const { sessionId } = (await startChat('alpha', '第一问')).body.session
    await until(() => updates.length > 0, '第一问的对话句柄')
    const handle = updates[0]!.params._meta!.handle as string
    await client.callTool({ name: 'chat_reply', arguments: { sessionId, message: '第一答' } })
    await promptChat(sessionId, '追问')
    await startChat('alpha', '另一段对话')
    await until(() => updates.length === 3, '追问与另一段对话的通知')
    const asked = updates[1]!.params._meta!.handle as string
    const messages = async (target: string) => (await readStream(client, target)).messages.map((m) => m.message)
    expect(await messages(handle)).toEqual(['第一问'])
    expect(await messages(asked)).toEqual(['追问'])
    expect(await messages(uri)).toEqual(['另一段对话'])
    expect(await messages(`${asked}&limit=2`)).toEqual(['第一答', '追问'])
    expect(await messages(`${uri}?limit=2`)).toEqual(['追问', '另一段对话'])
    expect(await messages(`${uri}?limit=10&sessionId=${sessionId}`)).toEqual(['第一问', '第一答', '追问'])
  })

  it('拒绝无效或重复的 limit、重复的会话和未知参数', async () => {
    const { connect, issue } = await boot()
    const { client } = await connect(await issue('alpha'))
    for (const query of [
      'limit=',
      'limit=0',
      'limit=-1',
      'limit=1.5',
      'limit=1e2',
      'limit=9007199254740992',
      'limit=1&limit=2',
      'sessionId=&limit=2',
      'sessionId=a&sessionId=b',
      'sessionId=a&other=2',
      'messageId=a',
      'sessionId=a&messageId=',
    ]) {
      await expect(client.readResource({ uri: `katana-chat://inbox/alpha?${query}` })).rejects.toMatchObject({
        code: -32602,
      })
    }
  })

  it('subscribe 后每条消息都通知对应对话句柄；unsubscribe 后 prompt 503 且不留消息', async () => {
    const { connect, issue, startChat, promptChat, mailbox } = await boot()
    const alpha = await issue('alpha')
    const beta = await issue('beta')
    const a = await connect(alpha)
    const b = await connect(beta)
    await a.client.subscribeResource({ uri: 'katana-chat://inbox/alpha' })
    await b.client.subscribeResource({ uri: 'katana-chat://inbox/beta' })
    const startedReply = await startChat('beta', 'for beta only')
    expect(startedReply.status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(a.updates).toEqual([])
    const startedReply2 = await startChat('alpha', 'for alpha')
    expect(startedReply2.status).toBe(200)
    const started = startedReply2.body.session as { wsId: string; sessionId: string }
    await until(() => a.updates.length >= 1, 'alpha 收到 resources/updated')
    const first = a.updates[0]!.params
    expect(first.uri).toBe('katana-chat://inbox/alpha')
    const meta = first._meta as Record<string, unknown> | undefined
    expect(meta).toEqual({
      sessionId: started.sessionId,
      handle: expect.stringContaining(`katana-chat://inbox/alpha?sessionId=${started.sessionId}&messageId=`),
    })
    const viaHandle = await readStream(a.client, meta!.handle as string)
    expect(viaHandle.messages.map((m) => [m.role, m.message])).toEqual([['user', 'for alpha']])
    const otherConversation = (await startChat('alpha', 'second conversation')).body.session as { sessionId: string }
    await until(() => a.updates.length >= 2, '另一段对话的通知')
    expect((await readStream(a.client, meta!.handle as string)).messages).toEqual(viaHandle.messages)
    expect((await readStream(a.client, 'katana-chat://inbox/alpha?limit=2')).messages).toHaveLength(2)
    expect(otherConversation.sessionId).not.toBe(started.sessionId)
    expect(b.updates).toHaveLength(1)
    // 追问给自己的句柄，旧句柄还指着第一条。
    const prompted = await promptChat(started.sessionId, 'and another')
    expect(prompted.status).toBe(200)
    await until(() => a.updates.length >= 3, '同一会话第二次 resources/updated')
    const meta2 = a.updates[2]!.params._meta as Record<string, unknown>
    expect(meta2.sessionId).toBe(started.sessionId)
    expect(meta2.handle).not.toBe(meta!.handle)
    expect((await readStream(a.client, meta2.handle as string)).messages.map((m) => m.message)).toEqual(['and another'])
    expect((await readStream(a.client, meta!.handle as string)).messages).toEqual(viaHandle.messages)
    await a.client.unsubscribeResource({ uri: 'katana-chat://inbox/alpha' })
    const before = mailbox.read('alpha')
    const rejected = await promptChat(started.sessionId, 'after unsubscribe')
    expect(rejected).toMatchObject({ status: 503, body: { error: 'not_subscribed' } })
    // 拒绝后既没有新消息，也没有空会话增生
    expect(mailbox.read('alpha')).toEqual(before)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(a.updates).toHaveLength(3)
  })

  it('chat_reply 是唯一服务侧回复路径：往流里追加、可多次追加；错身份/错会话/空文本拒绝，也不需要页面在取', async () => {
    const { connect, issue, startChat, mailbox, pageCalls } = await boot()
    const alpha = await issue('alpha')
    const beta = await issue('beta')
    const a = await connect(alpha)
    await a.client.subscribeResource({ uri: 'katana-chat://inbox/alpha' })
    const started = (await startChat('alpha', 'please answer')).body.session as { sessionId: string }
    const b = await connect(beta)
    // beta 答 alpha 的会话：拒绝，流不变
    expect(
      await b.client.callTool({ name: 'chat_reply', arguments: { sessionId: started.sessionId, message: 'intruder' } }),
    ).toMatchObject({ isError: true })
    // 错会话、空文本：都拒绝
    expect(
      await a.client.callTool({ name: 'chat_reply', arguments: { sessionId: 'nope', message: 'wrong id' } }),
    ).toMatchObject({ isError: true })
    expect(
      await a.client.callTool({ name: 'chat_reply', arguments: { sessionId: started.sessionId, message: '  ' } }),
    ).toMatchObject({ isError: true })
    expect(mailbox.read('alpha').messages.map((m) => m.role)).toEqual(['user'])
    // 正确答复：追加进流；再答一次也成功（没有「答一次就锁」）
    expect(
      await a.client.callTool({
        name: 'chat_reply',
        arguments: { sessionId: started.sessionId, message: 'here is the answer' },
      }),
    ).toMatchObject({ isError: false })
    expect(
      await a.client.callTool({
        name: 'chat_reply',
        arguments: { sessionId: started.sessionId, message: 'a follow-up append' },
      }),
    ).toMatchObject({ isError: false })
    expect(mailbox.read('alpha', started.sessionId, 3).messages.map((m) => [m.role, m.message])).toEqual([
      ['user', 'please answer'],
      ['assistant', 'here is the answer'],
      ['assistant', 'a follow-up append'],
    ])
    // 全程没有进页面待执行队列（没有窗口在取也能答）
    expect(pageCalls.of('main').size()).toBe(0)
    const viaResource = await readStream(a.client, 'katana-chat://inbox/alpha')
    expect(viaResource.messages).toMatchObject([{ role: 'assistant', message: 'a follow-up append' }])
  })

  it('tools/list 永远带 chat_reply：页面从没交过工具表时只有它；页面中途交表后已建会话也能立刻看到新表（不吃初始化快照）；同名不重复', async () => {
    const { connect, issue, ui } = await boot()
    const alpha = await issue('alpha')
    const bare = await connect(alpha)
    const bareList = await bare.client.listTools()
    expect(bareList.tools.map((tool) => tool.name)).toEqual(['chat_reply'])
    expect(bareList.tools[0]).toMatchObject({
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          message: { type: 'string' },
        },
        required: ['sessionId', 'message'],
        additionalProperties: false,
      },
    })
    await ui('PUT', '/mcp/tools', {
      tools: [
        { name: 'describe', description: 'describe', inputSchema: { type: 'object', properties: {} } },
        { name: 'chat_reply', description: 'page impostor', inputSchema: { type: 'object', properties: {} } },
      ],
    })
    // 同一条已建会话（初始化时页面还没交表）现在就能看到新表
    expect((await bare.client.listTools()).tools.map((tool) => tool.name)).toEqual(['describe', 'chat_reply'])
    const withPage = await connect(alpha)
    const names = (await withPage.client.listTools()).tools.map((tool) => tool.name)
    expect(names).toEqual(['describe', 'chat_reply'])
  })

  it('无会话头的 POST 仍是一次性调用：tools/list 与 stateless chat_reply 都能用（既有语义不变）', async () => {
    const { connect, issue, raw, startChat, mailbox } = await boot()
    const alpha = await issue('alpha')
    const auth = { authorization: `Bearer ${alpha}` }
    const list = await raw('POST', auth, '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect(list.status).toBe(200)
    expect(JSON.parse(list.body).result.tools.map((tool: any) => tool.name)).toEqual(['chat_reply'])
    const a = await connect(alpha)
    await a.client.subscribeResource({ uri: 'katana-chat://inbox/alpha' })
    const started = (await startChat('alpha', 'stateless please')).body.session as { sessionId: string }
    const reply = await raw('POST', auth, '/mcp', {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'chat_reply', arguments: { sessionId: started.sessionId, message: 'stateless answer' } },
    })
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body).result).toMatchObject({ isError: false })
    expect(mailbox.read('alpha', started.sessionId, 2).messages.map((m) => m.role)).toEqual(['user', 'assistant'])
  })
})

describe('通知指向它说的那一条消息', () => {
  const uri = 'katana-chat://inbox/alpha'
  const handleOf = (update: ResourceUpdatedNotification) => update.params._meta!.handle as string

  it.each(['modern', 'legacy'] as const)('积压的两条通知依次读到两条问题，重读第一条还是第一条（%s）', async (era) => {
    const { connect, issue, startChat, promptChat } = await boot()
    const { client, updates } = await connect(await issue('alpha'), era)
    if (era === 'modern') await client.listen({ resourceSubscriptions: [uri] })
    else await client.subscribeResource({ uri })
    const { sessionId } = (await startChat('alpha', '分析这笔成交')).body.session as { sessionId: string }
    expect((await promptChat(sessionId, '补充，这是回放账户')).status).toBe(200)
    await until(() => updates.length === 2, '两条通知')
    const messages = async (target: string) => (await readStream(client, target)).messages.map((m) => m.message)
    expect(await messages(handleOf(updates[0]!))).toEqual(['分析这笔成交'])
    expect(await messages(handleOf(updates[1]!))).toEqual(['补充，这是回放账户'])
    expect(await messages(handleOf(updates[0]!))).toEqual(['分析这笔成交'])
    expect(await messages(`${handleOf(updates[1]!)}&limit=5`)).toEqual(['分析这笔成交', '补充，这是回放账户'])
  })

  it('通知发出后对话被删，发送失败：按收到的通知读不到任何消息', async () => {
    const { connect, issue, startChat, promptChat, mailbox } = await boot()
    const { client, updates } = await connect(await issue('alpha'), 'modern')
    await client.listen({ resourceSubscriptions: [uri] })
    const { sessionId } = (await startChat('alpha', 'first')).body.session as { sessionId: string }
    await until(() => updates.length === 1, '第一条通知')
    let release = (_sent: boolean) => {}
    mailbox.subscribe('alpha', () => new Promise<boolean>((resolve) => (release = resolve)))
    const sent = promptChat(sessionId, 'second')
    await until(() => updates.length === 2, '第二条通知')
    mailbox.remove(sessionId)
    release(true)
    expect(await sent).toMatchObject({ status: 503, body: { error: 'notification_failed' } })
    expect((await readStream(client, handleOf(updates[1]!))).messages).toEqual([])
  })

  it('同一令牌的旧客户端退出后，在线的新客户端照常收到：发送成功，通知只有一次', async () => {
    const { connect, issue, startChat, promptChat } = await boot()
    const alpha = await issue('alpha')
    const online = await connect(alpha, 'modern')
    const leaving = await connect(alpha)
    await online.client.listen({ resourceSubscriptions: [uri] })
    await leaving.client.subscribeResource({ uri })
    const { sessionId } = (await startChat('alpha', 'first')).body.session as { sessionId: string }
    await until(() => online.updates.length === 1, '第一条通知')
    await leaving.client.close().catch(() => undefined)
    expect((await promptChat(sessionId, 'second')).status).toBe(200)
    expect((await promptChat(sessionId, 'third')).status).toBe(200)
    await until(() => online.updates.length === 3, '后两条通知')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(online.updates).toHaveLength(3)
    expect((await readStream(online.client, handleOf(online.updates[1]!))).messages.map((m) => m.message)).toEqual([
      'second',
    ])
  })

  it('心跳帧夹在通知之间：连发的每条都对得上，各收到一次', async () => {
    const { connect, issue, startChat, promptChat } = await boot({ keepAliveMs: 5 })
    const { client, updates } = await connect(await issue('alpha'), 'modern')
    await client.listen({ resourceSubscriptions: [uri] })
    const idle = () => new Promise((resolve) => setTimeout(resolve, 60))
    await idle()
    const asked = ['第一条', '第二条', '第三条', '第四条']
    const { sessionId } = (await startChat('alpha', asked[0]!)).body.session as { sessionId: string }
    for (const text of asked.slice(1)) {
      await idle()
      expect((await promptChat(sessionId, text)).status).toBe(200)
    }
    await until(() => updates.length === asked.length, '每条一个通知')
    await idle()
    expect(updates).toHaveLength(asked.length)
    for (const [index, update] of updates.entries())
      expect((await readStream(client, handleOf(update))).messages.map((m) => m.message)).toEqual([asked[index]])
  })

  it('另一个订阅者还没收完时就来读：等投递有结果再回，不回空', async () => {
    const { connect, issue, startChat, promptChat, mailbox } = await boot()
    const { client, updates } = await connect(await issue('alpha'), 'modern')
    await client.listen({ resourceSubscriptions: [uri] })
    const { sessionId } = (await startChat('alpha', 'first')).body.session as { sessionId: string }
    await until(() => updates.length === 1, '第一条通知')
    let release = (_sent: boolean) => {}
    mailbox.subscribe('alpha', () => new Promise<boolean>((resolve) => (release = resolve)))
    const sent = promptChat(sessionId, 'second')
    await until(() => updates.length === 2, '第二条通知')
    const read = readStream(client, handleOf(updates[1]!))
    await new Promise((resolve) => setTimeout(resolve, 200))
    release(true)
    expect((await read).messages.map((m) => m.message)).toEqual(['second'])
    expect((await sent).status).toBe(200)
  })
})

describe('发送门：没订或全部订阅都断了不留消息（不重试、只官方 SDK 传输）', () => {
  it('start 时没人订阅 → 503 not_subscribed 且没有消息、没有空会话；订阅后同一发送 200 且通知可读', async () => {
    const { connect, issue, startChat, listChats, mailbox } = await boot()
    const alpha = await issue('alpha')
    const rejected = await startChat('alpha', 'nobody listening')
    expect(rejected).toMatchObject({ status: 503, body: { error: 'not_subscribed' } })
    expect(mailbox.read('alpha')).toEqual({ messages: [] })
    expect(await listChats('alpha')).toEqual([])
    const a = await connect(alpha)
    await a.client.subscribeResource({ uri: 'katana-chat://inbox/alpha' })
    const ok = await startChat('alpha', 'now listening')
    expect(ok.status).toBe(200)
    const sessionId = (ok.body.session as { sessionId: string }).sessionId
    expect(mailbox.read('alpha', sessionId).messages.map((m) => m.message)).toEqual(['now listening'])
    expect(await listChats('alpha')).toHaveLength(1)
    await until(() => a.updates.length >= 1, '订阅者收到通知')
    const handle = (a.updates[0]!.params._meta as Record<string, unknown>).handle as string
    expect(handle).toContain(`katana-chat://inbox/alpha?sessionId=${sessionId}&messageId=`)
    expect((await readStream(a.client, handle)).messages.map((m) => m.message)).toEqual(['now listening'])
  })

  it('prompt 在流断开后 → 503 stream_disconnected 且库不变；还有一个订阅者在线就算成功，全断了才失败', async () => {
    const { connect, issue, startChat, promptChat, mailbox } = await boot()
    const alpha = await issue('alpha')
    const a1 = await connect(alpha)
    const a2 = await connect(alpha)
    await a1.client.subscribeResource({ uri: 'katana-chat://inbox/alpha' })
    await a2.client.subscribeResource({ uri: 'katana-chat://inbox/alpha' })
    const started = (await startChat('alpha', 'first')).body.session as { sessionId: string }
    await until(() => a1.updates.length >= 1 && a2.updates.length >= 1, '两个订阅者都收到第一条')
    // a2 的独立 SSE 流断开（客户端关闭，不再重连）：订阅登记还在，但流没了
    await a2.client.close().catch(() => undefined)
    expect((await promptChat(started.sessionId, 'second')).status).toBe(200)
    await a1.client.close().catch(() => undefined)
    const before = mailbox.read('alpha')
    expect(await promptChat(started.sessionId, 'third')).toMatchObject({
      status: 503,
      body: { error: 'stream_disconnected' },
    })
    expect(mailbox.read('alpha')).toEqual(before)
    const fresh = await connect(alpha)
    await fresh.client.subscribeResource({ uri: 'katana-chat://inbox/alpha' })
    expect((await promptChat(started.sessionId, 'manual resend')).status).toBe(200)
    expect(mailbox.read('alpha', started.sessionId, 2).messages.map((m) => m.message)).toEqual([
      'second',
      'manual resend',
    ])
  })

  it('旧协议客户端的通知流断一下又重连：断开期间跳过它，重连后不用重订就接着收', async () => {
    const { connect, port, issue, raw, startChat, promptChat } = await boot()
    const alpha = await issue('alpha')
    const online = await connect(alpha, 'modern')
    await online.client.listen({ resourceSubscriptions: ['katana-chat://inbox/alpha'] })
    const auth = { authorization: `Bearer ${alpha}` }
    const init = await raw('POST', auth, '/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'raw', version: '1' } },
    })
    const headers = {
      ...auth,
      'mcp-session-id': init.headers['mcp-session-id'] as string,
      'mcp-protocol-version': '2025-11-25',
    }
    await raw('POST', headers, '/mcp', {
      jsonrpc: '2.0',
      id: 2,
      method: 'resources/subscribe',
      params: { uri: 'katana-chat://inbox/alpha' },
    })
    const open = () =>
      new Promise<{ received: () => string; abort: () => void }>((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port,
            path: '/mcp',
            method: 'GET',
            headers: { host: `127.0.0.1:${port}`, accept: 'text/event-stream', ...headers },
            agent: false,
          },
          (res) => {
            let text = ''
            res.on('data', (chunk) => (text += String(chunk)))
            res.on('error', () => {})
            resolve({ received: () => text, abort: () => req.destroy() })
          },
        )
        req.once('error', reject)
        req.end()
      })
    const first = await open()
    const { sessionId } = (await startChat('alpha', 'first')).body.session as { sessionId: string }
    await until(() => first.received().includes('resources/updated'), '断开前收到通知')
    first.abort()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect((await promptChat(sessionId, 'while away')).status).toBe(200)
    const again = await open()
    expect((await promptChat(sessionId, 'back')).status).toBe(200)
    await until(() => again.received().includes('resources/updated'), '重连后收到通知')
  })

  it('原始 GET SSE 流被 abort（活动流断开）→ start 回 503 stream_disconnected 且不留空会话', async () => {
    const { port, issue, raw, startChat, listChats, mailbox } = await boot()
    const alpha = await issue('alpha')
    const auth = { authorization: `Bearer ${alpha}` }
    const init = await raw('POST', auth, '/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: { resources: {} },
        clientInfo: { name: 'raw', version: '1' },
      },
    })
    expect(init.status).toBe(200)
    const sessionId = init.headers['mcp-session-id'] as string
    const sessionHeaders = {
      ...auth,
      accept: 'text/event-stream',
      'mcp-session-id': sessionId,
      'mcp-protocol-version': '2025-11-25',
    }
    await raw('POST', sessionHeaders, '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' })
    const stream = await new Promise<{ status: number; abort: () => void }>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path: '/mcp',
          method: 'GET',
          headers: { host: `127.0.0.1:${port}`, ...sessionHeaders },
          agent: false,
        },
        (res) => {
          resolve({ status: res.statusCode ?? 0, abort: () => req.destroy() })
        },
      )
      req.once('error', reject)
      req.end()
    })
    expect(stream.status).toBe(200)
    const sub = await raw('POST', { ...sessionHeaders, accept: 'application/json, text/event-stream' }, '/mcp', {
      jsonrpc: '2.0',
      id: 2,
      method: 'resources/subscribe',
      params: { uri: 'katana-chat://inbox/alpha' },
    })
    expect(sub.status).toBe(200)
    const ok = await startChat('alpha', 'live stream')
    expect(ok.status).toBe(200)
    stream.abort()
    expect(await startChat('alpha', 'after disconnect')).toMatchObject({
      status: 503,
      body: { error: 'stream_disconnected' },
    })
    expect(mailbox.read('alpha').messages.map((m) => m.message)).toEqual(['live stream'])
    expect(await listChats('alpha')).toHaveLength(1)
  })

  it('原始 POST 在等页面结果时 socket 断开 → 队列里的调用被取消（不靠 notifications/cancelled）', async () => {
    const { port, issue, raw, ui, pageCalls } = await boot()
    const alpha = await issue('alpha')
    await ui('PUT', '/mcp/tools', {
      tools: [{ name: 'describe', description: 'describe', inputSchema: { type: 'object', properties: {} } }],
    })
    await ui('GET', '/page-calls')
    const auth = { authorization: `Bearer ${alpha}` }
    const init = await raw('POST', auth, '/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'raw', version: '1' } },
    })
    const sessionId = init.headers['mcp-session-id'] as string
    const headers = {
      host: `127.0.0.1:${port}`,
      authorization: `Bearer ${alpha}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-session-id': sessionId,
      'mcp-protocol-version': '2025-11-25',
    }
    const req = request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers, agent: false })
    req.on('error', () => undefined)
    req.end(
      JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'describe', arguments: {} } }),
    )
    await until(() => pageCalls.of('main').size() === 1, '调用进队列')
    req.destroy()
    await until(() => pageCalls.of('main').size() === 0, '断开后调用从队列拿掉')
  })
})

describe('MCP 会话绑定：GET SSE、作废与轮换', () => {
  /** 原始 HTTP 请求（可保持流打开），返回状态、响应头与流接口。 */
  function rawStream(
    port: number,
    method: string,
    headers: Record<string, string>,
  ): Promise<{
    status: number
    headers: Record<string, string | string[] | undefined>
    ended: Promise<void>
    abort: () => void
  }> {
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/mcp', method, headers, agent: false }, (res) => {
        const ended = new Promise<void>((done) => {
          let finished = false
          const finish = () => {
            if (finished) return
            finished = true
            done()
          }
          res.once('end', finish)
          res.once('close', finish)
          res.once('error', finish)
          res.resume()
        })
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          ended,
          abort: () => req.destroy(),
        })
      })
      req.once('error', reject)
      req.end()
    })
  }

  it('GET 无会话头 405、带 Origin 403、无令牌 401、带别人会话头 404；带自己会话头开 SSE 流；作废令牌后流被关（EOF）且重连 401', async () => {
    const { port, raw, issue, ui } = await boot()
    const alpha = await issue('alpha')
    const auth = { authorization: `Bearer ${alpha}` }
    expect((await raw('GET', auth)).status).toBe(405)
    expect((await raw('GET', { ...auth, origin: ORIGIN })).status).toBe(403)
    expect((await raw('GET', {})).status).toBe(401)
    expect((await raw('GET', { ...auth, 'mcp-session-id': 'someone-elses' })).status).toBe(404)
    // 原始 initialize 拿会话 id，再走 initialized 通知
    const init = await raw('POST', auth, '/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: { resources: {} },
        clientInfo: { name: 'raw', version: '1' },
      },
    })
    expect(init.status).toBe(200)
    const sessionId = init.headers['mcp-session-id'] as string
    expect(typeof sessionId).toBe('string')
    const sessionHeaders = {
      ...auth,
      accept: 'text/event-stream',
      'mcp-session-id': sessionId,
      'mcp-protocol-version': '2025-11-25',
    }
    await raw('POST', sessionHeaders, '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' })
    const stream = await rawStream(port, 'GET', { host: `127.0.0.1:${port}`, ...sessionHeaders })
    expect(stream.status).toBe(200)
    expect(stream.headers['content-type']).toContain('text/event-stream')
    // 作废这个令牌：开着的 SSE 流被显式推到 EOF（客户端能感知，不挂着）
    expect((await ui('DELETE', '/mcp/tokens/alpha')).status).toBe(200)
    const closed = await Promise.race([
      stream.ended.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 3000)),
    ])
    stream.abort()
    expect(closed).toBe(true)
    // 同一会话再连：令牌已作废，401；工具调用同样 401
    expect((await raw('GET', sessionHeaders)).status).toBe(401)
    expect((await raw('POST', auth, '/mcp', { jsonrpc: '2.0', id: 9, method: 'tools/list' })).status).toBe(401)
  })

  it('显式终止会话（DELETE）：独立 SSE 流推到 EOF，之后该会话的请求 404', async () => {
    const { port, raw, issue } = await boot()
    const alpha = await issue('alpha')
    const auth = { authorization: `Bearer ${alpha}` }
    const init = await raw('POST', auth, '/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: { resources: {} },
        clientInfo: { name: 'raw', version: '1' },
      },
    })
    const sessionId = init.headers['mcp-session-id'] as string
    const sessionHeaders = {
      ...auth,
      accept: 'text/event-stream',
      'mcp-session-id': sessionId,
      'mcp-protocol-version': '2025-11-25',
    }
    await raw('POST', sessionHeaders, '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' })
    const stream = await rawStream(port, 'GET', { host: `127.0.0.1:${port}`, ...sessionHeaders })
    expect(stream.status).toBe(200)
    expect((await raw('DELETE', sessionHeaders)).status).toBe(200)
    const ended = await Promise.race([
      stream.ended.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 3000)),
    ])
    stream.abort()
    expect(ended).toBe(true)
    expect((await raw('POST', sessionHeaders, '/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/list' })).status).toBe(
      404,
    )
  })

  it('轮换令牌（同名重发）：旧会话失效、旧流推 EOF；新令牌重新 initialize 后只看到轮换之后的新消息', async () => {
    const { connect, issue, ui, startChat, mailbox } = await boot()
    const oldSecret = await issue('alpha')
    const before = await connect(oldSecret)
    await before.client.subscribeResource({ uri: 'katana-chat://inbox/alpha' })
    expect((await startChat('alpha', 'before rotation')).status).toBe(200)
    await until(() => before.updates.length >= 1, '轮换前收到通知')
    const beforeRead = await readStream(before.client, 'katana-chat://inbox/alpha')
    expect(beforeRead.messages.map((m) => m.message)).toEqual(['before rotation'])
    const rotated = await ui('POST', '/mcp/tokens', { name: 'alpha' })
    const newSecret = rotated.body.token as string
    expect(newSecret).not.toBe(oldSecret)
    // 旧版本的消息对新令牌不可见（按 createdAt 过滤），旧客户端的会话随之失效：后续请求被拒
    expect(mailbox.read('alpha')).toEqual({ messages: [] })
    await expect(before.client.listResources()).rejects.toThrow()
    // 新令牌：同一条 URI 重新建会话并订阅，只看到轮换之后的新消息
    const after = await connect(newSecret)
    await after.client.subscribeResource({ uri: 'katana-chat://inbox/alpha' })
    expect((await startChat('alpha', 'after rotation')).status).toBe(200)
    expect(await after.client.listResources()).toMatchObject({
      resources: [{ uri: 'katana-chat://inbox/alpha' }],
    })
    expect((await readStream(after.client, 'katana-chat://inbox/alpha')).messages.map((m) => m.message)).toEqual([
      'after rotation',
    ])
    // 旧会话的订阅已清：轮换后的新消息不再推给旧客户端（轮换前那条是它唯一收到的一条）
    expect((await startChat('alpha', 'post-rotation noise')).status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(before.updates).toHaveLength(1)
  })

  it('服务关闭时已订阅的会话流断开：之后请求失败而不是挂着', async () => {
    const { connect, issue, service } = await boot()
    const alpha = await issue('alpha')
    const a = await connect(alpha)
    await a.client.subscribeResource({ uri: 'katana-chat://inbox/alpha' })
    await service.close()
    running.splice(0)
    const outcome = await Promise.race([
      a.client.listResources().then(
        () => 'resolved',
        () => 'rejected',
      ),
      new Promise<string>((resolve) => setTimeout(() => resolve('hung'), 3000)),
    ])
    expect(outcome).toBe('rejected')
  })
})
