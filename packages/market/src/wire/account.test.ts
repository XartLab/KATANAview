// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  ALERTS_KEEP,
  applyAccountEvent,
  emptyAccountState,
  FILLS_KEEP,
  isOwnTag,
  KATANA_ORDER_TAG,
  ORDERS_KEEP,
  type AccountBalance,
  type AccountEvent,
  type AccountFeed,
  type AccountFill,
  type AccountOrder,
  type AccountPosition,
  type AccountState,
} from './account.ts'
import type { WireError } from './protocol.ts'
import { collector, createHarness } from './test-support.ts'

const balance = (ccy: string, equity: number, patch: Partial<AccountBalance> = {}): AccountBalance => ({
  ccy,
  equity,
  cash: equity,
  available: equity,
  frozen: 0,
  equityUsd: equity,
  unrealizedPnl: 0,
  updatedAt: 1,
  ...patch,
})

const position = (id: string, size: number, patch: Partial<AccountPosition> = {}): AccountPosition => ({
  id,
  instId: 'BTC-USDT-SWAP',
  ref: 'BTCUSDT-PERP.OKX',
  type: 'SWAP',
  side: 'long',
  size,
  avgPrice: 100,
  markPrice: 101,
  unrealizedPnl: 1,
  liquidationPrice: null,
  marginRatio: null,
  margin: null,
  leverage: 3,
  marginMode: 'cross',
  updatedAt: 1,
  ...patch,
})

const order = (id: string, state: string, patch: Partial<AccountOrder> = {}): AccountOrder => ({
  id,
  clientId: '',
  instId: 'BTC-USDT',
  ref: 'BTCUSDT.OKX',
  side: 'buy',
  kind: 'limit',
  state,
  price: 100,
  size: 1,
  filled: 0,
  avgFillPrice: null,
  tag: '',
  external: true,
  createdAt: 1,
  updatedAt: 1,
  ...patch,
})

const fill = (tradeId: string, time: number, patch: Partial<AccountFill> = {}): AccountFill => ({
  id: `BTC-USDT:${tradeId}`,
  tradeId,
  orderId: 'o1',
  clientId: '',
  instId: 'BTC-USDT',
  ref: 'BTCUSDT.OKX',
  side: 'buy',
  price: 100,
  size: 1,
  fee: -0.1,
  feeCcy: 'USDT',
  liquidity: 'taker',
  tag: '',
  external: true,
  time,
  ...patch,
})

describe('applyAccountEvent', () => {
  it('snapshot 整体替换；其余事件不改传入的对象', () => {
    const before = emptyAccountState()
    const frozen = JSON.stringify(before)
    const next = applyAccountEvent(before, { type: 'balances', equityUsd: 5, balances: [balance('USDT', 5)] })
    expect(JSON.stringify(before)).toBe(frozen)
    expect(next.balances).toHaveLength(1)
    const replaced = applyAccountEvent(next, { type: 'snapshot', state: emptyAccountState() })
    expect(replaced).toEqual(emptyAccountState())
  })

  it('余额：同一币种后到的覆盖先到的，权益和现金都为 0 的币种移除，总权益拿不到时沿用旧的', () => {
    let state = applyAccountEvent(emptyAccountState(), {
      type: 'balances',
      equityUsd: 100,
      balances: [balance('USDT', 100), balance('BTC', 1)],
    })
    state = applyAccountEvent(state, { type: 'balances', equityUsd: null, balances: [balance('USDT', 90)] })
    expect(state.equityUsd).toBe(100)
    expect(state.balances.map((item) => [item.ccy, item.equity])).toEqual([
      ['USDT', 90],
      ['BTC', 1],
    ])
    state = applyAccountEvent(state, { type: 'balances', equityUsd: 90, balances: [balance('BTC', 0)] })
    expect(state.balances.map((item) => item.ccy)).toEqual(['USDT'])
  })

  it('仓位：按编号覆盖，数量为 0 就是平掉了', () => {
    let state = applyAccountEvent(emptyAccountState(), {
      type: 'positions',
      positions: [position('p1', 2), position('p2', 1, { side: 'short' })],
    })
    state = applyAccountEvent(state, { type: 'positions', positions: [position('p1', 3)] })
    expect(state.positions.map((item) => [item.id, item.size])).toEqual([
      ['p1', 3],
      ['p2', 1],
    ])
    state = applyAccountEvent(state, { type: 'positions', positions: [position('p1', 0)] })
    expect(state.positions.map((item) => item.id)).toEqual(['p2'])
  })

  it('委托：按编号覆盖；终态的只留最近 ORDERS_KEEP 个，在途的一个不丢', () => {
    let state = applyAccountEvent(emptyAccountState(), {
      type: 'orders',
      orders: [order('live-1', 'live', { updatedAt: 0 })],
    })
    state = applyAccountEvent(state, {
      type: 'orders',
      orders: [order('live-1', 'partially_filled', { filled: 0.5, updatedAt: 5 })],
    })
    expect(state.orders).toMatchObject([{ id: 'live-1', state: 'partially_filled', filled: 0.5 }])
    const many = Array.from({ length: ORDERS_KEEP + 10 }, (_, index) =>
      order(`done-${index}`, 'filled', { updatedAt: 100 + index }),
    )
    state = applyAccountEvent(state, { type: 'orders', orders: many })
    expect(state.orders).toHaveLength(ORDERS_KEEP + 1)
    expect(state.orders.some((item) => item.id === 'live-1')).toBe(true)
    expect(state.orders.some((item) => item.id === 'done-0')).toBe(false)
    expect(state.orders.some((item) => item.id === `done-${ORDERS_KEEP + 9}`)).toBe(true)
  })

  it('成交：同一笔只留一次（对账补上来的和推送来的重叠也一样），按时间升序，只留最近 FILLS_KEEP 笔', () => {
    let state = applyAccountEvent(emptyAccountState(), {
      type: 'fills',
      fills: [fill('2', 20), fill('1', 10)],
    })
    state = applyAccountEvent(state, { type: 'fills', fills: [fill('2', 20), fill('3', 30)] })
    expect(state.fills.map((item) => item.tradeId)).toEqual(['1', '2', '3'])
    const many = Array.from({ length: FILLS_KEEP + 5 }, (_, index) => fill(`m${index}`, 1000 + index))
    state = applyAccountEvent(state, { type: 'fills', fills: many })
    expect(state.fills).toHaveLength(FILLS_KEEP)
    expect(state.fills.at(-1)?.tradeId).toBe(`m${FILLS_KEEP + 4}`)
  })

  it('提醒：同一编号只留一次，最多 ALERTS_KEEP 条', () => {
    const alert = (n: number) => ({
      id: `external:${n}`,
      kind: 'external_order' as const,
      message: { id: 'market.test.alert', message: 'm' },
      instId: 'BTC-USDT',
      orderId: String(n),
      time: n,
    })
    let state = applyAccountEvent(emptyAccountState(), { type: 'alert', alert: alert(1) })
    expect(applyAccountEvent(state, { type: 'alert', alert: alert(1) })).toBe(state)
    for (let n = 2; n < ALERTS_KEEP + 5; n += 1) state = applyAccountEvent(state, { type: 'alert', alert: alert(n) })
    expect(state.alerts).toHaveLength(ALERTS_KEEP)
    expect(state.alerts.at(-1)?.orderId).toBe(String(ALERTS_KEEP + 4))
  })

  it('我们的 tag 不算外部下单', () => {
    expect(isOwnTag(KATANA_ORDER_TAG)).toBe(true)
    expect(isOwnTag('')).toBe(false)
    expect(isOwnTag('159881cb7207BCDE')).toBe(false)
  })
})

/** 内存里的账户数据源：订阅先推快照，emit 往所有订阅者推增量，状态自己也折一份当「真值」。 */
function memoryAccount() {
  let truth: AccountState = emptyAccountState()
  const subscribers = new Set<{ onEvent: (event: AccountEvent) => void; onStatus: (live: boolean) => void }>()
  const feed: AccountFeed = {
    subscribe(onEvent, onStatus) {
      const entry = { onEvent, onStatus }
      subscribers.add(entry)
      onEvent({ type: 'snapshot', state: truth })
      onStatus(true)
      return () => {
        subscribers.delete(entry)
      }
    },
  }
  return {
    feed,
    truth: () => truth,
    subscribers: () => subscribers.size,
    emit(event: AccountEvent) {
      truth = applyAccountEvent(truth, event)
      for (const entry of subscribers) entry.onEvent(event)
    },
  }
}

const fold = (events: readonly AccountEvent[]) =>
  events.reduce((state, event) => applyAccountEvent(state, event), emptyAccountState())

describe('account.watch 经线路', () => {
  it('先收快照再收增量，前端折出来的状态和服务那边的一样', async () => {
    const memory = memoryAccount()
    memory.emit({ type: 'balances', equityUsd: 100, balances: [balance('USDT', 100)] })
    const h = createHarness({ account: memory.feed })
    const events = collector<AccountEvent>()
    const stop = h.remote().account!.subscribe(events.push, events.status)
    await h.transport.flush()
    expect(events.items[0]).toMatchObject({ type: 'snapshot' })
    expect(events.statuses.at(-1)).toEqual({ live: true })

    memory.emit({ type: 'positions', positions: [position('p1', 2)] })
    memory.emit({ type: 'orders', orders: [order('o1', 'live')] })
    memory.emit({ type: 'fills', fills: [fill('1', 10)] })
    await h.transport.flush()
    expect(events.items).toHaveLength(4)
    expect(fold(events.items)).toEqual(memory.truth())

    stop()
    await h.transport.flush()
    expect(memory.subscribers()).toBe(0)
  })

  it('断线期间的变化不会丢：重连后重订，第一条又是快照，折出来仍然一样', async () => {
    const memory = memoryAccount()
    const h = createHarness({ account: memory.feed })
    const events = collector<AccountEvent>()
    h.remote().account!.subscribe(events.push, events.status)
    await h.transport.flush()
    memory.emit({ type: 'fills', fills: [fill('1', 10)] })
    await h.transport.flush()

    h.transport.drop()
    expect(events.statuses.at(-1)).toEqual({ live: false, message: '本机服务已断开' })
    memory.emit({ type: 'fills', fills: [fill('2', 20)] })
    memory.emit({ type: 'positions', positions: [position('p1', 1)] })
    h.transport.connect()
    await h.transport.flush()

    const reopened = events.items.filter((event) => event.type === 'snapshot')
    expect(reopened).toHaveLength(2)
    expect(fold(events.items)).toEqual(memory.truth())
    expect(memory.truth().fills.map((item) => item.tradeId)).toEqual(['1', '2'])
    expect(events.statuses.at(-1)).toEqual({ live: true })
  })

  it('没有 account 能力：前端的数据源上没有 account；直接开通道回 unsupported 并带原因', async () => {
    const h = createHarness()
    expect(h.remote().account).toBeUndefined()
    const errors: WireError[] = []
    h.transport.link.open(
      'account.watch',
      { source: 'sim' },
      { data: () => {}, status: () => {}, done: () => {}, error: (error) => errors.push(error) },
    )
    await h.transport.flush()
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({ code: 'unsupported', reason: { code: 'source_unsupported' } })
  })

  it('参数严格：多一个字段（比如有人想顺手带个密钥）就是 invalid_request，服务不会把它当回事', async () => {
    const memory = memoryAccount()
    const h = createHarness({ account: memory.feed })
    const errors: WireError[] = []
    h.transport.link.open('account.watch', { source: 'sim', apiKey: 'AK-should-never-be-here' } as never, {
      data: () => {},
      status: () => {},
      done: () => {},
      error: (error) => errors.push(error),
    })
    await h.transport.flush()
    expect(errors[0]).toMatchObject({ code: 'invalid_request' })
    expect(memory.subscribers()).toBe(0)
  })
})
