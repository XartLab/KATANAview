// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import { ChatMissing } from './chat-backend'
import { createMcpChat, mcpBackendId, type McpRecipient } from './mcp-chat'

// MCP 对话后端（UI-only HTTP，见 packages/service/src/mcp/mailbox.ts）：
// 页面只经运行 token 发请求，请求体只带令牌名字 + 发放时刻，明文令牌永不出现。
// 服务用假 fetch 代替，按契约回 {session}/{snapshot}/{unchanged} 与各状态码。

const ENDPOINT = { url: 'http://127.0.0.1:7731', token: 'service-token' }
const RECIPIENT: McpRecipient = { name: 'claude-code', createdAt: 100 }
const session = { wsId: 'claude-code', sessionId: 's1' }

const snapshot = (revision: number, extra: Record<string, unknown> = {}) => ({
  agent: 'cli:claude-code',
  phase: 'idle',
  messages: [{ role: 'user', content: '你好', timestamp: 1 }],
  streamingMessage: null,
  requests: [],
  error: null,
  revision,
  ...extra,
})

type Call = { url: string; init?: RequestInit }
const bodyOf = (init?: RequestInit) => (typeof init?.body === 'string' ? JSON.parse(init.body) : undefined)

/** 按路径段覆盖状态码，空键是「全部」。 */
function rig(statuses: Record<string, number> = {}) {
  const calls: Call[] = []
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, ...(init ? { init } : {}) })
    const path = url.slice(ENDPOINT.url.length)
    const key = Object.keys(statuses)
      .sort((a, b) => b.length - a.length)
      .find((k) => path.includes(k))
    const status = key === undefined ? 200 : statuses[key]
    if (status !== 200) return Response.json({ error: status === 413 ? 'too_large' : 'not_found' }, { status })
    if (path === '/mcp/tokens')
      return Response.json({
        tokens: [
          {
            name: 'claude-code',
            createdAt: 100,
            lastUsedAt: null,
            perMinute: 120,
            limitedCount: 0,
            lastLimitedAt: null,
          },
        ],
      })
    if (path.startsWith('/mcp/chat?'))
      return Response.json({
        sessions: [
          {
            session,
            title: '你好',
            titled: false,
            createdAt: 1,
            updatedAt: 5,
            messages: 2,
            phase: 'idle',
            agent: 'cli:claude-code',
            match: null,
          },
          {
            session: { ...session, sessionId: 's2' },
            title: '第二个',
            titled: true,
            createdAt: 2,
            updatedAt: 9,
            messages: 4,
            phase: 'idle',
            agent: 'cli:claude-code',
            match: '命中',
          },
          { bad: true },
        ],
      })
    if (path.startsWith('/mcp/chat/s1/rename')) return Response.json({ ok: true })
    if (path === '/mcp/chat/s1' && init?.method === 'DELETE') return Response.json({ ok: true })
    if (path === '/mcp/chat') return Response.json({ session: { wsId: 'claude-code', sessionId: 's1' } })
    if (path.startsWith('/mcp/chat/s1?revision=2')) return Response.json({ unchanged: true })
    if (path.startsWith('/mcp/chat/s1/prompt')) return Response.json({ snapshot: snapshot(2) })
    if (path.startsWith('/mcp/chat/s1')) return Response.json({ snapshot: snapshot(1) })
    return Response.json({ error: 'not_found' }, { status: 404 })
  }
  return { calls, fetchImpl }
}

const chat = (fetchImpl: (url: string, init?: RequestInit) => Promise<Response>, recipient: McpRecipient = RECIPIENT) =>
  createMcpChat(recipient, () => ENDPOINT, fetchImpl)

describe('MCP 对话后端', () => {
  it('后端标识带收件人与发放时刻：同收件人稳定，换令牌（旋转、吊销重发）必然不同', () => {
    expect(mcpBackendId(RECIPIENT)).toBe('mcp:claude-code@100')
    expect(mcpBackendId({ name: 'claude-code', createdAt: 200 })).not.toBe(mcpBackendId(RECIPIENT))
    expect(chat(rig().fetchImpl).id).toBe('mcp:claude-code@100')
    expect(chat(rig().fetchImpl).kind).toBe('mcp')
  })

  it('新对话：POST /mcp/chat 带名字、发放时刻与第一句话，回来 wsId 就是令牌名；请求里没有明文令牌', async () => {
    const { calls, fetchImpl } = rig()
    const started = await chat(fetchImpl).start('你好')
    expect(started).toEqual(session)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(`${ENDPOINT.url}/mcp/chat`)
    expect(calls[0]!.init?.method).toBe('POST')
    expect(bodyOf(calls[0]!.init)).toEqual({ name: 'claude-code', createdAt: 100, message: '你好' })
    // 原样发第一句话：不裁剪、不自定长度（长期会话，服务那边按 413 管上限）。
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer service-token')
    expect(JSON.stringify(calls[0]!.init?.body)).not.toMatch(/bearer(?! service-token)/i)
  })

  it('读快照：带 revision，没变是 null；会话没了（404）是 ChatMissing', async () => {
    const { calls, fetchImpl } = rig()
    const client = chat(fetchImpl)
    expect((await client.read(session))?.revision).toBe(1)
    expect(await client.read(session, 2)).toBeNull()
    expect(calls[0]!.url).toBe(`${ENDPOINT.url}/mcp/chat/s1`)
    expect(calls[1]!.url).toBe(`${ENDPOINT.url}/mcp/chat/s1?revision=2`)
    await expect(
      chat(rig({ '/mcp/chat/': 404 }).fetchImpl).read({ wsId: 'claude-code', sessionId: 'gone' }),
    ).rejects.toBeInstanceOf(ChatMissing)
  })

  it('继续发话只追加到当前对话，快照到达就能继续发', async () => {
    const { calls, fetchImpl } = rig()
    const client = chat(fetchImpl)
    const prompted = await client.prompt(session, '继续')
    expect(prompted.phase).toBe('idle')
    expect(prompted.revision).toBe(2)
    expect(calls.at(-1)).toMatchObject({ url: `${ENDPOINT.url}/mcp/chat/s1/prompt`, init: { method: 'POST' } })
    expect(bodyOf(calls.at(-1)!.init)).toEqual({ message: '继续' })
    expect((await client.open(session)).phase).toBe('idle')
    expect(calls.at(-1)!.init?.method ?? 'GET').toBe('GET')
  })

  it('没有审批请求这回事：respond 明确拒绝，不发任何请求', async () => {
    const { calls, fetchImpl } = rig()
    await expect(chat(fetchImpl).respond(session, 'r1', 'allow')).rejects.toThrow(/没有要人回答/)
    expect(calls).toHaveLength(0)
  })

  it.each([
    ['not_subscribed', '尚未订阅信箱'],
    ['stream_disconnected', '通知流已断开'],
    ['notification_failed', '未能向「claude-code」发出通知'],
  ])('首发和续发都显示 %s 的具体原因，不自行重发', async (error, reason) => {
    const paths: string[] = []
    const client = chat(async (url) => {
      paths.push(url)
      return Response.json({ error }, { status: 503 })
    })
    await expect(client.start('解释这根放量柱')).rejects.toThrow(reason)
    await expect(client.prompt(session, '再看成交')).rejects.toThrow(reason)
    expect(paths).toEqual([`${ENDPOINT.url}/mcp/chat`, `${ENDPOINT.url}/mcp/chat/s1/prompt`])
  })

  it('太大（413）：准确说这句话太大了，不冒充别的上限', async () => {
    await expect(chat(rig({ '/prompt': 413 }).fetchImpl).prompt(session, 'hi')).rejects.toThrow(/太大了/)
    await expect(chat(rig({ '': 413 }).fetchImpl).start('hi')).rejects.toThrow(/太大了/)
  })

  it('没连本机服务：照实说，没发请求', async () => {
    const { calls, fetchImpl } = rig()
    const client = createMcpChat(RECIPIENT, () => null, fetchImpl)
    await expect(client.start('hi')).rejects.toThrow(/没有连上本机服务/)
    expect(calls).toHaveLength(0)
    expect((await client.probe()).ok).toBe(false)
  })

  it('收件人已吊销/旋转后（服务 404）：新会话报没有这个收件人；旧会话的读也是 ChatMissing，不串到别处', async () => {
    const client = chat(rig({ '/mcp/chat': 404 }).fetchImpl)
    await expect(client.start('hi')).rejects.toThrow(/没有找到/)
    await expect(client.open(session)).rejects.toBeInstanceOf(ChatMissing)
  })

  it('长期会话目录：列出（带收件人与关键字，不成样的行跳过）、改名、删除；删掉的行再读是 ChatMissing', async () => {
    const { calls, fetchImpl } = rig()
    const client = chat(fetchImpl)
    expect(client.directory).toBeDefined()
    const rows = await client.directory!.list(' 茅台 ')
    expect(calls.at(-1)!.url).toBe(
      `${ENDPOINT.url}/mcp/chat?name=claude-code&createdAt=100&query=${encodeURIComponent('茅台')}`,
    )
    expect(rows).toEqual([
      {
        session: { wsId: 'claude-code', sessionId: 's1' },
        title: '你好',
        titled: false,
        createdAt: 1,
        updatedAt: 5,
        messages: 2,
        phase: 'idle',
        agent: 'cli:claude-code',
        match: null,
      },
      {
        session: { wsId: 'claude-code', sessionId: 's2' },
        title: '第二个',
        titled: true,
        createdAt: 2,
        updatedAt: 9,
        messages: 4,
        phase: 'idle',
        agent: 'cli:claude-code',
        match: '命中',
      },
    ])
    await client.directory!.rename(session, '新标题')
    expect(calls.at(-1)).toMatchObject({ url: `${ENDPOINT.url}/mcp/chat/s1/rename`, init: { method: 'POST' } })
    expect(bodyOf(calls.at(-1)!.init)).toEqual({ title: '新标题' })
    await expect(client.directory!.remove(session)).resolves.toBeUndefined()
    expect(calls.at(-1)).toMatchObject({ url: `${ENDPOINT.url}/mcp/chat/s1`, init: { method: 'DELETE' } })
    // 404（别的窗口已删/会话过期）也算删掉了，不报错。
    await expect(chat(rig({ '/rename': 404 }).fetchImpl).directory!.rename(session, 'x')).rejects.toBeInstanceOf(
      ChatMissing,
    )
    await expect(chat(rig({ '/mcp/chat/s1': 404 }).fetchImpl).directory!.remove(session)).resolves.toBeUndefined()
  })

  it('probe：只说通不通，不把「令牌已登记」说成「Agent 在线」', async () => {
    const { calls, fetchImpl } = rig()
    const answer = await chat(fetchImpl).probe()
    expect(answer).toEqual({ ok: true, version: 'claude-code' })
    expect(calls.at(-1)!.url).toBe(`${ENDPOINT.url}/mcp/tokens`)
  })
})
