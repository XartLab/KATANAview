// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createMemoryVault } from '../../dev/memory-vault.ts'
import { FAKE_ALPACA_KEY, FAKE_ALPACA_SECRET, createFakeAlpaca, type FakeAlpaca } from '../../dev/fake-alpaca.ts'
import { createAlpacaConnectionAdmin } from './admin.ts'
import { createAlpacaManager, parseRecord } from './manager.ts'

let fake: FakeAlpaca | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
})

async function start() {
  fake = await createFakeAlpaca()
  const logs: string[] = []
  const vault = createMemoryVault()
  const manager = createAlpacaManager({ vault, endpoints: fake.endpoints, log: (message) => logs.push(message) })
  const admin = createAlpacaConnectionAdmin(manager, () => vault.status())
  return { manager, admin, logs, vault }
}
const GOOD = { provider: 'alpaca', env: 'demo', apiKey: FAKE_ALPACA_KEY, apiSecret: FAKE_ALPACA_SECRET }

describe('parseRecord', () => {
  it('Key 与 Secret 都要有；feed 不给是 iex；只认 iex 与 sip', () => {
    expect(parseRecord({ ...GOOD }).ok).toBe(true)
    expect(parseRecord({ ...GOOD, apiSecret: '' }).ok).toBe(false)
    expect(parseRecord({ ...GOOD, feed: 'otc' }).ok).toBe(false)
    expect(parseRecord('x').ok).toBe(false)
  })
})

describe('实盘密钥', () => {
  it('只收模拟盘密钥：env 是 live 的请求被拒并说明，一个请求也没发，什么也没存', async () => {
    const { admin, manager } = await start()
    const done = await admin.put('us', { ...GOOD, env: 'live' })
    expect(done.status).toBe(400)
    expect(JSON.stringify(done.body)).toContain('service.alpaca.liveRefused')
    expect(fake!.requests).toHaveLength(0)
    expect(manager.connections()).toEqual([])
  })
})

describe('连接管理', () => {
  it('配置时先向 Alpaca 验证，验过才进保险箱；列表里读不到密钥', async () => {
    const { admin, manager } = await start()
    const done = await admin.put('us', GOOD)
    expect(done.status).toBe(200)
    expect(JSON.stringify(admin.list())).not.toContain(FAKE_ALPACA_SECRET)
    expect(JSON.stringify(done)).not.toContain(FAKE_ALPACA_SECRET)
    expect(manager.connections()).toMatchObject([{ id: 'us', provider: 'alpaca', stored: 'ok', connected: false }])
    // 保存了还没连上：连接器还拿不到密钥
    expect(manager.credentials.current()).toBeNull()
    admin.connect('us')
    expect(manager.credentials.current()).toMatchObject({ key: FAKE_ALPACA_KEY, feed: 'iex' })
    admin.disconnect('us')
    expect(manager.credentials.current()).toBeNull()
  })

  it('密钥被拒：不存，回的话讲哪一项不对，不带密钥', async () => {
    const { admin, manager, logs } = await start()
    const done = await admin.put('us', { ...GOOD, apiSecret: 'wrongsecretvalue0000' })
    expect(done.status).toBe(422)
    expect(done.body).toMatchObject({ error: 'rejected', field: 'apiKey' })
    expect(manager.connections()).toEqual([])
    const text = JSON.stringify(done) + logs.join('\n')
    expect(text).not.toContain('wrongsecretvalue0000')
    expect(text).not.toContain(FAKE_ALPACA_KEY)
  })

  it('交易接口那一步没过：整个配置不算数，什么也不存', async () => {
    const { admin, manager } = await start()
    fake!.endpoints.paper = `${fake!.endpoints.paper}-nope`
    const done = await admin.put('us', GOOD)
    expect(done.status).not.toBe(200)
    expect(manager.connections()).toEqual([])
  })

  it('删除：保险箱里的密钥清掉，连着的断开', async () => {
    const { admin, manager } = await start()
    await admin.put('us', GOOD)
    admin.connect('us')
    await admin.delete('us')
    expect(manager.connections()).toEqual([])
    expect(manager.credentials.current()).toBeNull()
  })
})
