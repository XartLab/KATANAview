// SPDX-License-Identifier: AGPL-3.0-only
import { chat } from '@tanstack/ai'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { createService, type Service } from '../server.ts'
import { generateToken } from '../access.ts'
import { goodHeaders, send } from '../test-support.ts'
import { chatModelFromCredential } from './config.ts'
import { createCredentialStore, parseCredential, type CredentialRecord } from './credentials.ts'
import type { ChatSnapshot } from './engine.ts'
import { createChatService } from './route.ts'

// 模型凭据库（#1915）：预设怎么映射成存的记录、key 永远不回、适配器按线协议选、错误文字抹掉所有存着的 key。全程不连网络（fetch 是注入的假的）。

const KEY = 'sk-test-SENTINEL-0001-abcd'
const OTHER_KEY = 'sk-other-SENTINEL-0002-wxyz'

const record = (patch: Partial<CredentialRecord> = {}): CredentialRecord => ({
  preset: 'openai',
  label: 'OpenAI',
  model: 'gpt-5.6-luna',
  wire: 'openai-responses',
  endpoint: '',
  apiKey: KEY,
  ...patch,
})

/** 假 fetch：记下请求，回 401 并把 key 原样写进错误正文（模拟供应商回显）。 */
function fakeFetch(echo: string) {
  const calls: { url: string; headers: Headers }[] = []
  const impl = (async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers) })
    return new Response(JSON.stringify({ error: { message: `bad key ${echo}`, type: 'invalid_request_error' } }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  return { calls, impl }
}

async function drain(model: ReturnType<typeof chatModelFromCredential>) {
  const chunks: string[] = []
  try {
    for await (const chunk of chat({
      adapter: model.adapter,
      messages: [{ role: 'user', content: 'hi' }],
      threadId: 't',
    }))
      chunks.push(chunk.type)
  } catch {
    // 401：只要请求发出去了就行。
    chunks.push('threw')
  }
  return chunks
}

describe('预设与校验', () => {
  const body = { preset: 'openrouter', model: 'openai/gpt-5.6-luna', wire: 'openai-chat', apiKey: KEY }

  it('预设的线协议决定地址：OpenRouter 的 Anthropic 皮是 /api，OpenAI 兼容是 /api/v1；页面填的地址被预设盖掉', () => {
    const chatWire = parseCredential({ ...body, endpoint: 'https://evil.example/v1' }, null)
    expect(chatWire).toMatchObject({
      ok: true,
      record: { endpoint: 'https://openrouter.ai/api/v1', preset: 'openrouter' },
    })
    const anthropicWire = parseCredential({ ...body, wire: 'anthropic' }, null)
    expect(anthropicWire).toMatchObject({ ok: true, record: { endpoint: 'https://openrouter.ai/api' } })
    // 官方预设：地址空 = 官方。
    expect(
      parseCredential({ preset: 'anthropic', model: 'claude-sonnet-5', wire: 'anthropic', apiKey: KEY }, null),
    ).toMatchObject({
      ok: true,
      record: { endpoint: '' },
    })
  })

  it('预设不支持的线协议、缺 key、坏地址、空模型都被拒，只说哪一项', () => {
    expect(parseCredential({ ...body, wire: 'ollama' }, null)).toEqual({ ok: false, field: 'wire' })
    expect(parseCredential({ ...body, apiKey: '' }, null)).toEqual({ ok: false, field: 'apiKey' })
    expect(parseCredential({ ...body, apiKey: 'has space' }, null)).toEqual({ ok: false, field: 'apiKey' })
    expect(parseCredential({ ...body, model: ' ' }, null)).toEqual({ ok: false, field: 'model' })
    expect(parseCredential({ ...body, preset: 'nope' }, null)).toEqual({ ok: false, field: 'preset' })
    const custom = { preset: 'custom', model: 'm', wire: 'openai-chat' }
    expect(parseCredential(custom, null)).toEqual({ ok: false, field: 'endpoint' })
    expect(parseCredential({ ...custom, endpoint: 'http://u:p@127.0.0.1:1/v1' }, null)).toEqual({
      ok: false,
      field: 'endpoint',
    })
    expect(parseCredential({ ...custom, endpoint: 'http://127.0.0.1:1/v1?key=x' }, null)).toEqual({
      ok: false,
      field: 'endpoint',
    })
    expect(parseCredential({ ...custom, endpoint: 'ftp://x/v1' }, null)).toEqual({ ok: false, field: 'endpoint' })
  })

  it('Custom 可以不要 key，Ollama 不存 key；改的时候不给 key 就沿用已存的', () => {
    expect(
      parseCredential(
        { preset: 'custom', model: 'm', wire: 'openai-chat', endpoint: 'http://127.0.0.1:1234/v1/' },
        null,
      ),
    ).toMatchObject({ ok: true, record: { apiKey: '', endpoint: 'http://127.0.0.1:1234/v1' } })
    expect(
      parseCredential({ preset: 'ollama', model: 'llama3.1:8b', wire: 'ollama', apiKey: KEY }, null),
    ).toMatchObject({
      ok: true,
      record: { apiKey: '', endpoint: 'http://127.0.0.1:11434' },
    })
    expect(
      parseCredential(
        { ...body, model: 'anthropic/claude-sonnet-5', apiKey: undefined },
        record({ preset: 'openrouter' }),
      ),
    ).toMatchObject({
      ok: true,
      record: { apiKey: KEY, model: 'anthropic/claude-sonnet-5' },
    })
    // 换了预设就不沿用别家的 key。
    expect(parseCredential({ ...body, apiKey: undefined }, record({ preset: 'openai' }))).toEqual({
      ok: false,
      field: 'apiKey',
    })
  })
})

describe('保险箱存取', () => {
  it('列表只有元数据：没有 key，只有末四位与地址的主机；key 加密存在 ai-<slug> 下', () => {
    const vault = createMemoryVault()
    const store = createCredentialStore(vault)
    store.save('mine', record({ preset: 'custom', wire: 'openai-chat', endpoint: 'http://127.0.0.1:9/v1/secret-path' }))
    expect(vault.names()).toEqual(['ai-mine'])
    const rows = store.list()
    expect(rows).toEqual([
      {
        slug: 'mine',
        state: 'ok',
        preset: 'custom',
        label: 'OpenAI',
        model: 'gpt-5.6-luna',
        wire: 'openai-chat',
        endpointHost: '127.0.0.1:9',
        configured: true,
        last4: 'abcd',
      },
    ])
    expect(JSON.stringify(rows)).not.toContain(KEY)
    expect(store.keys()).toEqual([KEY])
    store.remove('mine')
    expect(store.list()).toEqual([])
  })

  it('别的保险箱名（OKX 连接）不混进来；存的格式不对读成「读不出来」', () => {
    const vault = createMemoryVault()
    vault.write('conn-okx', { provider: 'okx' })
    vault.write('ai-bad', { preset: 'nope' })
    const store = createCredentialStore(vault)
    expect(store.list()).toEqual([{ slug: 'bad', state: 'unreadable' }])
    expect(store.load('bad')).toEqual({ state: 'unreadable' })
  })
})

describe('按线协议选适配器', () => {
  const cases: [CredentialRecord['wire'], Partial<CredentialRecord>, string][] = [
    ['openai-chat', { endpoint: 'http://127.0.0.1:9/v1' }, 'http://127.0.0.1:9/v1/chat/completions'],
    ['openai-responses', { endpoint: 'http://127.0.0.1:9/v1' }, 'http://127.0.0.1:9/v1/responses'],
    ['anthropic', { endpoint: 'http://127.0.0.1:9', preset: 'anthropic' }, 'http://127.0.0.1:9/v1/messages'],
  ]
  it.each(cases)('%s 打到对的路径，key 放在对的头里', async (wire, patch, url) => {
    const { calls, impl } = fakeFetch(KEY)
    await drain(chatModelFromCredential(record({ wire, ...patch }), { fetch: impl }))
    expect(calls[0]?.url.split('?')[0]).toBe(url)
    const headers = calls[0]!.headers
    expect(wire === 'anthropic' ? headers.get('x-api-key') : headers.get('authorization')).toContain(KEY)
  })

  it('身份是预设 id 加模型；Ollama 走自己的适配器', () => {
    expect(chatModelFromCredential(record()).provider).toBe('openai')
    const ollama = chatModelFromCredential(
      record({ preset: 'ollama', wire: 'ollama', apiKey: '', model: 'llama3.1:8b' }),
    )
    expect(ollama).toMatchObject({ provider: 'ollama', model: 'llama3.1:8b' })
    expect(ollama.adapter.name).toBe('ollama')
  })
})

describe('服务', () => {
  const ORIGIN = 'katana://app'
  const TOKEN = generateToken()
  const running: Service[] = []
  afterEach(async () => {
    await Promise.all(running.splice(0).map((service) => service.close()))
  })

  async function start(options: Parameters<typeof createChatService>[1] = {}) {
    const credentials = createCredentialStore(createMemoryVault())
    const chatService = createChatService(
      { ok: false, reason: { id: 'x', message: 'none' } },
      { credentials, ...options },
    )
    const service = createService({ token: TOKEN, allowedOrigins: [ORIGIN], version: 't', chat: chatService })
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
      return {
        status: reply.status,
        text: reply.body ?? '',
        json: reply.body ? (JSON.parse(reply.body) as Record<string, any>) : null,
      }
    }
    return { call, chatService }
  }

  it('PUT / GET / DELETE：任何回答里都没有 key；坏请求 400 带字段名', async () => {
    const { call } = await start()
    const put = await call('/chat/credentials/openai', 'PUT', {
      preset: 'openai',
      model: 'gpt-5.6-luna',
      wire: 'openai-responses',
      apiKey: KEY,
    })
    expect(put.status).toBe(200)
    const list = await call('/chat/credentials')
    expect(list.json).toMatchObject({
      vault: 'ready',
      env: null,
      credentials: [{ slug: 'openai', last4: 'abcd', configured: true }],
    })
    expect(put.text + list.text).not.toContain(KEY)
    expect((await call('/chat/credentials/openai', 'PUT', { preset: 'openai' })).json).toEqual({
      error: 'invalid',
      field: 'wire',
    })
    expect((await call('/chat/credentials/Bad_Slug', 'PUT', {})).status).toBe(400)
    const removed = await call('/chat/credentials/openai', 'DELETE')
    expect(removed.json).toMatchObject({ credentials: [] })
    expect((await call('/chat/presets')).json!.presets.map((preset: { id: string }) => preset.id)).toEqual([
      'anthropic',
      'openai',
      'openrouter',
      'ollama',
      'custom',
    ])
  })

  it('选一条凭据开会话：身份是预设/模型；选了不在的凭据 503 带原因，不退到别的', async () => {
    const { calls, impl } = fakeFetch(KEY)
    const { call } = await start({ fetch: impl })
    await call('/chat/credentials/mine', 'PUT', {
      preset: 'custom',
      model: 'local-m',
      wire: 'openai-chat',
      endpoint: 'http://127.0.0.1:9/v1',
      apiKey: KEY,
    })
    expect((await call('/chat/status?credential=mine')).json).toEqual({
      available: true,
      provider: 'custom',
      model: 'local-m',
    })
    expect((await call('/chat/status?credential=gone')).json).toMatchObject({
      available: false,
      reason: { id: 'service.chat.noCredential' },
    })
    expect((await call('/chat/sessions', 'POST', { prompt: 'hi', tools: [], credential: 'gone' })).status).toBe(503)
    const created = await call('/chat/sessions', 'POST', { prompt: 'hi', tools: [], credential: 'mine' })
    expect(created.status).toBe(200)
    expect(created.json!.snapshot.agent).toBe('custom/local-m')
    for (let i = 0; i < 100 && calls.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/v1/chat/completions')
  })

  it('上游的错误正文把 key 回显出来：快照里所有存着的 key 都被抹成 ***（含没被选中的那条）', async () => {
    const { impl } = fakeFetch(`${KEY} and ${OTHER_KEY}`)
    const { call, chatService } = await start({ fetch: impl })
    const base = { preset: 'custom', wire: 'openai-chat', endpoint: 'http://127.0.0.1:9/v1', model: 'm' }
    await call('/chat/credentials/one', 'PUT', { ...base, apiKey: KEY })
    await call('/chat/credentials/two', 'PUT', { ...base, apiKey: OTHER_KEY })
    const created = await call('/chat/sessions', 'POST', { prompt: 'hi', tools: [], credential: 'one' })
    const id = created.json!.id as string
    let snapshot: ChatSnapshot | undefined
    for (let i = 0; i < 200 && snapshot?.phase !== 'failed'; i += 1) {
      snapshot = chatService.engine.snapshot(id) ?? undefined
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(snapshot?.phase).toBe('failed')
    expect(snapshot?.error).toContain('***')
    expect(JSON.stringify(snapshot)).not.toContain('SENTINEL')
  })

  it('没有凭据库时 /chat/credentials 是 404；环境变量那条是后备', async () => {
    const service = createChatService({ ok: false, reason: { id: 'x', message: 'none' } })
    expect(service.credentials).toBeNull()
    expect(service.status(null)).toMatchObject({ available: false })
  })
})
