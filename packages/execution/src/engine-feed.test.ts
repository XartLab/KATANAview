// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { type InstrumentInput, createLedger, createMemoryPort, messageText } from '@katanaview/ledger'
import { T0 } from '@katanaview/ledger/testing'
import { createEngineFeed, type EngineFeedItem } from './engine-feed.ts'
import type { EngineCall } from './engine-intake.ts'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort, createVenueSpy, rawPrint } from './test-port.ts'
import type { OrderRequest } from './types.ts'

// 引擎下的单有变化就推一帧（#1493）：下单、部分成交、全部成交、撤单各一步；补发按 ts；人下的单不推。回放用测试自己放的逐笔成交。

const PERP = 'PERP@t'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
}
const START = T0 + 1000

async function setup() {
  let counter = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * 3600_000,
    newId: () => `l${Math.random().toString(16).slice(2, 10)}${++counter}`,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
  }
  const fake = createFakeReplayPort()
  const spy = createVenueSpy()
  let ids = 0
  const gateway = createGateway({
    ledger,
    storage,
    replay: fake.port,
    specFor: (ref) => SPECS[ref] ?? null,
    newId: () => `g${++ids}x${Math.random().toString(16).slice(2, 10)}`,
    riskPollMs: 0,
    decorateVenue: spy.decorate,
  })
  fake.start(1, START)
  const opened = gateway.openReplayAccount({
    name: '回放',
    currency: 'USDT',
    instrument: PERP,
    initialCash: '100000',
    commissionRate: '0.001',
  })
  if (!opened.ok) throw new Error(messageText(opened.message))
  fake.feed(PERP, [rawPrint(START + 1, 100, 100)])
  return { ledger, gateway, fake, spy, account: opened.id! }
}

const limit = (account: string, qty: string, price: string): OrderRequest => ({
  account,
  instrument: PERP,
  side: 'buy',
  type: 'limit',
  qty,
  price,
})
const call = (clientOrderId: string): EngineCall => ({
  instance: 'trend-btc',
  state: 'running',
  limits: { maxPosition: '50', maxOrderNotional: '100000' },
  clientOrderId,
})

async function feedSetup() {
  const s = await setup()
  let clock = 1_000_000
  const feed = createEngineFeed({ book: () => s.gateway.engineBook(), now: () => clock })
  const got: EngineFeedItem[] = []
  feed.watch((items) => got.push(...items))
  /** 读台账，返回这一步新推的帧。 */
  const step = () => {
    const before = got.length
    clock += 10
    feed.scan()
    return got.slice(before)
  }
  return { ...s, feed, got, step }
}

describe('引擎单的更新帧', () => {
  it('下单、部分成交、全部成交、撤单：每一步各推一帧（成交帧在状态帧之前），形状对', async () => {
    const { gateway, fake, account, step } = await feedSetup()
    const placed = gateway.place(limit(account, '5', '100'), 'engine', call('c-1')) as { id: string }
    expect(step()).toEqual([
      {
        type: 'order.update',
        client_order_id: 'c-1',
        venue_order_id: placed.id,
        status: 'ACCEPTED',
        filled_qty: '0',
        avg_px: null,
        ts: expect.any(Number),
      },
    ])
    // 没变化不推
    expect(step()).toEqual([])

    // 价 99 量 3 → 3@100：一笔成交帧，一张 PARTIALLY_FILLED 状态帧；手续费 100 × 3 × 0.001 = 0.3 USDT，挂单是 maker
    fake.feed(PERP, [rawPrint(START + 10, 99, 3)])
    const partial = step()
    expect(partial).toMatchObject([
      {
        type: 'order.fill',
        client_order_id: 'c-1',
        venue_order_id: placed.id,
        last_qty: '3',
        last_px: '100',
        fee: '0.3',
        fee_currency: 'USDT',
        liquidity: 'maker',
      },
      { type: 'order.update', status: 'PARTIALLY_FILLED', filled_qty: '3', avg_px: '100' },
    ])
    expect((partial[0] as { trade_id: string }).trade_id).toEqual(expect.any(String))

    // 再成交剩下的 2：只推新的这一笔，不重复推前一笔
    fake.feed(PERP, [rawPrint(START + 20, 98, 4)])
    const done = step()
    expect(done).toMatchObject([
      { type: 'order.fill', last_qty: '2', last_px: '100' },
      { type: 'order.update', status: 'FILLED', filled_qty: '5', avg_px: '100' },
    ])
    expect((done[0] as { trade_id: string }).trade_id).not.toBe((partial[0] as { trade_id: string }).trade_id)

    // 撤单
    const second = gateway.place(limit(account, '1', '50'), 'engine', call('c-2')) as { id: string }
    expect(step()).toMatchObject([{ type: 'order.update', client_order_id: 'c-2', status: 'ACCEPTED' }])
    expect(gateway.cancel(second.id, 'engine', call('c-2'))).toMatchObject({ ok: true })
    expect(step()).toMatchObject([{ type: 'order.update', client_order_id: 'c-2', status: 'CANCELED' }])
  })

  it('ts 严格递增（同一毫秒的帧也各加一）；补发只给 ts 大于 since 的，同一笔成交不重复', async () => {
    const { gateway, fake, account, feed, got, step } = await feedSetup()
    gateway.place(limit(account, '5', '100'), 'engine', call('c-1'))
    step()
    fake.feed(PERP, [rawPrint(START + 10, 99, 3)])
    step()
    const ts = got.map((item) => item.ts)
    expect(ts).toEqual([...ts].sort((a, b) => a - b))
    expect(new Set(ts).size).toBe(ts.length)
    // 引擎只收到第一帧：补发后面两帧（成交、部分成交），一帧不多不少
    const since = got[0]!.ts
    expect(feed.backlog(since)).toEqual(got.slice(1))
    // 什么都没收到（0）：补全部；收到最后一帧：没有要补的
    expect(feed.backlog(0)).toEqual(got)
    expect(feed.backlog(got.at(-1)!.ts)).toEqual([])
    // 补发不改日志：再来一次一样
    expect(feed.backlog(since)).toEqual(got.slice(1))
  })

  it('没人订阅时 scan 不动；订上以后第一次 scan 推现有的全部当前状态', async () => {
    const { gateway, account } = await setup()
    gateway.place(limit(account, '5', '100'), 'engine', call('c-1'))
    const feed = createEngineFeed({ book: () => gateway.engineBook(), now: () => 5 })
    feed.scan()
    expect(feed.backlog(0)).toEqual([])
    const got: EngineFeedItem[] = []
    feed.watch((items) => got.push(...items))
    feed.scan()
    expect(got).toMatchObject([{ type: 'order.update', client_order_id: 'c-1', status: 'ACCEPTED' }])
  })

  it('人下的单（ui）不推给引擎', async () => {
    const { gateway, account, step } = await feedSetup()
    gateway.place(limit(account, '1', '100'), 'ui')
    expect(step()).toEqual([])
    gateway.place(limit(account, '1', '100'), 'engine', call('c-9'))
    expect(step()).toMatchObject([{ client_order_id: 'c-9' }])
  })
})
