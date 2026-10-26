// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { AliceGone, AliceMissing, aliceBusy, createAliceClient, normalizeAliceUrl, type AliceSnapshot } from './alice'
import { createSimAlice, type SimSchedule } from './alice-sim'

const SNAPSHOT: AliceSnapshot = {
  agent: 'claude',
  phase: 'idle',
  messages: [],
  streamingMessage: null,
  requests: [],
  error: null,
  revision: 3,
}

/** 记下请求、按路径回话的假 fetch。 */
function fakeFetch(routes: Record<string, (init?: RequestInit) => { status?: number; json: unknown }>) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const key = Object.keys(routes).find((path) => url.endsWith(path))
    const reply = key ? routes[key](init) : { status: 404, json: { error: 'not_found' } }
    return new Response(JSON.stringify(reply.json), { status: reply.status ?? 200 })
  }
  return { calls, fetchImpl }
}

const SESSION = { wsId: 'ws 1', sessionId: 's1' }
const BASE = 'http://127.0.0.1:47331'
const WEB = '/api/workspaces/ws%201/sessions/s1/web'

describe('OpenAlice 客户端', () => {
  it('地址只留 origin', () => {
    expect(normalizeAliceUrl(' http://127.0.0.1:47331/app?x=1 ')).toBe('http://127.0.0.1:47331')
    expect(normalizeAliceUrl('ftp://x')).toBeNull()
    expect(normalizeAliceUrl('不是地址')).toBeNull()
  })

  it('探版本走公开接口，不顺带查新版本', async () => {
    const { calls, fetchImpl } = fakeFetch({ '/api/version?currentOnly=1': () => ({ json: { current: '1.2.3' } }) })
    expect(await createAliceClient(BASE, fetchImpl).probe()).toEqual({ ok: true, version: '1.2.3' })
    expect(calls[0].url).toBe(`${BASE}/api/version?currentOnly=1`)
    const down = createAliceClient(BASE, async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await down.probe()).toEqual({ ok: false, message: 'Failed to fetch' })
  })

  it('新对话：quick-chat 带上 surface webpi，拿回工作区与会话 id', async () => {
    const { calls, fetchImpl } = fakeFetch({
      '/api/workspaces/quick-chat': () => ({
        json: { workspace: { id: 'ws 1' }, session: { sessionId: 's1', wsId: 'ws 1' } },
      }),
    })
    expect(await createAliceClient(BASE, fetchImpl).start('你好')).toEqual(SESSION)
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({ prompt: '你好', surface: 'webpi' })
  })

  it('读快照：没变是 null，进程没在跑是 AliceGone，会话没了是 AliceMissing', async () => {
    const client = (status: number, json: unknown) =>
      createAliceClient(
        BASE,
        fakeFetch({ [`${WEB}?revision=3`]: () => ({ status, json }), [WEB]: () => ({ status, json }) }).fetchImpl,
      )
    expect(await client(200, { snapshot: SNAPSHOT }).read(SESSION)).toEqual(SNAPSHOT)
    expect(await client(200, { unchanged: true, revision: 3 }).read(SESSION, 3)).toBeNull()
    await expect(client(409, { error: 'web_not_running' }).read(SESSION)).rejects.toBeInstanceOf(AliceGone)
    await expect(client(404, { error: 'not_found' }).read(SESSION)).rejects.toBeInstanceOf(AliceMissing)
  })

  it('发问、停止、回答都回新快照；出错时带上它给的说明', async () => {
    const { calls, fetchImpl } = fakeFetch({
      [`${WEB}/prompt`]: () => ({ json: { ok: true, snapshot: SNAPSHOT } }),
      [`${WEB}/respond`]: () => ({ status: 409, json: { error: 'web_respond_failed', message: 'unknown option' } }),
    })
    const client = createAliceClient(BASE, fetchImpl)
    expect(await client.prompt(SESSION, '再看看')).toEqual(SNAPSHOT)
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({ message: '再看看' })
    await expect(client.respond(SESSION, 'r1', 'x')).rejects.toThrow('unknown option')
    // 说明不是字符串（比如一个对象）时退回 HTTP 状态，不写成 [object Object]。
    const odd = createAliceClient(
      BASE,
      fakeFetch({ [`${WEB}/abort`]: () => ({ status: 500, json: { error: { code: 'x' } } }) }).fetchImpl,
    )
    await expect(odd.abort(SESSION)).rejects.toThrow('停止失败：HTTP 500')
  })

  it('等人回答也算在一轮里', () => {
    expect(aliceBusy('awaiting-input')).toBe(true)
    expect(aliceBusy('idle')).toBe(false)
  })
})

/** 手动拨的定时：flush 把排着的一步一步跑完（跑的时候又排进来的也跑）。 */
function manualSchedule() {
  let queue: (() => void)[] = []
  const schedule: SimSchedule = (_ms, run) => {
    queue.push(run)
    return () => {
      queue = queue.filter((item) => item !== run)
    }
  }
  const flush = (limit = 1000) => {
    for (let i = 0; i < limit && queue.length; i++) queue.shift()!()
  }
  return { schedule, flush, pending: () => queue.length }
}

describe('模拟 Agent', () => {
  it('一轮：用户的话、思考与工具调用、工具结果、写完的回复，最后回到 idle', async () => {
    const { schedule, flush } = manualSchedule()
    const sim = createSimAlice(schedule)
    const session = await sim.start('看看工作区')
    expect((await sim.read(session))!.phase).toBe('working')
    flush(3)
    const middle = (await sim.read(session))!
    expect(middle.streamingMessage?.role).toBe('assistant')
    flush()
    const done = (await sim.read(session))!
    expect(done.phase).toBe('idle')
    expect(done.streamingMessage).toBeNull()
    expect(done.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'toolResult', 'assistant'])
    expect(await sim.read(session, done.revision)).toBeNull()
  })

  it('话里有「时间线」：3 次工具调用，第 2 次失败，先有调用、隔一段才有结果，时间戳按步递增', async () => {
    const { schedule, flush } = manualSchedule()
    const sim = createSimAlice(schedule)
    const session = await sim.start('跑一遍时间线')
    // 第一次调用刚发出去：有调用、还没有结果。
    flush(2)
    const early = (await sim.read(session))!
    expect(early.messages.map((message) => message.role)).toEqual(['user', 'assistant'])
    flush()
    const done = (await sim.read(session))!
    expect(done.phase).toBe('idle')
    expect(done.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'toolResult',
      'assistant',
      'toolResult',
      'assistant',
      'toolResult',
      'assistant',
    ])
    const results = done.messages.flatMap((message) => (message.role === 'toolResult' ? [message.isError] : []))
    expect(results).toEqual([false, true, false])
    const stamps = done.messages.map((message) => message.timestamp ?? NaN)
    expect(stamps.every((stamp, index) => index === 0 || stamp >= stamps[index - 1])).toBe(true)
    expect(done.messages.at(-1)).toMatchObject({ role: 'assistant' })
  })

  it('话里有「确认」时停在权限卡上，回答之后接着走；拒绝留一条提示', async () => {
    const { schedule, flush, pending } = manualSchedule()
    const sim = createSimAlice(schedule)
    const session = await sim.start('需要确认一下自选')
    flush()
    const waiting = (await sim.read(session))!
    expect(waiting.phase).toBe('awaiting-input')
    expect(waiting.requests[0].options.map((option) => option.id)).toEqual(['allow', 'deny'])
    expect(pending()).toBe(0)
    await expect(sim.respond(session, waiting.requests[0].id, 'maybe')).rejects.toThrow('没有这个选项')
    await sim.respond(session, waiting.requests[0].id, 'deny')
    flush()
    const done = (await sim.read(session))!
    expect(done.phase).toBe('idle')
    expect(done.requests).toEqual([])
    expect(done.messages.some((message) => message.role === 'notice')).toBe(true)
  })

  it('停止：剩下的步骤不再走，留一条提示，可以接着问', async () => {
    const { schedule, flush, pending } = manualSchedule()
    const sim = createSimAlice(schedule)
    const session = await sim.start('看看')
    flush(4)
    const stopped = await sim.abort(session)
    expect(stopped.phase).toBe('idle')
    expect(stopped.streamingMessage).toBeNull()
    expect(stopped.messages.at(-1)).toMatchObject({ role: 'notice' })
    expect(pending()).toBe(0)
    await sim.prompt(session, '再来')
    expect((await sim.read(session))!.phase).toBe('working')
  })

  it('没有的会话是 AliceMissing', async () => {
    await expect(createSimAlice().read({ wsId: 'sim', sessionId: 'nope' })).rejects.toBeInstanceOf(AliceMissing)
  })
})
