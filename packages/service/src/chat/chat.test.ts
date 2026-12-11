// SPDX-License-Identifier: AGPL-3.0-only
import { request } from 'node:http'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { fakeChatModel } from '../dev/fake-chat-model.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { chatModelFromEnv, DEFAULT_ANTHROPIC_MODEL } from './config.ts'
import { createChatEngine, type ChatSnapshot } from './engine.ts'
import { createChatService } from './route.ts'

// 自带对话（#1915 第二刀）：引擎、环境变量里的模型配置、HTTP 与 SSE。模型是夹具（dev/fake-chat-model.ts），不连网络。

const waitFor = async (engine: ReturnType<typeof createChatEngine>, id: string, done: (s: ChatSnapshot) => boolean) => {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const snapshot = engine.snapshot(id)!
    if (done(snapshot)) return snapshot
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到：' + JSON.stringify(engine.snapshot(id)))
}

const textOf = (snapshot: ChatSnapshot) =>
  snapshot.messages
    .flatMap((message) => (message.role === 'assistant' ? message.content : []))
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('')

const TOOLS = [{ name: 'watchlists', description: 'read', inputSchema: { type: 'object', properties: {} } }]

describe('给模型的话（#2378）', () => {
  // 「功能不在就会失败」：把 engine.ts 的 systemPrompts 里的 STATE_NOT_ORDERS、CITE_DATASETS 去掉，这条立刻红。
  it('系统提示里写明：只描述状态与依据、不给买卖指令；引用数据集编号、来源、数据时刻；提到数据集的两个工具', async () => {
    const seen: string[][] = []
    const inner = fakeChatModel({ stepMs: 1 })
    const adapter = {
      ...inner.adapter,
      chatStream(call: { systemPrompts?: string[] }) {
        seen.push(call.systemPrompts ?? [])
        return (inner.adapter as unknown as { chatStream: (call: unknown) => AsyncIterable<unknown> }).chatStream(call)
      },
    }
    const engine = createChatEngine({ model: { ...inner, adapter: adapter as never } })
    const { id } = engine.create('hello', [])
    await waitFor(engine, id, (s) => s.phase === 'idle')
    const prompt = seen.flat().join(' ')
    expect(prompt).toContain('Never tell the person to buy, sell')
    expect(prompt).toContain('Only describe the state of things')
    expect(prompt).toContain('dataset id')
    expect(prompt).toContain('data time')
    expect(prompt).toContain('datasets_read')
  })
})

describe('引擎', () => {
  it('流式回话：先是写了一半的 streamingMessage，写完收进消息，阶段回到 idle', async () => {
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 30 }) })
    const { id } = engine.create('hello', [])
    const half = await waitFor(engine, id, (s) => s.streamingMessage !== null)
    expect(half.phase).toBe('working')
    const done = await waitFor(engine, id, (s) => s.phase === 'idle')
    expect(textOf(done)).toBe('Fixture reply to: hello')
    expect(done.streamingMessage).toBeNull()
    expect(done.messages[0]).toMatchObject({ role: 'user', content: 'hello' })
    expect(done.agent).toBe('fixture/fixture-1')
    // 第二句话接着同一个会话。
    engine.prompt(id, 'again')
    const second = await waitFor(engine, id, (s) => s.phase === 'idle' && s.messages.length === 4)
    expect(textOf(second)).toContain('Fixture reply to: again')
  })

  it('调工具：停在 pendingTools 等页面交结果，结果交回后模型把它带进回答', async () => {
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 1 }) })
    const { id } = engine.create('tool:watchlists please', TOOLS)
    const waiting = await waitFor(engine, id, (s) => s.pendingTools.length > 0)
    expect(waiting.pendingTools[0]).toMatchObject({ name: 'watchlists' })
    expect(waiting.messages.at(-1)).toMatchObject({ role: 'assistant' })
    const callId = waiting.pendingTools[0]!.id
    expect(engine.toolResult(id, 'nope', { text: 'x', isError: false })).toBeNull()
    engine.toolResult(id, callId, { text: '["BTC"]', isError: false })
    const done = await waitFor(engine, id, (s) => s.phase === 'idle')
    expect(done.pendingTools).toEqual([])
    expect(done.messages.some((m) => m.role === 'toolResult' && m.toolName === 'watchlists')).toBe(true)
    expect(textOf(done)).toContain('tool result: ["BTC"]')
  })

  it('停止：收回等待中的工具，留一条 aborted 提示，迟到的流不再写', async () => {
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 1 }) })
    const { id } = engine.create('tool:watchlists', TOOLS)
    await waitFor(engine, id, (s) => s.pendingTools.length > 0)
    const stopped = engine.abort(id)!
    expect(stopped.phase).toBe('idle')
    expect(stopped.pendingTools).toEqual([])
    expect(stopped.messages.at(-1)).toMatchObject({ role: 'notice', code: 'aborted' })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(engine.snapshot(id)!.messages.length).toBe(stopped.messages.length)
  })

  it('模型出错：阶段是 failed，错误原样带出', async () => {
    const adapter = fakeChatModel().adapter
    const broken = {
      ...adapter,
      chatStream: () =>
        (async function* () {
          yield await Promise.reject(new Error('boom'))
        })(),
    }
    const engine = createChatEngine({
      model: { provider: 'x', model: 'y', adapter: broken as typeof adapter, wire: 'fixture' },
    })
    const { id } = engine.create('hi', [])
    const failed = await waitFor(engine, id, (s) => s.phase === 'failed')
    expect(failed.error).toContain('boom')
  })

  it('上游报错带出 key：写进快照的错误里换成 ***', async () => {
    const adapter = fakeChatModel().adapter
    const leaky = (where: 'throw' | 'chunk') => ({
      ...adapter,
      chatStream: () =>
        (async function* () {
          if (where === 'throw') yield await Promise.reject(new Error('401 bad key sk-secret-1 for sk-secret-1'))
          yield { type: 'RUN_ERROR', message: 'rejected sk-secret-1', timestamp: 1 } as never
        })(),
    })
    for (const where of ['throw', 'chunk'] as const) {
      const engine = createChatEngine({
        model: {
          provider: 'x',
          model: 'y',
          adapter: leaky(where) as typeof adapter,
          secrets: ['sk-secret-1'],
          wire: 'fixture',
        },
      })
      const { id } = engine.create('hi', [])
      const failed = await waitFor(engine, id, (s) => s.phase === 'failed')
      expect(failed.error).toContain('***')
      expect(JSON.stringify(failed)).not.toContain('sk-secret-1')
    }
    const choice = chatModelFromEnv({ ANTHROPIC_API_KEY: 'sk-secret-1' })
    expect(choice.ok && choice.model.secrets).toEqual(['sk-secret-1'])
  })

  it('不认识的会话：snapshot / prompt / abort / watch 都是 null', () => {
    const engine = createChatEngine({ model: fakeChatModel() })
    expect([engine.snapshot('x'), engine.prompt('x', 'a'), engine.abort('x'), engine.watch('x', () => {})]).toEqual([
      null,
      null,
      null,
      null,
    ])
  })
})

describe('模型配置只看环境变量', () => {
  it('没配：不可用，原因是消息描述符', () => {
    const choice = chatModelFromEnv({})
    expect(choice.ok).toBe(false)
    if (!choice.ok) expect(choice.reason.id).toBe('service.chat.notConfigured')
  })
  it('有 key 用 anthropic（默认模型），没给 key 却选了它是不可用', () => {
    const choice = chatModelFromEnv({ ANTHROPIC_API_KEY: 'sk-test' })
    expect(choice.ok && [choice.model.provider, choice.model.model]).toEqual(['anthropic', DEFAULT_ANTHROPIC_MODEL])
    expect(chatModelFromEnv({ KATANA_CHAT_PROVIDER: 'anthropic' }).ok).toBe(false)
  })
  it('给了模型名没给 key 用 ollama；选了 ollama 没模型名是不可用', () => {
    const choice = chatModelFromEnv({ KATANA_CHAT_MODEL: 'llama3.2' })
    expect(choice.ok && [choice.model.provider, choice.model.model]).toEqual(['ollama', 'llama3.2'])
    expect(chatModelFromEnv({ KATANA_CHAT_PROVIDER: 'ollama' }).ok).toBe(false)
    expect(chatModelFromEnv({ KATANA_CHAT_PROVIDER: 'nope' }).ok).toBe(false)
  })
})

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const running: Service[] = []

async function start(chat: ReturnType<typeof createChatService> | undefined) {
  const service = createService({ token: TOKEN, allowedOrigins: [ORIGIN], version: 't', ...(chat ? { chat } : {}) })
  running.push(service)
  const port = await service.listen()
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const reply = await send({
      port,
      path,
      method,
      headers: {
        ...goodHeaders(port, ORIGIN, TOKEN),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: reply.status, json: reply.body ? (JSON.parse(reply.body) as Record<string, any>) : null }
  }
  return { port, call }
}

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
})

describe('HTTP 接口', () => {
  it('没配模型：status 说不可用和原因，开会话 503，没有假答复', async () => {
    const { call } = await start(createChatService(chatModelFromEnv({})))
    const status = await call('/chat/status')
    expect(status.json).toMatchObject({ available: false, reason: { id: 'service.chat.notConfigured' } })
    const created = await call('/chat/sessions', 'POST', { prompt: 'hi', tools: [] })
    expect(created.status).toBe(503)
    expect(JSON.stringify(created.json)).not.toContain('Fixture')
  })

  it('开会话、读快照、发话、交工具结果；坏请求 400、没有的会话 404', async () => {
    const { call } = await start(createChatService({ ok: true, model: fakeChatModel({ stepMs: 1 }) }))
    expect((await call('/chat/status')).json).toEqual({ available: true, provider: 'fixture', model: 'fixture-1' })
    expect((await call('/chat/sessions', 'POST', { prompt: '' })).status).toBe(400)
    expect((await call('/chat/sessions', 'POST', { prompt: 'x', tools: [{ name: 'bad name' }] })).status).toBe(400)
    const created = await call('/chat/sessions', 'POST', { prompt: 'tool:watchlists', tools: TOOLS })
    const id = created.json!.id as string
    let snapshot: ChatSnapshot | undefined
    for (let i = 0; i < 200 && !snapshot?.pendingTools.length; i += 1) {
      snapshot = (await call(`/chat/sessions/${id}`)).json!.snapshot
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(snapshot!.pendingTools[0]).toMatchObject({ name: 'watchlists' })
    const unchanged = await call(`/chat/sessions/${id}?revision=${snapshot!.revision}`)
    expect(unchanged.json).toEqual({ unchanged: true })
    expect(
      (await call(`/chat/sessions/${id}/tool-result`, 'POST', { callId: 'zz', text: '', isError: false })).status,
    ).toBe(404)
    const posted = await call(`/chat/sessions/${id}/tool-result`, 'POST', {
      callId: snapshot!.pendingTools[0]!.id,
      text: '[]',
      isError: false,
    })
    expect(posted.status).toBe(200)
    expect((await call('/chat/sessions/none')).status).toBe(404)
    expect((await call('/chat/sessions/none/abort', 'POST')).status).toBe(404)
  })

  it('SSE：先发当前快照，之后每次变化一帧，直到写完', async () => {
    const { port, call } = await start(createChatService({ ok: true, model: fakeChatModel({ stepMs: 20 }) }))
    const created = await call('/chat/sessions', 'POST', { prompt: 'stream me', tools: [] })
    const id = created.json!.id as string
    const frames: ChatSnapshot[] = []
    await new Promise<void>((resolve, reject) => {
      const outgoing = request(
        {
          host: '127.0.0.1',
          port,
          path: `/chat/sessions/${id}/events`,
          headers: goodHeaders(port, ORIGIN, TOKEN),
          agent: false,
        },
        (response) => {
          expect(response.headers['content-type']).toContain('text/event-stream')
          let buffer = ''
          response.on('data', (chunk: Buffer) => {
            buffer += chunk.toString('utf8')
            for (let cut = buffer.indexOf('\n\n'); cut >= 0; cut = buffer.indexOf('\n\n')) {
              frames.push(JSON.parse(buffer.slice(buffer.indexOf('data: ') + 6, cut)) as ChatSnapshot)
              buffer = buffer.slice(cut + 2)
            }
            if (frames.at(-1)?.phase === 'idle') {
              outgoing.destroy()
              resolve()
            }
          })
        },
      )
      outgoing.on('error', (error) => (frames.at(-1)?.phase === 'idle' ? resolve() : reject(error)))
      outgoing.end()
    })
    expect(frames.length).toBeGreaterThan(2)
    // 中间有写到一半的帧，revision 单调不减。
    expect(frames.some((frame) => frame.streamingMessage !== null)).toBe(true)
    expect(frames.every((frame, at) => at === 0 || frame.revision >= frames[at - 1]!.revision)).toBe(true)
    expect(textOf(frames.at(-1)!)).toBe('Fixture reply to: stream me')
  })

  it('没带 token 的请求进不来', async () => {
    const { port } = await start(createChatService({ ok: true, model: fakeChatModel() }))
    const bare = await send({ port, path: '/chat/status', headers: { host: `127.0.0.1:${port}`, origin: ORIGIN } })
    expect(bare.status).toBe(401)
  })
})
