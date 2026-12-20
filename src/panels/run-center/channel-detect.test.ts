// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { detectChannel } from './channel-detect'

const TOKEN = '123456789:AAFakeTokenForTestsOnly_abcdefghijk'

describe('detectChannel', () => {
  it('飞书与 Lark 的机器人地址认成飞书', () => {
    expect(detectChannel(' https://open.feishu.cn/open-apis/bot/v2/hook/abc ').preset).toBe('feishu')
    expect(detectChannel('https://open.larksuite.com/open-apis/bot/v2/hook/abc').preset).toBe('feishu')
  })
  it('Discord 只认 /api/webhooks/ 下的地址', () => {
    expect(detectChannel('https://discord.com/api/webhooks/1/x').preset).toBe('discord')
    expect(detectChannel('https://discord.com/channels/1/2').preset).toBe('json')
  })
  it('Telegram：裸 token 与带 token 的地址都取出 token', () => {
    expect(detectChannel(TOKEN)).toEqual({ preset: 'telegram', secret: TOKEN })
    expect(detectChannel(`https://api.telegram.org/bot${TOKEN}/sendMessage`)).toEqual({
      preset: 'telegram',
      secret: TOKEN,
    })
  })
  it('别的 https 地址当通用 JSON，不是地址的认不出', () => {
    expect(detectChannel('https://hooks.example.com/x').preset).toBe('json')
    expect(detectChannel('hello').preset).toBeNull()
    expect(detectChannel('ftp://x.com/a').preset).toBeNull()
    expect(detectChannel('').preset).toBeNull()
  })
})
