// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { activateLocale } from '../../i18n/i18n'
import { SOURCE_LOCALE } from '../../i18n/locale'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createBuiltinChat, setBuiltinToolHost } from './builtin-chat'
import { ChatGone, ChatMissing, type ChatSnapshot } from './chat-backend'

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
    // 服务的认领（#3023）：这里只有一个页面，总是认领成功。
    if (path === '/chat/sessions/s1/claim') return Response.json({ claimed: true })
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
    // 交回时带上这个页面的标识（认领时用的同一个，#3023）。
    expect(JSON.parse(bodyOf(posted[0]!.init))).toEqual({
      callId: 'c1',
      owner: expect.any(String),
      text: '["BTC"]',
      isError: false,
    })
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
    // 切到英文验证「按 id 翻译」：中文界面直接用服务随消息带来的源文。
    await activateLocale('en')
    expect(await chat.probe()).toEqual({ ok: false, message: expect.stringContaining('ANTHROPIC_API_KEY') })
    await activateLocale(SOURCE_LOCALE)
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

// 会话历史（#3022，TSP H06）：清单、改名、删除走服务；流断了不信缓存；服务重启后 revision 从头数时交给面板重开。
describe('自带对话后端的会话目录与接回', () => {
  const row = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    title: `t-${id}`,
    titled: false,
    createdAt: 1,
    updatedAt: 2,
    messages: 2,
    phase: 'idle',
    agent: 'fixture/fixture-1',
    match: null,
    ...extra,
  })

  it('列表带关键字，结构不对的行不认；改名与删除发对的请求；删掉以后读是「没了」', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const fetchImpl = async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const path = url.slice(ENDPOINT.url.length)
      if (path.startsWith('/chat/sessions?') || path === '/chat/sessions')
        return Response.json({ sessions: [row('a', { phase: 'working', match: '…命中…' }), { id: 7 }, row('b')] })
      if (path === '/chat/sessions/a/title' && init?.method === 'POST') return Response.json({ session: row('a') })
      if (path === '/chat/sessions/a' && init?.method === 'DELETE') return Response.json({ ok: true })
      if (path === '/chat/sessions/gone' && init?.method === 'DELETE')
        return Response.json({ error: 'not_found' }, { status: 404 })
      return Response.json({ error: 'not_found' }, { status: 404 })
    }
    const chat = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const directory = chat.directory!
    const rows = await directory.list(' 茅台 ')
    expect(calls.at(-1)!.url).toBe(`${ENDPOINT.url}/chat/sessions?q=${encodeURIComponent('茅台')}`)
    expect(rows.map((item) => item.session)).toEqual([
      { wsId: 'builtin', sessionId: 'a' },
      { wsId: 'builtin', sessionId: 'b' },
    ])
    expect(rows[0]).toMatchObject({ phase: 'working', match: '…命中…', messages: 2 })
    await directory.list('')
    expect(calls.at(-1)!.url).toBe(`${ENDPOINT.url}/chat/sessions`)

    await directory.rename({ wsId: 'builtin', sessionId: 'a' }, '复盘')
    expect(calls.at(-1)!.url).toBe(`${ENDPOINT.url}/chat/sessions/a/title`)
    expect(calls.at(-1)!.init?.method).toBe('POST')
    expect(JSON.parse(bodyOf(calls.at(-1)!.init))).toEqual({ title: '复盘' })

    await directory.remove({ wsId: 'builtin', sessionId: 'a' })
    expect(calls.at(-1)!.init?.method).toBe('DELETE')
    await expect(chat.read({ wsId: 'builtin', sessionId: 'a' })).rejects.toBeInstanceOf(ChatMissing)
    // 另一处先删了（404）也算删掉了。
    await expect(directory.remove({ wsId: 'builtin', sessionId: 'gone' })).resolves.toBeUndefined()
  })

  it('流断了：下一次读不信缓存，重新取；服务连不上就把原因抛给面板，不停在旧快照上', async () => {
    let up = true
    let close: () => void = () => {}
    const fetchImpl = async (url: string, init?: RequestInit) => {
      if (!up) throw new TypeError('Failed to fetch')
      const path = url.slice(ENDPOINT.url.length)
      if (path === '/chat/sessions/s1') return Response.json({ snapshot: wire(3) })
      if (path === '/chat/sessions/s1/events') {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            let open = true
            close = () => {
              if (open) controller.close()
              open = false
            }
            init?.signal?.addEventListener('abort', close)
          },
        })
        return new Response(body)
      }
      return Response.json({ error: 'not_found' }, { status: 404 })
    }
    const chat = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const session = { wsId: 'builtin', sessionId: 's1' }
    expect((await chat.read(session))?.revision).toBe(3)
    expect(await chat.read(session, 3)).toBeNull()
    up = false
    close()
    await settle()
    await expect(chat.read(session, 3)).rejects.toThrow('Failed to fetch')
  })

  it('服务重启过（读回的会话 revision 比面板收过的小）：抛 ChatGone，面板重开后收新的', async () => {
    let revision = 40
    let close: () => void = () => {}
    const fetchImpl = async (url: string, init?: RequestInit) => {
      const path = url.slice(ENDPOINT.url.length)
      if (path === '/chat/sessions/s1') return Response.json({ snapshot: wire(revision, { phase: 'idle' }) })
      if (path === '/chat/sessions/s1/events') {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            let open = true
            close = () => {
              if (open) controller.close()
              open = false
            }
            init?.signal?.addEventListener('abort', close)
          },
        })
        return new Response(body)
      }
      return Response.json({ error: 'not_found' }, { status: 404 })
    }
    const chat = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const session = { wsId: 'builtin', sessionId: 's1' }
    expect((await chat.read(session))?.revision).toBe(40)
    revision = 2
    close()
    await settle()
    await expect(chat.read(session, 40)).rejects.toBeInstanceOf(ChatGone)
    expect((await chat.open(session)).revision).toBe(2)
  })

  it('服务报 interrupted 的提示翻成界面的话', async () => {
    const fetchImpl = async (url: string) =>
      url.endsWith('/chat/sessions/s1')
        ? Response.json({
            snapshot: wire(1, {
              phase: 'idle',
              messages: [{ role: 'notice', text: 'interrupted', code: 'interrupted', timestamp: 5 }],
            }),
          })
        : Response.json({ error: 'not_found' }, { status: 404 })
    const chat = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const snapshot = await chat.open({ wsId: 'builtin', sessionId: 's1' })
    expect(snapshot.messages[0]).toMatchObject({ role: 'notice', timestamp: 5 })
    expect((snapshot.messages[0] as { text: string }).text).toContain('没写完')
  })
})

// #3023 评审 P2：流断后第一次重取就失败（服务还没起来），收过的 revision 不能跟着丢：服务回来后 revision 从头数，照样交给面板重开。
describe('自带对话后端：重启期间重取失败也记着收过的 revision', () => {
  it('40 → 重取失败 → 服务回来是 2：抛 ChatGone，不停在旧快照上', async () => {
    let up = true
    let revision = 40
    let close: () => void = () => {}
    const fetchImpl = async (url: string, init?: RequestInit) => {
      if (!up) throw new TypeError('Failed to fetch')
      const path = url.slice(ENDPOINT.url.length)
      if (path === '/chat/sessions/s1') return Response.json({ snapshot: wire(revision, { phase: 'idle' }) })
      if (path === '/chat/sessions/s1/events') {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            let open = true
            close = () => {
              if (open) controller.close()
              open = false
            }
            init?.signal?.addEventListener('abort', close)
          },
        })
        return new Response(body)
      }
      return Response.json({ error: 'not_found' }, { status: 404 })
    }
    const chat = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const session = { wsId: 'builtin', sessionId: 's1' }
    expect((await chat.read(session))?.revision).toBe(40)
    up = false
    close()
    await settle()
    await expect(chat.read(session, 40)).rejects.toThrow('Failed to fetch')
    await settle()
    up = true
    revision = 2
    await expect(chat.read(session, 40)).rejects.toBeInstanceOf(ChatGone)
    expect((await chat.open(session)).revision).toBe(2)
  })
})

// #3023 评审 P1：两台设备（两个后端实例）收到同一个待执行的工具调用，只有先向服务认领成功的那个执行；另一个在快照里标「在另一处执行」。
describe('自带对话后端：工具调用先认领再执行', () => {
  it('两个页面收到同一个调用：工具只跑一次，没认领到的那边快照里 elsewhere 是 1', async () => {
    const owners: string[] = []
    const results: string[] = []
    const pending = wire(3, { pendingTools: [{ id: 'call-1', name: 'watchlists', arguments: { args: [] } }] })
    const fetchImpl = async (url: string, init?: RequestInit) => {
      const path = url.slice(ENDPOINT.url.length)
      if (path === '/chat/sessions/s1') return Response.json({ snapshot: pending })
      if (path === '/chat/sessions/s1/claim') {
        const owner = (JSON.parse(bodyOf(init)) as { owner: string }).owner
        if (owners.length === 0) owners.push(owner)
        return owners[0] === owner
          ? Response.json({ claimed: true })
          : Response.json({ error: 'taken' }, { status: 409 })
      }
      if (path === '/chat/sessions/s1/tool-result') {
        results.push(bodyOf(init))
        return Response.json({ snapshot: wire(4) })
      }
      return Response.json({ error: 'not_found' }, { status: 404 })
    }
    let runs = 0
    setBuiltinToolHost({
      specs: () => [],
      allSpecs: () => [],
      run: async () => {
        runs += 1
        return { text: '[]', isError: false }
      },
    })
    const a = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const b = createBuiltinChat(() => ENDPOINT, fetchImpl)
    const session = { wsId: 'builtin', sessionId: 's1' }
    await Promise.all([a.open(session), b.open(session)])
    await settle()
    expect(runs).toBe(1)
    expect(results).toHaveLength(1)
    expect(JSON.parse(results[0]!)).toMatchObject({ callId: 'call-1', owner: owners[0] })
    // 没认领到的那一边：再取一次快照，标出有一个调用在别处执行。
    const snapshots = await Promise.all([a.open(session), b.open(session)])
    expect(snapshots.map((snapshot) => snapshot.elsewhere ?? 0).sort((x, y) => x - y)).toEqual([0, 1])
  })
})
