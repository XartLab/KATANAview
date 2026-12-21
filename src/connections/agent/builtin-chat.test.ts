// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createBuiltinChat, setBuiltinToolHost } from './builtin-chat'
import { ChatMissing, type ChatSnapshot } from './chat-backend'

// 「自带」对话后端（#1915 第二刀）：页面这头只认服务的 HTTP / SSE（形状见 packages/service/src/chat/route.ts）。
// 服务用假 fetch 代替：SSE 流是手动推的，所以「流一帧、面板读到一帧」「工具执行一次」都能逐步断言。

const ENDPOINT = { url: 'http://127.0.0.1:4000', token: 'service-token' }
const wire = (revision: number, extra: Record<string, unknown> = {}) => ({
  agent: 'anthropic/claude-x',
  phase: 'working',
  messages: [{ role: 'user', content: 'hi', timestamp: 1 }],
  streamingMessage: null,
  requests: [],
  error: null,
  revision,
  ...extra,
})

function rig() {
  const calls: { url: string; init?: RequestInit }[] = []
  let push: (snapshot: unknown) => void = () => {}
  const encoder = new TextEncoder()
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const path = url.slice(ENDPOINT.url.length)
    if (path === '/chat/sessions') return Response.json({ id: 's1', snapshot: wire(1) })
    if (path === '/chat/sessions/s1/events') {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          push = (snapshot) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(snapshot)}\n\n`))
          init?.signal?.addEventListener('abort', () => controller.close())
        },
      })
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
    }
    if (path === '/chat/sessions/s1/tool-result') return Response.json({ snapshot: wire(9) })
    if (path === '/chat/sessions/s1/abort')
      return Response.json({
        snapshot: wire(5, { phase: 'idle', messages: [{ role: 'notice', text: 'aborted', code: 'aborted' }] }),
      })
    if (path === '/chat/status')
      return Response.json({ available: false, reason: { id: 'service.chat.notConfigured', message: 'not set up' } })
    return Response.json({ error: 'not_found' }, { status: 404 })
  }
  return { calls, fetchImpl, push: (snapshot: unknown) => push(snapshot) }
}

const bodyOf = (init?: RequestInit) => (typeof init?.body === 'string' ? init.body : '')
const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

afterEach(() => setBuiltinToolHost(null))

describe('自带对话后端', () => {
  it('开会话带上工具声明，之后服务推来的流式快照面板读得到；请求里只有服务的 token', async () => {
    setBuiltinToolHost({
      specs: () => [{ name: 'watchlists', description: 'd', inputSchema: { type: 'object' } }],
      allSpecs: () => [],
      run: async () => ({ text: '[]', isError: false }),
    })
    const { calls, fetchImpl, push } = rig()
    const chat = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const session = await chat.start('hi')
    expect(session).toEqual({ wsId: 'builtin', sessionId: 's1' })
    const create = calls.find((call) => call.url.endsWith('/chat/sessions'))!
    expect(JSON.parse(bodyOf(create.init))).toMatchObject({ prompt: 'hi', tools: [{ name: 'watchlists' }] })
    // 页面发出的每个请求只带服务的 token；没有别的凭据字段。
    for (const call of calls) {
      expect(new Headers(call.init?.headers).get('authorization')).toBe(`Bearer ${ENDPOINT.token}`)
      expect(bodyOf(call.init)).not.toMatch(/api[_-]?key/i)
    }
    expect((await chat.read(session, undefined))?.revision).toBe(1)
    expect(await chat.read(session, 1)).toBeNull()
    push(wire(2, { streamingMessage: { role: 'assistant', content: [{ type: 'text', text: 'Hel' }] } }))
    await settle()
    const next = await chat.read(session, 1)
    expect(next?.revision).toBe(2)
    expect(next?.streamingMessage).toMatchObject({ content: [{ text: 'Hel' }] })
    expect(next).not.toHaveProperty('pendingTools')
  })

  it('等页面执行的工具：经工具宿主执行一次（带 <供应商>/<模型> 的身份），结果交回服务', async () => {
    const ran: unknown[][] = []
    setBuiltinToolHost({
      specs: () => [],
      allSpecs: () => [],
      run: async (caller, tool, args) => {
        ran.push([caller.name, tool, args])
        return { text: '["BTC"]', isError: false }
      },
    })
    const { calls, fetchImpl, push } = rig()
    const chat = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const session = await chat.start('hi')
    await chat.read(session, undefined)
    const pending = wire(3, { pendingTools: [{ id: 'c1', name: 'watchlists', arguments: { args: ['x'] } }] })
    push(pending)
    push(pending)
    await settle()
    expect(ran).toEqual([['anthropic/claude-x', 'watchlists', ['x']]])
    const posted = calls.filter((call) => call.url.endsWith('/tool-result'))
    expect(posted).toHaveLength(1)
    expect(JSON.parse(bodyOf(posted[0]!.init))).toEqual({ callId: 'c1', text: '["BTC"]', isError: false })
  })

  it('没装工具宿主：工具调用交回错误文字，不卡住模型', async () => {
    const { calls, fetchImpl, push } = rig()
    const chat = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const session = await chat.start('hi')
    await chat.read(session, undefined)
    push(wire(3, { pendingTools: [{ id: 'c2', name: 'x', arguments: {} }] }))
    await settle()
    const posted = calls.find((call) => call.url.endsWith('/tool-result'))!
    expect(JSON.parse(bodyOf(posted.init))).toMatchObject({ callId: 'c2', isError: true })
  })

  it('停止：服务的 aborted 提示翻成界面语言的话', async () => {
    const { fetchImpl } = rig()
    const chat = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const session = await chat.start('hi')
    const stopped = await chat.abort(session)
    expect(stopped.messages.at(-1)).toEqual({ role: 'notice', text: '这一轮被你停下了。' })
  })

  it('没配模型：probe 把服务给的原因翻出来；没有本机服务或会话没了也照实说', async () => {
    const { fetchImpl } = rig()
    const chat = createBuiltinChat(() => ENDPOINT, fetchImpl)
    expect(await chat.probe()).toEqual({ ok: false, message: expect.stringContaining('ANTHROPIC_API_KEY') })
    const offline = createBuiltinChat(() => null, fetchImpl)
    expect((await offline.probe()).ok).toBe(false)
    await expect(chat.open({ wsId: 'builtin', sessionId: 'gone' })).rejects.toBeInstanceOf(ChatMissing)
  })

  it('旧的快照不盖新的', async () => {
    const { fetchImpl, push } = rig()
    const chat = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const session = await chat.start('hi')
    await chat.read(session, undefined)
    push(wire(4))
    push(wire(2))
    await settle()
    const latest: ChatSnapshot | null = await chat.read(session, 0)
    expect(latest?.revision).toBe(4)
  })
})
