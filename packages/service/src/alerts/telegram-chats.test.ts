// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { findTelegramChats, isTelegramToken } from './telegram-chats.ts'

const TOKEN = '123456789:AAFakeTokenForTestsOnly_abcdefghijk'
const reply = (status: number, body: unknown) =>
  (async () => Response.json(body, { status })) as unknown as typeof fetch

describe('findTelegramChats', () => {
  it('把机器人收到的消息按对话去重，名字取群名、用户名或名字', async () => {
    const result = await findTelegramChats(
      TOKEN,
      reply(200, {
        ok: true,
        result: [
          { message: { chat: { id: 42, first_name: '阿明' } } },
          { message: { chat: { id: 42, first_name: '阿明' } } },
          { channel_post: { chat: { id: -100123, title: '行情群' } } },
        ],
      }),
    )
    expect(result).toEqual({
      ok: true,
      chats: [
        { id: '42', title: '阿明' },
        { id: '-100123', title: '行情群' },
      ],
    })
  })
  it('还没人给机器人发过消息是空列表，不是错', async () => {
    expect(await findTelegramChats(TOKEN, reply(200, { ok: true, result: [] }))).toEqual({ ok: true, chats: [] })
  })
  it('token 不对：不发请求就认出格式错，401 也认', async () => {
    expect(isTelegramToken('abc')).toBe(false)
    expect(await findTelegramChats('abc')).toEqual({ ok: false, reason: 'invalid_token' })
    expect(await findTelegramChats(TOKEN, reply(401, { ok: false }))).toEqual({ ok: false, reason: 'invalid_token' })
  })
  it('连不上 Telegram 回 offline', async () => {
    const failing = (async () => {
      throw new Error('net')
    }) as unknown as typeof fetch
    expect(await findTelegramChats(TOKEN, failing)).toEqual({ ok: false, reason: 'offline' })
  })
})
