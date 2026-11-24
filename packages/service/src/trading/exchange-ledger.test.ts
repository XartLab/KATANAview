// SPDX-License-Identifier: AGPL-3.0-only
import type { Account, Order, Trade } from '@katanaview/ledger'
import type { LedgerWatchItem } from '@katanaview/market/wire/trading'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../access.ts'
import { FAKE_CREDENTIALS } from '../dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../dev/fake-okx.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { until } from '../dev/okx-rig.ts'
import { createLiveSources, type LiveSources } from '../exchanges/okx/live.ts'
import { createTrading, type Trading } from './ops.ts'

// 连上的 OKX 模拟盘账户进台账（#1459）：账户管理器 → 回报入口 → 网关 → 台账 → ledger.watch。
// 假 OKX 放一笔持仓（BTC-USDT-SWAP 多 1 张）和一张挂单；证明：连上后台账里有账户（模拟）、持仓、挂单，
// 断开后账户标断开、记录一条不少，再连回来不重复，删了连接再加回是同一个账户。假 OKX 只证明按这套格式读，真 OKX 要本机实测。

let fake: FakeOkx | null = null
let live: LiveSources | null = null
let trading: Trading | null = null
afterEach(async () => {
  live?.close()
  await fake?.close()
  fake = live = trading = null
})

const demo = { provider: 'okx' as const, env: 'demo' as const, credentials: FAKE_CREDENTIALS }

async function start() {
  fake = await startFakeOkx()
  fake.account.seedHolding()
  live = createLiveSources({
    rest: { baseUrl: fake.url, rateLimit: false },
    stream: { wsUrl: fake.wsUrl, reconnectMs: 20, log: () => {} },
    account: { baseUrl: fake.url, wsUrl: fake.wsUrl },
    vault: createMemoryVault(),
    trading: (scope) => createTrading({ scope, path: ':memory:', replayVenues: ['okx'] }),
  })
  const scope = live.hub.scope(MAIN_PRINCIPAL)!
  trading = scope.trading!
  await trading.ready
  const manager = live.account!
  // 扮界面的「ledger.watch」客户端：收下全部记录
  const records = {
    accounts: new Map<string, Account>(),
    trades: new Map<string, Trade>(),
    orders: new Map<string, Order>(),
  }
  const abort = new AbortController()
  trading.host.stream('ledger.watch', {}, {
    role: 'ui',
    signal: abort.signal,
    data: (body: unknown) => {
      for (const item of body as LedgerWatchItem[]) {
        if (item.type === 'reset') for (const map of Object.values(records)) map.clear()
        if (item.type !== 'record') continue
        const map = (records as Record<string, Map<string, unknown>>)[item.kind]
        if (!map) continue
        const record = item.record as { id: string; deletedAt?: number | null }
        if (record.deletedAt) map.delete(record.id)
        else map.set(record.id, item.record)
      }
    },
    fail: () => {},
  } as never)
  return { fake, manager, records }
}

const account = (records: Awaited<ReturnType<typeof start>>['records']) => [...records.accounts.values()]

describe('连上的 OKX 模拟盘账户进台账', () => {
  it('连上后：账户（模拟牌来源 sim）、持仓（对账补齐成交）、挂单进台账；断开标断开、记录还在；再连回来不重复', async () => {
    const { manager, records, fake: okx } = await start()
    await manager.configure('c1', demo)
    // 只保存、还没连：账户不进台账（#1660：第一次真正同步后才出现；等一会儿再看，确认不是慢）
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(account(records)).toHaveLength(0)
    expect(records.trades.size).toBe(0)

    manager.connect('c1')
    await until(() => account(records)[0]?.venue?.link === 'connected' && records.orders.size === 1, '连上后写进台账')
    expect(account(records)[0]).toMatchObject({
      source: 'sim',
      external: { provider: 'okx', ref: 'okx:7700123456:demo' },
    })
    expect([...records.trades.values()]).toMatchObject([
      { kind: 'opening', side: 'buy', qty: '0.03', price: '60000', origin: 'adapter:okx' },
    ])
    expect([...records.orders.values()]).toMatchObject([
      { exchangeOrderId: 'O-SEED', state: 'working', qty: '0.02', price: '59000', instrument: 'BTCUSDT-PERP.OKX' },
    ])
    expect(account(records)[0]!.venue!.mismatch).toEqual([])
    const accountId = account(records)[0]!.id

    manager.disconnect('c1')
    await until(() => account(records)[0]?.venue?.link === 'disconnected', '断开标断开')
    expect(records.trades.size).toBe(1)
    expect(records.orders.size).toBe(1)

    manager.connect('c1')
    await until(() => account(records)[0]?.venue?.link === 'connected', '再连回来')
    // 再多等一轮：快照写完了才算「没有重复」
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(account(records).map((item) => item.id)).toEqual([accountId])
    expect(records.trades.size).toBe(1)
    expect(records.orders.size).toBe(1)
    expect(okx.account.counts.restRejected).toBe(0)
  })

  it('删了连接再加回同一个 uid：还是同一个账户，记录延续', async () => {
    const { manager, records } = await start()
    await manager.configure('c1', demo)
    manager.connect('c1')
    await until(() => account(records)[0]?.venue?.link === 'connected' && records.orders.size === 1, '连上')
    const accountId = account(records)[0]!.id
    await manager.clear('c1')
    await until(() => account(records)[0]?.venue?.link === 'disconnected', '删连接后标断开')
    expect(account(records)).toHaveLength(1)
    expect(records.trades.size).toBe(1)

    await manager.configure('c2', demo)
    manager.connect('c2')
    await until(() => account(records)[0]?.venue?.link === 'connected', '加回来后重新连上')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(account(records).map((item) => item.id)).toEqual([accountId])
    expect(records.trades.size).toBe(1)
    expect(records.orders.size).toBe(1)
  })

  it('连着的时候交易所推来的成交进台账，委托跟着变成已成交', async () => {
    const { manager, records, fake: okx } = await start()
    await manager.configure('c1', demo)
    manager.connect('c1')
    await until(() => account(records)[0]?.venue?.link === 'connected' && records.orders.size === 1, '连上')
    okx.account.fill('O-SEED', { tradeId: 'T-1', px: '59000', sz: '2' })
    await until(() => records.trades.size === 2, '成交推进来')
    expect([...records.orders.values()][0]).toMatchObject({ state: 'filled', filledQty: '0.02' })
    expect([...records.trades.values()].find((item) => item.execId === 'T-1')).toMatchObject({
      side: 'buy',
      price: '59000',
      fees: [{ kind: 'commission', amount: '0.1', currency: 'USDT' }],
    })
  })

  it('没有给回报入口的账户管理器（没开交易模块）照常工作，不报错', async () => {
    fake = await startFakeOkx()
    live = createLiveSources({
      rest: { baseUrl: fake.url, rateLimit: false },
      stream: { wsUrl: fake.wsUrl, reconnectMs: 20, log: () => {} },
      account: { baseUrl: fake.url, wsUrl: fake.wsUrl },
      vault: createMemoryVault(),
    })
    await live.account!.configure('c1', demo)
    live.account!.connect('c1')
    await until(() => live!.account!.status().link === 'live', '账户连上')
  })
})
