// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { composeConnectionAdmin } from './connections-compose.ts'
import type { AdminReply, ConnectionAdmin } from './credential-admin.ts'

/** 按名字认领 PUT 的假管理器：put 回 200 与自己的名字，别的都是占位。 */
const named = (name: string): ConnectionAdmin => ({
  list: () => ({ vault: name, connections: [{ id: name }] }),
  get: () => null,
  put: async () => ({ status: 200, body: { by: name } }),
  delete: async () => ({ status: 200, body: {} }),
  connect: (): AdminReply => ({ status: 200, body: {} }),
  disconnect: (): AdminReply => ({ status: 200, body: {} }),
  validate: async () => ({ status: 200, body: { by: name } }),
})

const putBy = async (admin: ConnectionAdmin, provider: string) => (await admin.put('c1', { provider })).status

// 浏览器测试的开发入口（dev/run.ts）曾因分两次合成让 QMT 的 PUT 变 404（#2013 之后 qmt-trading-ui 红）；
// 这里钉住：三个位置一次合成，每个 provider 都找得到自己的管理器。
describe('composeConnectionAdmin', () => {
  it('按 provider 分流：okx（和没写 provider 的）、qmt、alpaca 各找各的', async () => {
    const admin = composeConnectionAdmin(named('okx'), named('qmt'), named('alpaca'))
    expect((await admin.put('c1', { provider: 'qmt' })).body).toEqual({ by: 'qmt' })
    expect((await admin.put('c1', { provider: 'alpaca' })).body).toEqual({ by: 'alpaca' })
    expect((await admin.put('c1', { provider: 'okx' })).body).toEqual({ by: 'okx' })
    expect((await admin.validate({ provider: 'qmt' })).body).toEqual({ by: 'qmt' })
  })

  it('某个位置没装时，这个 provider 回 404，别的不受影响', async () => {
    const admin = composeConnectionAdmin(named('okx'), undefined, named('alpaca'))
    expect(await putBy(admin, 'qmt')).toBe(404)
    expect(await putBy(admin, 'alpaca')).toBe(200)
    expect(await putBy(admin, 'okx')).toBe(200)
  })

  it('列表把三个位置的连接合在一起', () => {
    const admin = composeConnectionAdmin(named('okx'), named('qmt'), named('alpaca'))
    expect((admin.list() as { connections: { id: string }[] }).connections.map((c) => c.id)).toEqual([
      'okx',
      'qmt',
      'alpaca',
    ])
  })

  it('先合 QMT 再把结果当 okx 位合 Alpaca，QMT 的 PUT 会 404：要一次合成', async () => {
    const twice = composeConnectionAdmin(composeConnectionAdmin(undefined, named('qmt')), undefined, named('alpaca'))
    expect(await putBy(twice, 'qmt')).toBe(404)
    const once = composeConnectionAdmin(undefined, named('qmt'), named('alpaca'))
    expect(await putBy(once, 'qmt')).toBe(200)
  })
})
