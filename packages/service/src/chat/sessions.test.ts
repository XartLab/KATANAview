// SPDX-License-Identifier: AGPL-3.0-only
import { request } from 'node:http'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { fakeChatModel } from '../dev/fake-chat-model.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { createChatEngine, MAX_SESSIONS, MAX_TITLE, type ChatEngine, type ChatSnapshot } from './engine.ts'
import { createChatService } from './route.ts'
import { createFileChatStore, createMemoryChatStore, parseStoredChat } from './session-store.ts'

// 会话历史（#3022，TSP H06）：列表、搜索、改名、删除、落盘后读回、接着聊。夹具模型（dev/fake-chat-model.ts），不连网络。
// 边界情况借 TSP（tick-stock-panel，MIT，d552e7f）backend/tests/test_custom_assistant_sessions.py 的思路自己写：
// 空表、往返、坏文件当没有、结构不对的不认、上限。

const BRIEF = '\n\n<!-- katana:brief -->\n'

const waitFor = async (engine: ChatEngine, id: string, done: (s: ChatSnapshot) => boolean) => {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const snapshot = engine.snapshot(id)
    if (snapshot && done(snapshot)) return snapshot
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到：' + JSON.stringify(engine.snapshot(id)))
}
const idle = (engine: ChatEngine, id: string) => waitFor(engine, id, (s) => s.phase === 'idle')

/** 手拨的钟：每次读加 1 秒，最后更新的先后是确定的。 */
const clock = (start = 1_700_000_000_000) => {
  let at = start
  return () => (at += 1000)
}

describe('会话列表', () => {
  it('没有会话是空表；有了按最后更新排，标题是第一句话的第一行（去掉页面附的说明），条数只算人和 Agent 的话', async () => {
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 1 }), now: clock() })
    expect(engine.list()).toEqual([])
    const a = engine.create(`看看自选\n第二行${BRIEF}说明里的字`, []).id
    await idle(engine, a)
    const b = engine.create('tool:watchlists 读一下', [
      { name: 'watchlists', description: 'read', inputSchema: { type: 'object' } },
    ]).id
    const waiting = await waitFor(engine, b, (s) => s.pendingTools.length > 0)
    engine.toolResult(b, waiting.pendingTools[0]!.id, { text: '[]', isError: false })
    await idle(engine, b)
    const rows = engine.list()
    expect(rows.map((row) => row.id)).toEqual([b, a])
    expect(rows[1]).toMatchObject({ title: '看看自选', titled: false, messages: 2, phase: 'idle', match: null })
    expect(rows[1]!.agent).toBe('fixture/fixture-1')
    // b：人一句、Agent 两段（调工具那段与回答），工具结果不算。
    expect(rows[0]!.messages).toBe(3)
    expect(rows[0]!.updatedAt).toBeGreaterThan(rows[1]!.updatedAt)
    expect(rows[0]!.createdAt).toBeGreaterThan(rows[1]!.createdAt)
  })

  it('正在写的会话 phase 是 working（列表上亮灯），写完回到 idle', async () => {
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 40 }) })
    const id = engine.create('hello', []).id
    expect(engine.list()[0]).toMatchObject({ id, phase: 'working' })
    await idle(engine, id)
    expect(engine.list()[0]).toMatchObject({ id, phase: 'idle' })
  })

  it('搜标题与内容，不分大小写；内容命中带出那一段，标题命中不带；附在后面的说明不算', async () => {
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 1 }), now: clock() })
    const a = engine.create(`茅台的封单${BRIEF}SECRETWORD`, []).id
    await idle(engine, a)
    const b = engine.create('第一句', []).id
    await idle(engine, b)
    engine.prompt(b, `前面有很多很多很多很多很多很多很多很多的字，然后说到 Kweichow 茅台，后面还有一些字`)
    await waitFor(engine, b, (s) => s.phase === 'idle' && s.messages.length === 4)
    expect(engine.list('茅台').map((row) => row.id)).toEqual([b, a])
    const [hitB, hitA] = engine.list('茅台')
    expect(hitA!.match).toBeNull()
    expect(hitB!.match).toMatch(/^…/)
    expect(hitB!.match).toContain('茅台')
    expect(engine.list('kweichow')[0]!.id).toBe(b)
    // Agent 的回答也搜得到（夹具回 "Fixture reply to: …"）。
    expect(engine.list('FIXTURE REPLY').length).toBe(2)
    expect(engine.list('secretword')).toEqual([])
    expect(engine.list('没有这个词')).toEqual([])
    expect(engine.list('   ').length).toBe(2)
  })

  it('改名：去掉多余空白、截到上限；空白改回第一句话；不改最后更新的顺序；没有的会话是 null', async () => {
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 1 }), now: clock() })
    const a = engine.create('一', []).id
    await idle(engine, a)
    const b = engine.create('二', []).id
    await idle(engine, b)
    expect(engine.rename(a, '  早盘   复盘 ')).toMatchObject({ title: '早盘 复盘', titled: true })
    expect(engine.list().map((row) => row.id)).toEqual([b, a])
    expect(engine.list('早盘')[0]!.id).toBe(a)
    const long = engine.rename(a, '长'.repeat(MAX_TITLE + 20))!
    expect(long.title).toBe(`${'长'.repeat(MAX_TITLE - 1)}…`)
    expect(engine.rename(a, '   ')).toMatchObject({ title: '一', titled: false })
    expect(engine.rename('nope', 'x')).toBeNull()
  })

  it('删除：正在写的先停下，列表与快照里都没了，订着的流收到结束；再删是 false', async () => {
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 50 }) })
    const id = engine.create('hello', []).id
    let ended = 0
    const frames: ChatSnapshot[] = []
    engine.watch(
      id,
      (snapshot) => frames.push(snapshot),
      () => (ended += 1),
    )
    await waitFor(engine, id, (s) => s.streamingMessage !== null)
    expect(engine.remove(id)).toBe(true)
    expect(ended).toBe(1)
    expect(engine.snapshot(id)).toBeNull()
    expect(engine.list()).toEqual([])
    const seen = frames.length
    await new Promise((resolve) => setTimeout(resolve, 120))
    expect(frames.length).toBe(seen)
    expect(engine.remove(id)).toBe(false)
  })

  it(`超过 ${MAX_SESSIONS} 个丢最后更新最早的那个`, async () => {
    const store = createMemoryChatStore()
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 0 }), now: clock(), store })
    const ids: string[] = []
    for (let i = 0; i <= MAX_SESSIONS; i += 1) {
      const id = engine.create(`第 ${i} 个`, []).id
      ids.push(id)
      await idle(engine, id)
    }
    // 最后一个建的时候第一个已经写完：总数回到上限，丢的是第一个，落盘的也删了。
    const id = engine.create('再来一个', []).id
    await idle(engine, id)
    const rows = engine.list()
    expect(rows.length).toBe(MAX_SESSIONS)
    expect(rows.some((row) => row.id === ids[0])).toBe(false)
    expect(rows.some((row) => row.id === ids[1])).toBe(false)
    expect(store.files.has(ids[0]!)).toBe(false)
    expect(store.files.size).toBe(MAX_SESSIONS)
  })
})

describe('落盘与读回', () => {
  it('服务重启后：列表、标题、消息都在；接着聊按记下的凭据重新取模型', async () => {
    const store = createMemoryChatStore()
    const first = createChatEngine({ model: fakeChatModel({ stepMs: 1 }), now: clock(), store })
    const id = first.create('hello', [], undefined, 'my-key').id
    await idle(first, id)
    first.rename(id, '问候')
    const before = first.snapshot(id)!

    const asked: (string | null)[] = []
    const second = createChatEngine({
      store,
      resolve: (credential) => {
        asked.push(credential)
        return fakeChatModel({ stepMs: 1 })
      },
    })
    expect(second.list()).toMatchObject([{ id, title: '问候', titled: true, messages: 2, phase: 'idle' }])
    const after = second.snapshot(id)!
    expect(after.messages).toEqual(before.messages)
    expect(after.agent).toBe('fixture/fixture-1')
    expect(asked).toEqual([])
    second.prompt(id, 'again')
    const done = await waitFor(second, id, (s) => s.phase === 'idle' && s.messages.length === 4)
    expect(asked).toEqual(['my-key'])
    expect(JSON.stringify(done.messages.at(-1))).toContain('Fixture reply to: again')
  })

  it('落盘时还在写的一轮：读回时留一条 interrupted 提示，阶段是 idle，人能接着聊', async () => {
    const store = createMemoryChatStore()
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 1 }), store })
    const id = engine.create('tool:watchlists', [{ name: 'watchlists', description: 'r', inputSchema: {} }]).id
    const waiting = await waitFor(engine, id, (s) => s.pendingTools.length > 0)
    // 交回工具结果是一个落点：这时这一轮还没写完（working）。
    engine.toolResult(id, waiting.pendingTools[0]!.id, { text: '[]', isError: false })
    expect(store.files.get(id)!.phase).toBe('working')

    const again = createChatEngine({ store, resolve: () => fakeChatModel({ stepMs: 1 }) })
    const snapshot = again.snapshot(id)!
    expect(snapshot.phase).toBe('idle')
    expect(snapshot.messages.at(-1)).toMatchObject({ role: 'notice', code: 'interrupted' })
  })

  it('人刚发出的话就落盘：写回答时服务停了，读回时问题还在，后面接 interrupted', async () => {
    const store = createMemoryChatStore()
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 1 }), store })
    const id = engine.create('hello', []).id
    await idle(engine, id)
    engine.prompt(id, '第二个问题 pace:2000')
    await waitFor(engine, id, (s) => s.streamingMessage !== null)
    const again = createChatEngine({ store, resolve: () => fakeChatModel({ stepMs: 1 }) })
    const messages = again.snapshot(id)!.messages
    expect(messages.at(-2)).toMatchObject({ role: 'user', content: '第二个问题 pace:2000' })
    expect(messages.at(-1)).toMatchObject({ role: 'notice', code: 'interrupted' })
    engine.abort(id)
  })

  it('模型取不到了：接着聊停在 failed，写明原因，不编回答', async () => {
    const store = createMemoryChatStore()
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 1 }), store })
    const id = engine.create('hello', []).id
    await idle(engine, id)
    const again = createChatEngine({ store, resolve: () => null })
    const after = again.prompt(id, 'more')!
    expect(after.phase).toBe('failed')
    expect(after.error).toContain('not configured')
    expect(JSON.stringify(after.messages)).not.toContain('Fixture reply to: more')
  })

  it('删掉的会话落盘的也删；改名也落盘', async () => {
    const store = createMemoryChatStore()
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 1 }), store })
    const id = engine.create('hello', []).id
    await idle(engine, id)
    engine.rename(id, '新名字')
    expect(store.files.get(id)!.title).toBe('新名字')
    engine.remove(id)
    expect(store.files.has(id)).toBe(false)
    expect(createChatEngine({ store }).list()).toEqual([])
  })
})

describe('文件存储', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  const temp = () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-chat-'))
    dirs.push(dir)
    return join(dir, 'sessions')
  }

  it('往返：没有目录是空表；写了读得回；删了就没了；不留临时文件', async () => {
    const dir = temp()
    const store = createFileChatStore(dir)
    expect(store.load()).toEqual([])
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 1 }), store })
    const id = engine.create('hello', []).id
    await idle(engine, id)
    expect(readdirSync(dir)).toEqual([`${id}.json`])
    expect(createChatEngine({ store: createFileChatStore(dir) }).list()[0]).toMatchObject({ id, title: 'hello' })
    store.remove(id)
    expect(store.load()).toEqual([])
  })

  it('坏文件当没有、不阻断：不是 JSON、结构不对、文件名与 id 对不上的都不认', () => {
    const dir = temp()
    const store = createFileChatStore(dir)
    const good = {
      id: 'good-1',
      title: null,
      createdAt: 1,
      updatedAt: 2,
      credential: null,
      agent: 'x/y',
      tools: [],
      messages: [{ role: 'user', content: 'hi', timestamp: 1 }],
      history: [{ role: 'user', content: 'hi' }],
      phase: 'idle',
      error: null,
    }
    store.save(parseStoredChat(good)!)
    writeFileSync(join(dir, 'broken.json'), '{not json')
    writeFileSync(join(dir, 'no-id.json'), JSON.stringify({ ...good, id: 7 }))
    writeFileSync(join(dir, 'other.json'), JSON.stringify({ ...good, id: 'good-2' }))
    writeFileSync(join(dir, 'notes.txt'), 'x')
    expect(store.load().map((chat) => chat.id)).toEqual(['good-1'])
    expect(parseStoredChat({ ...good, messages: 'x' })).toBeNull()
    expect(parseStoredChat({ ...good, id: '../escape' })).toBeNull()
    expect(parseStoredChat({ ...good, phase: 'weird' })!.phase).toBe('idle')
  })
})

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const running: Service[] = []

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
})

async function start(chat: ReturnType<typeof createChatService>) {
  const service = createService({ token: TOKEN, allowedOrigins: [ORIGIN], version: 't', chat })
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

describe('HTTP 接口', () => {
  it('GET 列表与搜索、POST …/title 改名、DELETE 删除；坏请求 400、没有的会话 404', async () => {
    const store = createMemoryChatStore()
    const chat = createChatService({ ok: true, model: fakeChatModel({ stepMs: 1 }) }, { store })
    const { call } = await start(chat)
    expect((await call('/chat/sessions')).json).toEqual({ sessions: [] })
    const id = (await call('/chat/sessions', 'POST', { prompt: '看看 茅台', tools: [] })).json!.id as string
    await idle(chat.engine, id)
    expect((await call('/chat/sessions')).json!.sessions).toMatchObject([{ id, title: '看看 茅台', messages: 2 }])
    expect((await call(`/chat/sessions?q=${encodeURIComponent('茅台')}`)).json!.sessions.length).toBe(1)
    expect((await call('/chat/sessions?q=nothing')).json!.sessions).toEqual([])

    expect((await call(`/chat/sessions/${id}/title`, 'POST', { title: 1 })).status).toBe(400)
    expect((await call('/chat/sessions/none/title', 'POST', { title: 'x' })).status).toBe(404)
    const renamed = await call(`/chat/sessions/${id}/title`, 'POST', { title: '复盘' })
    expect(renamed.json).toMatchObject({ session: { id, title: '复盘', titled: true } })

    expect((await call('/chat/sessions/none', 'DELETE')).status).toBe(404)
    // 读回的会话 revision 从 0 数：没带 revision 的读也要回快照，不是「没变」。
    const restored = createChatService({ ok: true, model: fakeChatModel({ stepMs: 1 }) }, { store })
    const again = await start(restored)
    expect((await again.call(`/chat/sessions/${id}`)).json!.snapshot.revision).toBe(0)
    expect((await again.call(`/chat/sessions/${id}?revision=0`)).json).toEqual({ unchanged: true })

    expect((await call(`/chat/sessions/${id}`, 'DELETE')).json).toEqual({ ok: true })
    expect((await call(`/chat/sessions/${id}`)).status).toBe(404)
    expect((await call('/chat/sessions')).json).toEqual({ sessions: [] })
    expect((await call('/chat/sessions', 'PUT')).status).toBe(405)
  })

  it('SSE 接回：写到一半再订，第一帧就是写到哪的全貌，之后接着收到写完；会话删了流就断', async () => {
    const chat = createChatService({ ok: true, model: fakeChatModel({ stepMs: 30 }) })
    const { port, call } = await start(chat)
    const id = (await call('/chat/sessions', 'POST', { prompt: 'stream me', tools: [] })).json!.id as string
    await waitFor(chat.engine, id, (s) => s.streamingMessage !== null)
    const listen = (stopWhenIdle: boolean) => {
      const frames: ChatSnapshot[] = []
      const done = new Promise<{ frames: ChatSnapshot[]; ended: boolean }>((resolve, reject) => {
        const outgoing = request(
          { host: '127.0.0.1', port, path: `/chat/sessions/${id}/events`, headers: goodHeaders(port, ORIGIN, TOKEN) },
          (response) => {
            let buffer = ''
            response.on('data', (chunk: Buffer) => {
              buffer += chunk.toString('utf8')
              for (let cut = buffer.indexOf('\n\n'); cut >= 0; cut = buffer.indexOf('\n\n')) {
                frames.push(JSON.parse(buffer.slice(buffer.indexOf('data: ') + 6, cut)) as ChatSnapshot)
                buffer = buffer.slice(cut + 2)
              }
              if (stopWhenIdle && frames.at(-1)?.phase === 'idle') {
                outgoing.destroy()
                resolve({ frames, ended: false })
              }
            })
            response.on('end', () => resolve({ frames, ended: true }))
          },
        )
        outgoing.on('error', (error) => (frames.length ? resolve({ frames, ended: false }) : reject(error)))
        outgoing.end()
      })
      return done
    }
    const { frames } = await listen(true)
    // 第一帧是写到一半的（有 streamingMessage），revision 只增不减，最后是完整的一句，没有重复的字。
    expect(frames[0]!.streamingMessage).not.toBeNull()
    expect(frames.every((frame, at) => at === 0 || frame.revision >= frames[at - 1]!.revision)).toBe(true)
    const final = frames.at(-1)!
    const said = JSON.stringify(final.messages.at(-1))
    expect(said).toContain('Fixture reply to: stream me')
    expect(said.split('stream me').length).toBe(2)

    const watching = listen(false)
    await new Promise((resolve) => setTimeout(resolve, 50))
    await call(`/chat/sessions/${id}`, 'DELETE')
    expect((await watching).ended).toBe(true)
  })
})

// #3023 评审 P1：两台设备同时开着一个有待执行工具调用的会话，同一个调用只许一处执行。服务原子认领：先认领的执行，别处看到「已被认领」。
describe('工具调用的认领', () => {
  it('先认领的拿到，别的页面被拒；同一页面再认领还是它的；快照里标出已被认领；只收认领者交回的结果', async () => {
    const engine = createChatEngine({ model: fakeChatModel({ stepMs: 1 }) })
    const id = engine.create('tool:watchlists', [{ name: 'watchlists', description: 'r', inputSchema: {} }]).id
    const waiting = await waitFor(engine, id, (s) => s.pendingTools.length > 0)
    const callId = waiting.pendingTools[0]!.id
    expect(waiting.pendingTools[0]!.claimed).toBe(false)
    expect(engine.claim(id, callId, 'page-a')).toBe('ok')
    expect(engine.claim(id, callId, 'page-b')).toBe('taken')
    expect(engine.claim(id, callId, 'page-a')).toBe('ok')
    expect(engine.claim(id, 'nope', 'page-a')).toBeNull()
    expect(engine.snapshot(id)!.pendingTools[0]!.claimed).toBe(true)
    expect(engine.toolResult(id, callId, { text: '[]', isError: false }, 'page-b')).toBe('taken')
    expect(engine.toolResult(id, callId, { text: '[]', isError: false }, 'page-a')).not.toBeNull()
    await idle(engine, id)
  })

  it('HTTP：POST …/claim 先到 200、后到 409、没有这个调用 404', async () => {
    const chat = createChatService({ ok: true, model: fakeChatModel({ stepMs: 1 }) })
    const { call } = await start(chat)
    const tools = [{ name: 'watchlists', description: 'r', inputSchema: { type: 'object' } }]
    const id = (await call('/chat/sessions', 'POST', { prompt: 'tool:watchlists', tools })).json!.id as string
    const waiting = await waitFor(chat.engine, id, (s) => s.pendingTools.length > 0)
    const callId = waiting.pendingTools[0]!.id
    expect((await call(`/chat/sessions/${id}/claim`, 'POST', { callId, owner: 'a' })).status).toBe(200)
    expect((await call(`/chat/sessions/${id}/claim`, 'POST', { callId, owner: 'b' })).status).toBe(409)
    expect((await call(`/chat/sessions/${id}/claim`, 'POST', { callId: 'zz', owner: 'a' })).status).toBe(404)
    expect(
      (await call(`/chat/sessions/${id}/tool-result`, 'POST', { callId, owner: 'b', text: '', isError: false })).status,
    ).toBe(409)
    expect(
      (await call(`/chat/sessions/${id}/tool-result`, 'POST', { callId, owner: 'a', text: '[]', isError: false }))
        .status,
    ).toBe(200)
  })
})
