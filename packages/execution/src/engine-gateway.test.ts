// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  type InstrumentInput,
  type Intent,
  type Order,
  createLedger,
  createMemoryPort,
  type Ledger,
} from '@katanaview/ledger'
import { T0, why } from '@katanaview/ledger/testing'
import type { EngineCall } from './engine-intake.ts'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort, createVenueSpy, rawPrint } from './test-port.ts'
import type { GatewayResult, OrderRequest, Venue } from './types.ts'

// 引擎的下单意图经网关（#1490，ADR 0042 第 1 条）：by 是 'engine'，必须带实例；交易锁 → 账户限额 → 实例额度与状态；
// 台账里每张单记着是哪个实例下的（意图的策略编号）。回放用测试自己放的逐笔成交；手算的结果写在用例注释里。

const PERP = 'PERP@t'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
}
const START = T0 + 1000

async function setup(decorate: (venue: Venue) => Venue = (venue) => venue) {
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
    decorateVenue: (venue) => spy.decorate(decorate(venue)),
  })
  fake.start(1, START)
  const opened = gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP, initialCash: '100000' })
  if (!opened.ok) throw new Error(why(opened))
  fake.feed(PERP, [rawPrint(START + 1, 100, 100)])
  return { ledger, gateway, fake, spy, account: opened.id! }
}

const req = (account: string, side: 'buy' | 'sell', qty: string, extra: Partial<OrderRequest> = {}): OrderRequest => ({
  account,
  instrument: PERP,
  side,
  type: 'market',
  qty,
  ...extra,
})
const call = (patch: Partial<EngineCall> = {}): EngineCall => ({
  instance: 'trend-btc',
  state: 'running',
  limits: { maxPosition: '5', maxOrderNotional: '1000' },
  ...patch,
})
const orders = (ledger: Ledger) => ledger.query({ kind: 'orders' }) as Order[]
const intents = (ledger: Ledger) => ledger.query({ kind: 'intents' }) as Intent[]
const failure = (result: GatewayResult) => {
  expect(result.ok).toBe(false)
  return result as Extract<GatewayResult, { ok: false }>
}

describe('引擎调用方：必须带实例', () => {
  it('不带 engine、不带 instance、instance 为空：拒，code instance，不下单', async () => {
    const { gateway, account, ledger } = await setup()
    for (const bad of [undefined, {}, { instance: '' }] as (EngineCall | undefined)[]) {
      expect(failure(gateway.place(req(account, 'buy', '1'), 'engine', bad))).toMatchObject({
        code: 'instance',
        rule: 'instance',
      })
    }
    expect(orders(ledger)).toHaveLength(0)
  })

  it('带实例的合规单放行：台账里这张单记着是策略（by strategy）、指向一条意图，意图的策略编号就是实例，引擎的委托号存在 clientId', async () => {
    const { gateway, account, ledger } = await setup()
    const result = gateway.place(req(account, 'buy', '2'), 'engine', call({ clientOrderId: 'c-1' }))
    expect(result).toMatchObject({ ok: true })
    const [order] = orders(ledger)
    const [intent] = intents(ledger)
    expect(order).toMatchObject({ by: 'strategy', clientId: 'c-1', intentId: intent!.id })
    expect(intent).toMatchObject({ by: 'strategy', strategyId: 'trend-btc', verdict: 'allowed', rulesHit: [] })
    // 人下的单没有这些
    gateway.place(req(account, 'buy', '1'), 'ui')
    expect(orders(ledger).filter((item) => item.by === 'strategy')).toHaveLength(1)
  })

  it('同一个引擎委托号再来一次：还是那张单，不重复下', async () => {
    const { gateway, account, ledger } = await setup()
    const first = gateway.place(req(account, 'buy', '1'), 'engine', call({ clientOrderId: 'c-1' }))
    const again = gateway.place(req(account, 'buy', '1'), 'engine', call({ clientOrderId: 'c-1' }))
    expect(again).toMatchObject({ ok: true, id: (first as { id: string }).id })
    expect(orders(ledger)).toHaveLength(1)
  })
})

describe('引擎委托号去重只在实例名下（#1495）', () => {
  // 「功能不在就会失败」：把 placeEngine 的去重换回按整个账户找（ordersOf(account).find(clientId)），这条立刻红（B 拿到 A 的委托号）。
  it('实例 A、B 先后用同一个引擎委托号：B 的单照常过检查、下出去，拿到自己的委托号；A 再来一次仍是 A 的那张', async () => {
    const { gateway, account, ledger } = await setup()
    const first = gateway.place(req(account, 'buy', '1'), 'engine', call({ instance: 'inst-a', clientOrderId: 'c-1' }))
    expect(first).toMatchObject({ ok: true })
    const other = gateway.place(req(account, 'buy', '1'), 'engine', call({ instance: 'inst-b', clientOrderId: 'c-1' }))
    expect(other).toMatchObject({ ok: true })
    const firstId = (first as { id: string }).id
    const otherId = (other as { id: string }).id
    expect(otherId).not.toBe(firstId)
    expect(orders(ledger)).toHaveLength(2)
    const owner = new Map(intents(ledger).map((intent) => [intent.id, intent.strategyId]))
    expect(orders(ledger).map((order) => [order.id, owner.get(order.intentId ?? ''), order.clientId])).toEqual(
      expect.arrayContaining([
        [firstId, 'inst-a', 'c-1'],
        [otherId, 'inst-b', 'c-1'],
      ]),
    )
    // A 自己重试：还是 A 的那张，不重复下
    const again = gateway.place(req(account, 'buy', '1'), 'engine', call({ instance: 'inst-a', clientOrderId: 'c-1' }))
    expect(again).toMatchObject({ ok: true, id: firstId })
    expect(orders(ledger)).toHaveLength(2)
  })

  it('B 的单按它自己的检查被拒（超过 B 的最大仓位），不会拿到 A 的委托号', async () => {
    const { gateway, account } = await setup()
    gateway.place(req(account, 'buy', '1'), 'engine', call({ instance: 'inst-a', clientOrderId: 'c-1' }))
    const other = gateway.place(
      req(account, 'buy', '3'),
      'engine',
      call({ instance: 'inst-b', clientOrderId: 'c-1', limits: { maxPosition: '2', maxOrderNotional: '1000' } }),
    )
    expect(failure(other)).toMatchObject({ rule: 'max_position' })
  })
})

describe('实例额度（下单前拦）', () => {
  it('超过最大仓位：拒，原因写最大仓位，被拒的也记一条意图（verdict rejected，rulesHit max_position），不下单', async () => {
    const { gateway, account, ledger } = await setup()
    const refused = failure(
      gateway.place(
        req(account, 'buy', '6'),
        'engine',
        call({ limits: { maxPosition: '5', maxOrderNotional: '100000' } }),
      ),
    )
    expect(refused).toMatchObject({ code: 'budget', rule: 'max_position' })
    expect(why(refused)).toContain('最大仓位 5')
    expect(orders(ledger)).toHaveLength(0)
    expect(intents(ledger)).toMatchObject([
      { verdict: 'rejected', rulesHit: ['max_position'], strategyId: 'trend-btc' },
    ])
  })

  it('仓位按实例算，含已成交和挂着的同向单：先买 3 成交，再挂 1.5 的限价，再买 1 就超过 5', async () => {
    const { gateway, account, fake, ledger } = await setup()
    expect(gateway.place(req(account, 'buy', '3'), 'engine', call())).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(START + 2, 100, 100)])
    expect(gateway.place(req(account, 'buy', '1.5', { type: 'limit', price: '90' }), 'engine', call())).toMatchObject({
      ok: true,
    })
    expect(failure(gateway.place(req(account, 'buy', '1'), 'engine', call()))).toMatchObject({
      rule: 'max_position',
    })
    // 另一个实例的仓位互不相干
    expect(gateway.place(req(account, 'buy', '1'), 'engine', call({ instance: 'trend-eth' }))).toMatchObject({
      ok: true,
    })
    expect(orders(ledger).length).toBeGreaterThan(2)
  })

  it('超过单笔名义上限：拒，原因写单笔名义；市价单用最新价（100）算', async () => {
    const { gateway, account } = await setup()
    // 11 手 × 最新价 100 = 1100 > 1000
    const refused = failure(
      gateway.place(
        req(account, 'buy', '11'),
        'engine',
        call({ limits: { maxPosition: '50', maxOrderNotional: '1000' } }),
      ),
    )
    expect(refused).toMatchObject({ code: 'budget', rule: 'max_order_notional' })
    expect(why(refused)).toContain('单笔名义上限 1000')
    expect(
      gateway.place(
        req(account, 'buy', '10'),
        'engine',
        call({ limits: { maxPosition: '50', maxOrderNotional: '1000' } }),
      ),
    ).toMatchObject({ ok: true })
  })
})

describe('实例状态', () => {
  it('risk_paused（以及 paused、stopped）：开仓拒，只放行减仓单', async () => {
    const { gateway, account, fake } = await setup()
    expect(gateway.place(req(account, 'buy', '2'), 'engine', call())).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(START + 2, 100, 100)])
    for (const state of ['risk_paused', 'paused', 'stopped']) {
      const refused = failure(gateway.place(req(account, 'buy', '1'), 'engine', call({ state })))
      expect(refused).toMatchObject({ code: 'instance', rule: 'instance_state' })
    }
    expect(why(failure(gateway.place(req(account, 'buy', '1'), 'engine', call({ state: 'risk_paused' }))))).toContain(
      '风控暂停',
    )
    // 减仓照放
    expect(gateway.place(req(account, 'sell', '1'), 'engine', call({ state: 'risk_paused' }))).toMatchObject({
      ok: true,
    })
  })

  it('声明 reduce_only 却会加仓：拒', async () => {
    const { gateway, account } = await setup()
    expect(failure(gateway.place(req(account, 'buy', '1'), 'engine', call({ reduceOnly: true })))).toMatchObject({
      rule: 'reduce_only',
    })
  })
})

describe('声明只减仓的单（#1991）', () => {
  /** 多 2，实例挂一张只减仓的止损 2（触发 95）。 */
  async function guarded(decorate?: (venue: Venue) => Venue) {
    const env = await setup(decorate)
    env.gateway.place(req(env.account, 'buy', '2'), 'engine', call())
    env.fake.feed(PERP, [rawPrint(START + 2, 100, 100)])
    const placed = env.gateway.place(
      req(env.account, 'sell', '2', { type: 'stop', stopPrice: '95' }),
      'engine',
      call({ reduceOnly: true }),
    )
    if (!placed.ok) throw new Error(why(placed))
    return { ...env, stop: placed.id! }
  }

  it('标记交给场所：人先平掉仓位，止损再触发也不会反向开仓', async () => {
    const { gateway, account, ledger, fake, spy, stop } = await guarded()
    expect(spy.calls.submit.at(-1)).toMatchObject({ id: stop, reduceOnly: true })
    expect(spy.calls.submit[0]).not.toHaveProperty('reduceOnly')
    expect(gateway.protection(stop)).toEqual({ reduceOnly: true })
    gateway.place(req(account, 'sell', '2'), 'ui')
    fake.feed(PERP, [rawPrint(START + 3, 100, 100)])
    fake.feed(PERP, [rawPrint(START + 4, 94, 100)])
    const net = ledger.derive().positions(account)
    expect(net.filter((row) => Number(row.qty) !== 0)).toEqual([])
  })

  it('场所传不了只减仓：留着这张单，但不说它只减仓', async () => {
    const { gateway, stop } = await guarded((venue) => ({ ...venue, reduceOnly: false }))
    expect(gateway.protection(stop)).toEqual({ reduceOnly: false })
  })
})

describe('交易锁与账户限额先过', () => {
  it('交易锁锁着：开仓拒（locked），减仓放行', async () => {
    const { gateway, account, fake } = await setup()
    expect(gateway.place(req(account, 'buy', '2'), 'engine', call())).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(START + 2, 100, 100)])
    gateway.setLocked(true)
    expect(failure(gateway.place(req(account, 'buy', '1'), 'engine', call()))).toMatchObject({
      code: 'locked',
      rule: 'lock',
    })
    expect(gateway.place(req(account, 'sell', '1'), 'engine', call())).toMatchObject({ ok: true })
  })

  it('0021 的账户限额照旧管引擎的单：最大笔数 1，第二张开仓单被风控拦下', async () => {
    const { gateway, account } = await setup()
    const set = gateway.risk.action({
      type: 'limit.set',
      limit: { kind: 'maxTrades', accountId: account, value: '1', action: 'reduceOnly', lossThreshold: null },
      confirmed: true,
    })
    expect(set.ok).toBe(true)
    expect(gateway.place(req(account, 'buy', '1'), 'engine', call())).toMatchObject({ ok: true })
    expect(failure(gateway.place(req(account, 'buy', '1'), 'engine', call()))).toMatchObject({
      code: 'risk',
      rule: 'account_limit',
    })
  })
})

describe('场所', () => {
  it('没有场所的账户（OKX 等）：拒，原因指向 #407，被拒的意图不记（账户没有场所）也不下单', async () => {
    const { gateway, ledger } = await setup()
    // 交易所账户经回报入口进台账（没有场所）：一个实盘账户
    gateway.reports.link(
      { provider: 'okx', ref: 'okx:1:live', env: 'live', name: 'OKX-001', currency: 'USDT' },
      'connected',
      false,
    )
    const id = (ledger.queryAll({ kind: 'accounts' }) as { id: string; name: string }[]).find(
      (item) => item.name === 'OKX-001',
    )!.id
    const refused = failure(gateway.place(req(id, 'buy', '1'), 'engine', call()))
    expect(refused).toMatchObject({ code: 'venue', rule: 'venue' })
    expect(why(refused)).toContain('这个账户的场所还没接')
    expect(orders(ledger)).toHaveLength(0)
  })
})

describe('改单、撤单只认这个实例名下的', () => {
  it('撤自己的单放行；撤人下的单、别的实例的单拒（instance）', async () => {
    const { gateway, account, ledger } = await setup()
    const mine = gateway.place(
      req(account, 'buy', '1', { type: 'limit', price: '90' }),
      'engine',
      call({ clientOrderId: 'c-1' }),
    )
    const human = gateway.place(req(account, 'buy', '1', { type: 'limit', price: '89' }), 'ui')
    const mineId = (mine as { id: string }).id
    expect(gateway.engineOrderId(account, 'trend-btc', 'c-1')).toBe(mineId)
    expect(gateway.engineOrderId(account, 'trend-eth', 'c-1')).toBeNull()
    expect(failure(gateway.cancel((human as { id: string }).id, 'engine', call()))).toMatchObject({ code: 'instance' })
    expect(failure(gateway.cancel(mineId, 'engine', call({ instance: 'trend-eth' })))).toMatchObject({
      code: 'instance',
    })
    expect(gateway.cancel(mineId, 'engine', call())).toMatchObject({ ok: true })
    expect(orders(ledger).find((item) => item.id === mineId)?.state).toBe('canceled')
  })

  it('改大数量按多出来的量过实例额度；暂停时改大拒', async () => {
    const { gateway, account } = await setup()
    const placed = gateway.place(
      req(account, 'buy', '2', { type: 'limit', price: '90' }),
      'engine',
      call({ clientOrderId: 'c-1' }),
    )
    const id = (placed as { id: string }).id
    expect(failure(gateway.amend(id, { qty: '9' }, 'engine', call()))).toMatchObject({ rule: 'max_position' })
    expect(failure(gateway.amend(id, { qty: '3' }, 'engine', call({ state: 'paused' })))).toMatchObject({
      rule: 'instance_state',
    })
    expect(gateway.amend(id, { qty: '3' }, 'engine', call())).toMatchObject({ ok: true })
    expect(gateway.amend(id, { qty: '1' }, 'engine', call({ state: 'paused' }))).toMatchObject({ ok: true })
  })
})

describe('请求显式声明 reduceOnly 的引擎单不加仓不反手（#4021）', () => {
  it('空仓与超仓传 request.reduceOnly: true 必拒，且减仓单须向场所透传 reduceOnly', async () => {
    const { gateway, account, ledger, fake, spy } = await setup()
    // 1) 空仓传 request.reduceOnly: true（未在 EngineCall 里重复写 reduceOnly）不得开出空仓
    const onFlat = gateway.place(req(account, 'sell', '1', { reduceOnly: true }), 'engine', call())
    expect(onFlat.ok).toBe(false)
    fake.feed(PERP, [rawPrint(START + 2, 100, 100)])
    expect(
      ledger
        .derive()
        .positions(account)
        .filter((r) => Number(r.qty) !== 0),
    ).toEqual([])

    // 2) 开多 2 后，传 request.reduceOnly: true 卖 3（超过持仓）不得反手开空
    expect(gateway.place(req(account, 'buy', '2'), 'engine', call()).ok).toBe(true)
    fake.feed(PERP, [rawPrint(START + 3, 100, 100)])
    const over = gateway.place(req(account, 'sell', '3', { reduceOnly: true }), 'engine', call())
    expect(over.ok).toBe(false)

    // 3) 传 request.reduceOnly: true 挂合法减仓单（卖 1），必须把 reduceOnly: true 传给场所并记入台账
    const valid = gateway.place(
      req(account, 'sell', '1', { type: 'limit', price: '110', reduceOnly: true }),
      'engine',
      call(),
    )
    expect(valid.ok).toBe(true)
    expect(spy.calls.submit.at(-1)).toMatchObject({ id: (valid as { id: string }).id, reduceOnly: true })
    expect(orders(ledger).find((o) => o.id === (valid as { id: string }).id)?.reduceOnly).toBe(true)
  })
})

describe('场所传不了只减仓时的挂单（#4021）', () => {
  it('没上锁也不收只减仓的挂单：仓位先被别的单平掉后，它会反手开仓；市价平仓照放', async () => {
    const { gateway, account, ledger, fake } = await setup((venue) => ({ ...venue, reduceOnly: false }))
    expect(gateway.place(req(account, 'buy', '2'), 'ui').ok).toBe(true)
    fake.feed(PERP, [rawPrint(START + 2, 100, 100)])
    const resting = { type: 'limit', price: '110', reduceOnly: true } as const
    expect(gateway.place(req(account, 'sell', '2', resting), 'ui')).toMatchObject({ ok: false, code: 'venue' })
    expect(gateway.place(req(account, 'sell', '2', { reduceOnly: true }), 'ui').ok).toBe(true)
    fake.feed(PERP, [rawPrint(START + 3, 100, 100)])
    fake.feed(PERP, [rawPrint(START + 4, 120, 100)])
    expect(
      ledger
        .derive()
        .positions(account)
        .filter((row) => Number(row.qty) !== 0),
    ).toEqual([])
  })
})
