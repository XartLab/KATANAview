// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import keywordData from './alice-sim-keywords.json'
import { describe, expect, it } from 'vite-plus/test'
import { createAliceClient, normalizeAliceUrl } from './alice'
import { ChatGone, ChatMissing, chatBusy, type ChatSnapshot } from './chat-backend'
import { createSimAlice, withSimQuestions, type SimSchedule } from './alice-sim'
import { parseFinBrief } from '../../analysis/fin-brief/doc'

const SNAPSHOT: ChatSnapshot = {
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

  it('读快照：没变是 null，进程没在跑是 ChatGone，会话没了是 ChatMissing', async () => {
    const client = (status: number, json: unknown) =>
      createAliceClient(
        BASE,
        fakeFetch({ [`${WEB}?revision=3`]: () => ({ status, json }), [WEB]: () => ({ status, json }) }).fetchImpl,
      )
    expect(await client(200, { snapshot: SNAPSHOT }).read(SESSION)).toEqual(SNAPSHOT)
    expect(await client(200, { unchanged: true, revision: 3 }).read(SESSION, 3)).toBeNull()
    await expect(client(409, { error: 'web_not_running' }).read(SESSION)).rejects.toBeInstanceOf(ChatGone)
    await expect(client(404, { error: 'not_found' }).read(SESSION)).rejects.toBeInstanceOf(ChatMissing)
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
    expect(chatBusy('awaiting-input')).toBe(true)
    expect(chatBusy('idle')).toBe(false)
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

// 收件箱（#662）：形状照 OpenAlice 57b2f81 的 src/webui/routes/inbox.ts 与 ui/src/api/inbox.ts。
const ENTRY = {
  id: 'e1',
  ts: 1_700_000_000_000,
  workspaceId: 'ws1',
  workspaceLabel: '复盘',
  body: '# 夜盘复盘\n\n正文',
  fileRevisions: { 'notes/a.md': 'h1' },
  origin: { kind: 'interactive', sessionId: 's9', resumeId: 'r1', agent: 'claude' },
}

describe('OpenAlice 收件箱', () => {
  it('正常：新的在前一页，带分页参数；只留我们用得上的字段', async () => {
    const headless = { ...ENTRY, id: 'e0', workspaceLabel: undefined, origin: { kind: 'headless', runId: 'run-1' } }
    const { calls, fetchImpl } = fakeFetch({
      '/api/inbox/history?limit=50&before=e5': () => ({
        json: { entries: [ENTRY, headless], hasMore: true, unreadCount: 2 },
      }),
    })
    const page = await createAliceClient(BASE, fetchImpl).inbox({ limit: 50, before: 'e5' })
    expect(calls[0].url).toBe(`${BASE}/api/inbox/history?limit=50&before=e5`)
    expect(page).toEqual({
      hasMore: true,
      reports: [
        {
          id: 'e1',
          ts: ENTRY.ts,
          workspaceId: 'ws1',
          workspaceLabel: '复盘',
          body: ENTRY.body,
          origin: { kind: 'interactive', sessionId: 's9', runId: null },
        },
        {
          id: 'e0',
          ts: ENTRY.ts,
          workspaceId: 'ws1',
          workspaceLabel: null,
          body: ENTRY.body,
          origin: { kind: 'headless', sessionId: null, runId: 'run-1' },
        },
      ],
    })
  })

  it('空的收件箱是空的一页', async () => {
    const { fetchImpl } = fakeFetch({ '/api/inbox/history?': () => ({ json: { entries: [], hasMore: false } }) })
    expect(await createAliceClient(BASE, fetchImpl).inbox()).toEqual({ reports: [], hasMore: false })
  })

  it('字段缺失：缺 id、ts、workspaceId、body 的那条不认，其余照收；没有 origin 是 null', async () => {
    const { id: _id, ...noId } = ENTRY
    const { fetchImpl } = fakeFetch({
      '/api/inbox/history?': () => ({
        json: {
          entries: [
            noId,
            { ...ENTRY, ts: '昨天' },
            { ...ENTRY, workspaceId: '' },
            { ...ENTRY, body: null },
            null,
            {
              ...ENTRY,
              id: 'ok',
              origin: undefined,
            },
          ],
        },
      }),
    })
    const page = await createAliceClient(BASE, fetchImpl).inbox()
    expect(page.reports.map((report) => [report.id, report.origin])).toEqual([['ok', null]])
    // hasMore 不是 true 就当没有更多。
    expect(page.hasMore).toBe(false)
  })

  it('HTTP 错误抛出带说明的错；回来的不是一页也算错', async () => {
    const failing = fakeFetch({ '/api/inbox/history?': () => ({ status: 500, json: { error: 'store_broken' } }) })
    await expect(createAliceClient(BASE, failing.fetchImpl).inbox()).rejects.toThrow('store_broken')
    const bare = fakeFetch({ '/api/inbox/history?': () => ({ status: 502, json: null }) })
    await expect(createAliceClient(BASE, bare.fetchImpl).inbox()).rejects.toThrow('读收件箱失败：HTTP 502')
    const wrong = fakeFetch({ '/api/inbox/history?': () => ({ json: { items: [] } }) })
    await expect(createAliceClient(BASE, wrong.fetchImpl).inbox()).rejects.toThrow('读收件箱失败：HTTP 200')
  })

  it('报告引用的文件：路径与还在不在；没有的报告是错', async () => {
    const { calls, fetchImpl } = fakeFetch({
      '/api/inbox/e%201/files': () => ({
        json: {
          files: [
            { path: 'notes/a.md', revision: 'h1', available: true, href: '/api/inbox/e%201/files/0' },
            { path: 'gone.png', available: false },
            { available: true },
          ],
        },
      }),
    })
    const client = createAliceClient(BASE, fetchImpl)
    expect(await client.reportFiles('e 1')).toEqual([
      { path: 'notes/a.md', available: true },
      { path: 'gone.png', available: false },
    ])
    expect(calls[0].url).toBe(`${BASE}/api/inbox/e%201/files`)
    await expect(client.reportFiles('nope')).rejects.toThrow('not_found')
  })
})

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

  it('英文的关键词也认：说 timeline 走同一个时间线场景，和中文的结果一样', async () => {
    const { schedule, flush } = manualSchedule()
    const sim = createSimAlice(schedule)
    const session = await sim.start('show me the timeline')
    flush()
    const done = (await sim.read(session))!
    const results = done.messages.flatMap((message) => (message.role === 'toolResult' ? [message.isError] : []))
    expect(results).toEqual([false, true, false])
  })

  it('关键词表每一类都有英文的一个（alice-sim-keywords.json）', () => {
    for (const words of Object.values(keywordData)) expect(words.some((word) => /^[a-z]/.test(word))).toBe(true)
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

  it('话里有「报告」时答完往收件箱放一份报告，来源是这个会话（#662）', async () => {
    const { schedule, flush } = manualSchedule()
    const sim = createSimAlice(schedule)
    expect(await sim.inbox()).toEqual({ reports: [], hasMore: false })
    const session = await sim.start('写一份报告')
    flush(3)
    expect((await sim.inbox()).reports).toEqual([])
    flush()
    const [report] = (await sim.inbox()).reports
    expect(report.body.startsWith('# 模拟复盘报告')).toBe(true)
    expect(report.workspaceId).toBe(session.wsId)
    expect(report.origin).toEqual({ kind: 'interactive', sessionId: session.sessionId, runId: null })
    await sim.prompt(session, '再写一份报告')
    flush()
    const both = await sim.inbox({ limit: 1 })
    expect(both.reports.map((item) => item.id)).toEqual(['sim-report-2'])
    expect(both.hasMore).toBe(true)
    expect((await sim.inbox({ before: 'sim-report-2' })).reports.map((item) => item.id)).toEqual(['sim-report-1'])
    expect(await sim.inbox({ before: 'nope' })).toEqual({ reports: [], hasMore: false })
  })

  it('话里有一行以 reply: 开头：从它后面起的全文原样当回复，不走脚本（区间总结的浏览器测试用，#2189）', async () => {
    const { schedule, flush } = manualSchedule()
    const sim = createSimAlice(schedule)
    const body = '```katana-brief\n{"module":"range"}\n```'
    const session = await sim.start(`请总结这段区间，写稿。\nreply:${body}`)
    flush()
    const done = (await sim.read(session))!
    const reply = JSON.stringify(done.messages.filter((message) => message.role === 'assistant'))
    expect(reply).toContain('{\\"module\\":\\"range\\"}')
    expect(reply).not.toContain('模拟 Agent')
  })

  it('reply: 优先于提问场景：前面的数据里有「提问」两个字也原样回复（j13 区间总结，#2189）', async () => {
    const { schedule, flush } = manualSchedule()
    const sim = withSimQuestions(createSimAlice(schedule))
    const body = '```katana-brief\n{"module":"range"}\n```'
    const session = await sim.start(`请总结。\n6 互动平台回复投资者关于新产线进展的提问\nreply:${body}`)
    flush()
    const done = (await sim.read(session))!
    expect(done.requests).toEqual([])
    expect(JSON.stringify(done.messages.filter((message) => message.role === 'assistant'))).toContain(
      '{\\"module\\":\\"range\\"}',
    )
  })

  it('财务分析的请求（#3009）：按机器行交一份 module 为 financials 的稿，认得出、没有一个手写的数；同一只票再写一次关注点换一条', async () => {
    const { schedule, flush } = manualSchedule()
    const sim = createSimAlice(schedule)
    const replyOf = async (latest: string) => {
      const session = await sim.start(
        `请写财务分析。\nkatana-brief module=financials symbol=605990.XSHG latest=${latest} periods=${latest}`,
      )
      flush()
      const done = (await sim.read(session))!
      const text = done.messages
        .filter((message) => message.role === 'assistant')
        .flatMap((message) => message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])))
        .join('\n')
      const block = /```katana-brief\n([\s\S]*?)\n```/.exec(text)![1]
      const parsed = parseFinBrief(block)
      if (!parsed.ok) throw new Error('认不出')
      return parsed.doc
    }
    const q3 = await replyOf('2026-09-30')
    const h1 = await replyOf('2026-06-30')
    expect(q3.symbol).toBe('605990.XSHG')
    expect(q3.latestPeriod).toBe('2026-09-30')
    const sentences = [...q3.summary, ...q3.focus, ...q3.risks]
    // 有一句故意没有引用（看板上不显示）；别的句子都不手写数字。
    expect(sentences.filter((item) => Object.keys(item.slots).length === 0)).toHaveLength(1)
    expect(sentences.every((item) => !/[0-9%]/.test(item.text.replace(/\{[A-Za-z]+\}/g, '')))).toBe(true)
    expect(q3.focus[1].text).not.toBe(h1.focus[1].text)
  })

  it('没有的会话是 ChatMissing', async () => {
    await expect(createSimAlice().read({ wsId: 'sim', sessionId: 'nope' })).rejects.toBeInstanceOf(ChatMissing)
  })
})
