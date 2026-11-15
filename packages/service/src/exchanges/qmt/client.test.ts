// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, test } from 'vite-plus/test'
import { startFakeQmtBridge, type FakeQmtBridge } from '../../dev/fake-qmt-bridge.ts'
import { createBridgeClient, type BridgeClient } from './client.ts'
import { signCommand } from './token.ts'

let fake: FakeQmtBridge | null = null
let client: BridgeClient | null = null
afterEach(async () => {
  client?.stop()
  await fake?.close()
  fake = client = null
})

const upIn = (target: BridgeClient, state: string) =>
  new Promise<void>((resolve) => {
    if (target.state() === state) return resolve()
    const stop = target.onState((next) => next === state && (stop(), resolve()))
  })

test('token 对了收到 hello，错了被拒且不重连', async () => {
  fake = await startFakeQmtBridge()
  client = createBridgeClient({ url: fake.url, token: fake.token })
  client.start()
  await upIn(client, 'up')
  expect(client.hello()).toMatchObject({ account: fake.account, trading: 'enabled', env: 'sim' })
  client.stop()
  const bad = createBridgeClient({ url: fake.url, token: 'wrong-token-wrong-token' })
  bad.start()
  await upIn(bad, 'rejected')
  bad.stop()
})

test('带令牌的单被接受，同一个令牌再发被拒，没有令牌被拒', async () => {
  fake = await startFakeQmtBridge()
  client = createBridgeClient({ url: fake.url, token: fake.token })
  client.start()
  await upIn(client, 'up')
  const command = { op: 'order', code: '600000.SH', side: 'buy', qty: 100, price: '10.5', remark: 'kc1' } as const
  const frame = { ...command, auth: signCommand(fake.token, command, client.bridgeNow()!) }
  expect(await client.request(frame)).toMatchObject({ ok: true })
  expect(await client.request(frame)).toMatchObject({ ok: false, code: 'replayed' })
  expect(await client.request(command)).toMatchObject({ ok: false, code: 'missing_auth' })
  expect(fake.accepted).toHaveLength(1)
})

test('断线后命令是 closed，自己重连后恢复', async () => {
  fake = await startFakeQmtBridge()
  client = createBridgeClient({ url: fake.url, token: fake.token, requestMs: 150, backoff: { baseMs: 20, maxMs: 40 } })
  client.start()
  await upIn(client, 'up')
  fake.drop()
  await upIn(client, 'down')
  await expect(client.request({ op: 'snapshot' })).rejects.toMatchObject({ kind: 'closed' })
  await upIn(client, 'up')
  expect(await client.request({ op: 'snapshot' })).toMatchObject({ type: 'snapshot' })
})
