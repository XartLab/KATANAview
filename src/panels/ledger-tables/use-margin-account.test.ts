// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { PERP, tradingEnv, type TradingEnv } from '../../execution/test-env'

// 真网关、真执行客户端（内存链路）：快照由服务推来，几处同时看只订一条，谁都不看了才退。
let env: TradingEnv
afterEach(() => env.dispose())

it('几处看同一个账户只有一份快照；杠杆变了服务自己重推；最后一处走了才清掉', async () => {
  env = await tradingEnv()
  const account = await env.openReplay({ initialCash: '100000' })
  const seen = () => env.client.store.state.margins[account]
  expect(seen()).toBeUndefined()
  const first = env.client.margin.watch(account)
  const second = env.client.margin.watch(account)
  await env.settle()
  expect(seen()).toMatchObject({ accountId: account, balance: '100000', equity: '100000', positions: [] })
  await env.client.place({ account, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price: '10' })
  await vi.waitFor(() => expect(Number(seen()?.reserved)).toBeGreaterThan(0))
  first()
  first()
  expect(seen()).toBeDefined()
  second()
  expect(seen()).toBeUndefined()
})

it('服务断开：最后一份快照留着，写明停在哪一刻；换个面板再看也还在；从来没收到过才是空的', async () => {
  env = await tradingEnv()
  const account = await env.openReplay({ initialCash: '100000' })
  const seen = () => env.client.store.state.margins[account]
  const stop = env.client.margin.watch(account)
  await env.settle()
  expect(seen()).toMatchObject({ equity: '100000', priceStoppedAt: null })
  const before = Date.now()
  env.wire.drop()
  await vi.waitFor(() => expect(seen()?.priceStoppedAt).toBeGreaterThanOrEqual(before))
  const at = seen()!.priceStoppedAt
  expect(seen()).toMatchObject({ equity: '100000', balance: '100000' })
  stop()
  const again = env.client.margin.watch(account)
  expect(seen()).toMatchObject({ equity: '100000', priceStoppedAt: at })
  again()
  const never = env.client.margin.watch('never-seen')
  expect(env.client.store.state.margins['never-seen']).toBeUndefined()
  never()
})
