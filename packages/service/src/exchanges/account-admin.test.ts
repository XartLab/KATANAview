// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { channelOf, composeChannels } from '../connection-list.ts'
import { parseAccountBody } from './account-admin.ts'

const fields = [
  { key: 'apiKey', label: 'API Key' },
  { key: 'apiSecret', label: 'Secret Key' },
]
const parse = (body: unknown) => parseAccountBody(body, 'binance', fields)
const good = { provider: 'binance', env: 'demo', apiKey: ' key ', apiSecret: 'secret' }

describe('交易所连接的请求体', () => {
  it('收下去掉首尾空格的密钥', () => {
    expect(parse(good)).toEqual({
      ok: true,
      record: { provider: 'binance', env: 'demo', secrets: { apiKey: 'key', apiSecret: 'secret' } },
    })
  })

  it.each([
    ['别家的', { ...good, provider: 'okx' }],
    ['环境不对', { ...good, env: 'paper' }],
    ['少一段', { ...good, apiSecret: '' }],
    ['多一段', { ...good, passphrase: 'leak-me' }],
    ['有不该有的字符', { ...good, apiKey: 'a b' }],
    ['太长', { ...good, apiKey: 'leak-me'.repeat(50) }],
  ])('不收：%s，原因里不带内容', (_name, body) => {
    const parsed = parse(body)
    expect(parsed.ok).toBe(false)
    expect(JSON.stringify(parsed)).not.toContain('leak-me')
  })
})

it('连接只交给它自己那家：没存过密钥的 id 谁都肯先记下来，不分会被别家占走', () => {
  const asked: string[] = []
  const channel = (provider: string) =>
    channelOf({
      provider,
      manager: {
        connections: () => [],
        connect: (id) => asked.push(`${provider} ${id}`),
        disconnect: (id) => asked.push(`${provider} -${id}`),
      },
    })
  const all = composeChannels(channel('okx'), channel('binance'))
  all.connect('main', 'binance')
  all.disconnect('main', 'binance')
  expect(asked).toEqual(['binance main', 'binance -main'])
})
