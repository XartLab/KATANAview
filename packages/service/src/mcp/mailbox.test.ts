// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createMailbox, handleMailbox, type Mailbox } from './mailbox.ts'
import { createTokenStore } from './tokens.ts'

const opened: Mailbox[] = []
const dirs: string[] = []
afterEach(() => {
  for (const mailbox of opened.splice(0)) mailbox.dispose()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setup(path?: string) {
  const tokens = createTokenStore({ now: () => 1000 })
  for (const name of ['desk', 'other']) tokens.issue(name)
  const mailbox = createMailbox({ ...(path ? { path } : {}), now: () => 5000, tokens })
  opened.push(mailbox)
  // 投递门要求有订阅者回 true 才算送达：默认挂一个恒成功的订阅者（各测试可再挂自己的收通知）。
  mailbox.subscribe('desk', () => true)
  mailbox.subscribe('other', () => true)
  const call = async (method: string, route: string, body?: unknown) => {
    const url = new URL(route, 'http://localhost')
    const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    const request = Object.assign(stream, {
      method,
      headers: { 'content-type': 'application/json' },
    }) as unknown as IncomingMessage
    let response: { status: number; body: unknown } | undefined
    await handleMailbox(mailbox, tokens, method, url.pathname, url, request, (status, data) => {
      response = { status, body: data }
    })
    if (!response) throw new Error('unhandled chat route')
    return response
  }
  const start = async (message: string, name = 'desk', createdAt = 1000) => {
    const response = await call('POST', '/mcp/chat', { name, createdAt, message })
    expect(response.status).toBe(200)
    const { body } = response
    if (!body || typeof body !== 'object' || !('session' in body)) throw new Error('missing session')
    const session = body.session
    if (!session || typeof session !== 'object' || !('sessionId' in session) || typeof session.sessionId !== 'string')
      throw new Error('missing sessionId')
    return session.sessionId
  }
  return { mailbox, tokens, call, start }
}

describe('MCP 对话流', () => {
  it('连发与连回都按写入顺序追加；通知不含正文，不把自己的回复再推给自己', async () => {
    const { mailbox, call, start } = setup()
    const notices: unknown[] = []
    const unsubscribe = mailbox.subscribe('desk', (notice) => {
      notices.push(notice)
      return true
    })
    const sessionId = await start('解释这根放量柱')
    const path = `/mcp/chat/${sessionId}`
    expect((await call('POST', `${path}/prompt`, { message: '补充：这是回放，不是实盘' })).status).toBe(200)
    expect(mailbox.reply('desk', { sessionId, message: '先看成交量。' })).toBe(true)
    expect(mailbox.reply('desk', { sessionId, message: '再核对回放时钟。' })).toBe(true)
    expect(notices).toEqual([
      { sessionId, messageId: expect.any(String) },
      { sessionId, messageId: expect.any(String) },
    ])
    expect(mailbox.read('desk', sessionId, 4).messages).toEqual([
      { sessionId, role: 'user', message: '解释这根放量柱', sentAt: 5000 },
      { sessionId, role: 'user', message: '补充：这是回放，不是实盘', sentAt: 5000 },
      { sessionId, role: 'assistant', message: '先看成交量。', sentAt: 5000 },
      { sessionId, role: 'assistant', message: '再核对回放时钟。', sentAt: 5000 },
    ])
    expect(mailbox.read('desk').messages.map((m) => m.message)).toEqual(['再核对回放时钟。'])
    expect((await call('GET', `${path}?revision=4`)).body).toEqual({ unchanged: true })
    expect((await call('GET', path)).body).toMatchObject({
      snapshot: {
        phase: 'idle',
        revision: 4,
        messages: [
          { role: 'user', content: '解释这根放量柱' },
          { role: 'user', content: '补充：这是回放，不是实盘' },
          { role: 'assistant', content: [{ type: 'text', text: '先看成交量。' }] },
          { role: 'assistant', content: [{ type: 'text', text: '再核对回放时钟。' }] },
        ],
      },
    })
    unsubscribe()
    await start('另一个会话')
    expect(notices).toHaveLength(2)
  })

  it('读取一段或全部对话都可重复；同一收件人的其他对话与其他令牌互不串线', async () => {
    const { mailbox, start } = setup()
    const a = await start('看账户 A')
    const b = await start('看账户 B')
    await start('其他人', 'other')
    expect(mailbox.reply('other', { sessionId: a, message: '越界' })).toBe(false)
    expect(mailbox.reply('desk', { sessionId: b, message: 'B 回答' })).toBe(true)
    expect(mailbox.read('desk', a).messages.map((m) => m.message)).toEqual(['看账户 A'])
    expect(mailbox.read('desk', undefined, 3).messages.map((m) => m.message)).toEqual([
      '看账户 A',
      '看账户 B',
      'B 回答',
    ])
    expect(mailbox.read('other', a).messages).toEqual([])
    for (const input of [null, {}, { sessionId: a, message: ' ' }, { sessionId: a, message: 'hi', extra: 1 }])
      expect(mailbox.reply('desk', input)).toBe(false)
  })

  it('长中文与表情原样往返，不按字符切断；超过服务的请求体上限有明确状态', async () => {
    const { mailbox, start, call } = setup()
    const message = '成交明细📈\n'.repeat(16000)
    const sessionId = await start(message)
    expect(mailbox.reply('desk', { sessionId, message })).toBe(true)
    expect(mailbox.read('desk', sessionId, 2).messages.map((m) => m.message === message)).toEqual([true, true])
    expect((await call('POST', `/mcp/chat/${sessionId}/prompt`, { message: '中'.repeat(350000) })).status).toBe(413)
    expect(mailbox.read('desk', sessionId, 3).messages).toHaveLength(2)
  })

  it('不因条数或会话数自动换上下文；服务重启后对话完整，历史可搜、改名和手动删除', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-chat-'))
    dirs.push(dir)
    const path = join(dir, 'mcp-chat.sqlite')
    const first = setup(path)
    const sessionId = await first.start('旧图表')
    for (let n = 0; n < 201; n++) expect(first.mailbox.reply('desk', { sessionId, message: `明细 ${n}` })).toBe(true)
    for (let n = 0; n < 33; n++) await first.start(`其他会话 ${n}`)
    first.mailbox.dispose()
    const { mailbox, call } = setup(path)
    expect(mailbox.read('desk', sessionId, 202).messages).toHaveLength(202)
    const route = `/mcp/chat/${sessionId}`
    expect((await call('POST', `${route}/rename`, { title: '回放核对' })).status).toBe(200)
    const list = await call('GET', '/mcp/chat?name=desk&createdAt=1000&query=明细%20200')
    expect(list.body).toMatchObject({ sessions: [{ session: { sessionId }, title: '回放核对', messages: 202 }] })
    expect((await call('DELETE', route)).status).toBe(200)
    expect((await call('GET', route)).status).toBe(404)
    expect(mailbox.read('desk', sessionId).messages).toEqual([])
    expect(mailbox.read('desk', undefined, 34).messages).toHaveLength(33)
  })

  it('同毫秒换发也不能继承旧对话；过期页面的发送不影响新收件人的消息', async () => {
    const { tokens, mailbox, call, start } = setup()
    const old = await start('旧版')
    const replacement = tokens.issue('desk')
    if (!replacement.ok) throw new Error('issue failed')
    const fresh = await start('新版', 'desk', replacement.info.createdAt)
    expect((await call('GET', `/mcp/chat/${old}`)).status).toBe(404)
    expect((await call('POST', '/mcp/chat', { name: 'desk', createdAt: 1000, message: '过期' })).status).toBe(404)
    expect(mailbox.reply('desk', { sessionId: old, message: '迟到' })).toBe(false)
    expect(mailbox.read('desk').messages.map((m) => m.message)).toEqual(['新版'])
    tokens.revoke('desk')
    tokens.issue('desk')
    expect((await call('GET', `/mcp/chat/${fresh}`)).status).toBe(404)
    expect(mailbox.read('desk').messages).toEqual([])
  })
})
