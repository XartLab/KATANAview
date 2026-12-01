// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { FAKE_CREDENTIALS } from '../../../dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../../../dev/fake-okx.ts'
import { createOkxTradeRest } from './rest.ts'

// order-algo 查询的单次超时（#2344）：只缩这一次请求，同一个 REST 上别的请求仍用通用的超时。

let fake: FakeOkx | null = null
let release: (() => void) | null = null
afterEach(async () => {
  release?.()
  release = null
  await fake?.close()
  fake = null
})

describe('algoOrder 的单次超时', () => {
  it('给了 timeoutMs：挂住的查询按它超时，结果是 unknown 且带超时的错误码；同一时刻别的请求不受影响', async () => {
    fake = await startFakeOkx()
    const rest = createOkxTradeRest({ env: 'demo', credentials: FAKE_CREDENTIALS, baseUrl: fake.url })
    release = fake.account.holdAlgoQueries()
    fake.account.placeOrder({ ordId: 'O1', clOrdId: 'C1', instId: 'BTC-USDT' }, { push: false })

    const lookup = rest.algoOrder({ algoClOrdId: 'ATT-1' }, { timeoutMs: 50 })
    // 查询挂着的时候，同一个 REST 上的查单（用通用超时）照常回话
    expect(await rest.order({ instId: 'BTC-USDT', clOrdId: 'C1' })).toMatchObject({ kind: 'ok' })
    const outcome = await lookup

    expect(outcome).toMatchObject({ kind: 'unknown', message: expect.stringContaining('ECONNABORTED') })
  })

  it('没给 timeoutMs：查询用通用的超时，挂住的查询不会在很短的时间内就超时', async () => {
    fake = await startFakeOkx()
    const rest = createOkxTradeRest({ env: 'demo', credentials: FAKE_CREDENTIALS, baseUrl: fake.url })
    release = fake.account.holdAlgoQueries()

    const settled = await Promise.race([
      rest.algoOrder({ algoClOrdId: 'ATT-1' }).then(() => 'settled'),
      new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 300)),
    ])

    // 通用超时是 15 秒：300 毫秒后查询还在等（没给 timeoutMs 的那条路径没被单次超时影响）
    expect(settled).toBe('pending')
    release()
    release = null
  })
})
