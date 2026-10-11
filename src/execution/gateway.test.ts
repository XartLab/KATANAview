import { describe, expect, it } from 'vite-plus/test'
import type { InstrumentInput } from '../ledger/actions'
import { createLedger, type Ledger } from '../ledger/ledger-store'
import { createMemoryPort, type LedgerPort } from '../ledger/port'
import { T0 } from '../ledger/test-data'
import type { Order, Trade } from '../ledger/types'
import { createGateway, TRADE_LOCK_KEY, type ExecutionGateway } from './gateway'
import { createFakeReplayPort, rawPrint } from './test-port'
import type { OrderRequest } from './types'

// Execution Gateway 的测试（决策记录 0006、0016）：交易锁、账户权威与场所、Agent 的待确认订单、下单到成交写进台账的整条线。
// 回放用测试自己放的逐笔成交（test-port.ts），价格最小价位 1、数量步长 0；手算的结果写在用例注释里。

const PERP = 'PERP@t'
const SPOT = 'SPOT@t'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
  [SPOT]: { ref: SPOT, kind: 'spot', base: 'S', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
}
/** 回放开始的时刻；账本的「现在」在它之后一天，成交时间不会落在未来。 */
const START = T0 + 1000
const t = (ms: number) => START + ms

async function setup(options: { storage?: Map<string, string>; port?: LedgerPort } = {}) {
  let counter = 0
  const port = options.port ?? createMemoryPort()
  const ledger = createLedger({
    open: () => Promise.resolve(port),
    now: () => T0 + 24 * 3600_000,
    newId: () => `l${Math.random().toString(16).slice(2, 10)}${++counter}`,
  })
  await ledger.ready
  const memory = options.storage ?? new Map<string, string>()
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, v: string) => void memory.set(key, v),
  }
  const fake = createFakeReplayPort()
  let ids = 0
  const gateway = createGateway({
    ledger,
    storage,
    replay: fake.port,
    specFor: (ref) => SPECS[ref] ?? null,
    newId: () => `g${++ids}x${Math.random().toString(16).slice(2, 10)}`,
  })
  return { ledger, gateway, fake, memory, storage, port }
}

/** 开始回放并开一个回放账户。 */
async function withAccount(extra: Parameters<ExecutionGateway['openReplayAccount']>[0] | null = null) {
  const env = await setup()
  env.fake.start(1, START)
  const opened = env.gateway.openReplayAccount(extra ?? { name: '回放', currency: 'USDT' })
  if (!opened.ok) throw new Error(opened.message)
  return { ...env, account: opened.id! }
}

const orders = (ledger: Ledger, account?: string) => ledger.query({ kind: 'orders', account }) as Order[]
const trades = (ledger: Ledger, account?: string) => ledger.query({ kind: 'trades', account }) as Trade[]
const limit = (
  account: string,
  side: 'buy' | 'sell',
  qty: string,
  price: string,
  extra: Partial<OrderRequest> = {},
): OrderRequest => ({
  account,
  instrument: PERP,
  side,
  type: 'limit',
  qty,
  price,
  ...extra,
})

describe('回放账户', () => {
  it('没在回放就开不了；开了以后账户来源是 replay，绑着这一段回放；起始资金记成入金流水', async () => {
    const env = await setup()
    expect(env.gateway.openReplayAccount({ name: '回放', currency: 'USDT' })).toMatchObject({
      ok: false,
      code: 'ended',
    })
    env.fake.start(1, START)
    const opened = env.gateway.openReplayAccount({ name: '回放', currency: 'USDT', initialCash: '10000' })
    expect(opened.ok).toBe(true)
    const [account] = env.ledger.query({ kind: 'accounts' }) as { source: string; external: { provider: string } }[]
    expect(account).toMatchObject({ source: 'replay', external: { provider: 'replay' } })
    expect(env.ledger.query({ kind: 'cashflows' })).toMatchObject([{ kind: 'deposit', amount: '10000', time: START }])
  })
})

describe('下单到成交', () => {
  it('限价买单：挂着等，价格穿过才成交；部分成交按逐笔量；成交、委托状态、持仓都进台账', async () => {
    const { ledger, gateway, fake, account } = await withAccount({
      name: '回放',
      currency: 'USDT',
      commissionRate: '0.001',
    })
    const placed = gateway.place(limit(account, 'buy', '5', '100'), 'ui')
    expect(placed).toMatchObject({ ok: true })
    expect(orders(ledger)).toMatchObject([{ state: 'working', qty: '5', price: '100', filledQty: '0' }])

    // 价 100 触价不成（要穿过）；价 99 量 3 → 3@100
    fake.feed(PERP, [rawPrint(t(10), 100, 9), rawPrint(t(20), 99, 3)])
    expect(orders(ledger)).toMatchObject([{ state: 'partial', filledQty: '3', avgPrice: '100' }])
    expect(trades(ledger)).toMatchObject([{ side: 'buy', qty: '3', price: '100', time: t(20), liquidity: 'maker' }])
    // 手续费 = 100 × 3 × 0.001 = 0.3 USDT
    expect(trades(ledger)[0].fees).toEqual([{ kind: 'commission', amount: '0.3', currency: 'USDT' }])
    expect(gateway.positions(account)).toMatchObject([{ qty: '3', avgPrice: '100', last: '99' }])

    // 价 98 量 4 → 只要剩下的 2@100，委托成交完
    fake.feed(PERP, [rawPrint(t(30), 98, 4)])
    expect(orders(ledger)).toMatchObject([{ state: 'filled', filledQty: '5', avgPrice: '100', endedAt: t(30) }])
    expect(trades(ledger).map((x) => x.qty)).toEqual(['3', '2'])
    // 持仓 5 @100；最新价 98 → 浮动盈亏 (98 − 100) × 5 = −10
    expect(gateway.positions(account)).toMatchObject([
      { qty: '5', avgPrice: '100', last: '98', unrealized: { currency: 'USDT', amount: '-10' } },
    ])
  })

  it('提交时刻同一毫秒及以前的逐笔不参与：提交后才放出的、时间更早的逐笔也不成交', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' }, 'ui')
    fake.feed(PERP, [rawPrint(START, 90, 5)])
    expect(trades(ledger)).toHaveLength(0)
    fake.feed(PERP, [rawPrint(t(1), 91, 5)])
    expect(trades(ledger)).toMatchObject([{ price: '91', qty: '1', liquidity: 'taker' }])
  })

  it('括号单：入场成交后止盈止损才有额度；一边成交另一边撤掉（OCO）', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    const placed = gateway.place(limit(account, 'buy', '2', '100', { takeProfit: '110', stopLoss: '95' }), 'ui')
    expect(placed).toMatchObject({ ok: true })
    expect(orders(ledger).map((o) => `${o.type}/${o.side}/${o.state}`)).toEqual([
      'limit/buy/working',
      'limit/sell/working',
      'stop/sell/working',
    ])
    // 入场没成交时价格冲到 111：止盈单睡着，不成交
    fake.feed(PERP, [rawPrint(t(10), 111, 9)])
    expect(trades(ledger)).toHaveLength(0)
    // 价 99 量 2 → 入场 2@100 成交完；价 111 量 9 → 止盈 2@110（限价卖，111 > 110 穿过，按 110）；止损被撤
    fake.feed(PERP, [rawPrint(t(20), 99, 2), rawPrint(t(30), 111, 9)])
    expect(trades(ledger).map((x) => `${x.side}${x.qty}@${x.price}`)).toEqual(['buy2@100', 'sell2@110'])
    expect(orders(ledger).map((o) => o.state)).toEqual(['filled', 'filled', 'canceled'])
    expect(orders(ledger)[2].comment).toBe('OCO：另一边已成交')
    expect(gateway.positions(account)).toMatchObject([{ qty: '0' }])
    // 平仓盈亏 (110 − 100) × 2 = 20
    expect(ledger.query({ kind: 'matches', account })).toMatchObject([{ pnl: '20' }])
  })

  it('括号单：入场只成交一部分时，出场额度只有已成交的那部分，止盈止损共用这份额度', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    gateway.place(limit(account, 'buy', '4', '100', { takeProfit: '110', stopLoss: '95' }), 'ui')
    // t10 价99 量1：入场 1@100（已成交 1）。
    // t20 价111 量9：止盈（限价卖110，111 穿过）额度 = 入场已成交 1 − 出场已成交 0 = 1 → 1@110；止损额度 0，睡着。持仓 0。
    fake.feed(PERP, [rawPrint(t(10), 99, 1), rawPrint(t(20), 111, 9)])
    expect(trades(ledger).map((x) => `${x.side}${x.qty}@${x.price}`)).toEqual(['buy1@100', 'sell1@110'])
    expect(gateway.positions(account)).toMatchObject([{ qty: '0' }])
    // t30 价99 量1：入场再成交 1（已成交 2，额度 2 − 1 = 1），量被入场用完。
    // t40 价94 量9：入场先吃剩下的 2@100（已成交 4）；止损（94 ≤ 95 触发）额度 4 − 1 = 3 → 市价卖 3@94。
    fake.feed(PERP, [rawPrint(t(30), 99, 1), rawPrint(t(40), 94, 9)])
    expect(trades(ledger).map((x) => `${x.side}${x.qty}@${x.price}`)).toEqual([
      'buy1@100',
      'sell1@110',
      'buy1@100',
      'buy2@100',
      'sell3@94',
    ])
    // 出场合计 1 + 3 = 4 = 入场总量，持仓平了；两张出场单都没"成交完"但没有额度了 → 撤销（已成交的部分留着）
    expect(gateway.positions(account)).toMatchObject([{ qty: '0' }])
    expect(orders(ledger).map((o) => `${o.state}:${o.filledQty}`)).toEqual(['filled:4', 'canceled:1', 'canceled:3'])
  })

  it('撤单、改价：改价后重新排队，之前的逐笔不算', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    const id = gateway.place(limit(account, 'buy', '1', '100'), 'ui').ok ? orders(ledger)[0].id : ''
    expect(gateway.amend(id, { price: '95' }, 'ui')).toMatchObject({ ok: true })
    expect(orders(ledger)[0]).toMatchObject({ price: '95', state: 'working' })
    // 价 99 不到 95，不成交；价 94 → 1@95
    fake.feed(PERP, [rawPrint(t(10), 99, 5), rawPrint(t(20), 94, 5)])
    expect(trades(ledger)).toMatchObject([{ price: '95', qty: '1' }])
    expect(gateway.amend(id, { price: '90' }, 'ui')).toMatchObject({ ok: false, code: 'ended' })
    // 撤单
    const second = gateway.place(limit(account, 'buy', '1', '80'), 'ui')
    expect(gateway.cancel(second.ok ? second.id! : '', 'ui')).toMatchObject({ ok: true })
    expect(orders(ledger).map((o) => o.state)).toEqual(['filled', 'canceled'])
  })

  it('平仓：撤掉这个品种的挂单，再市价平掉；反手：平掉再反向开同样多', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '3' }, 'ui')
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    gateway.place(limit(account, 'sell', '1', '120'), 'ui')
    expect(gateway.close(account, PERP, 'ui')).toMatchObject({ ok: true })
    // 挂着的卖单被撤；市价卖 3
    expect(orders(ledger).map((o) => `${o.side}/${o.type}/${o.state}`)).toEqual([
      'buy/market/filled',
      'sell/limit/canceled',
      'sell/market/working',
    ])
    fake.feed(PERP, [rawPrint(t(20), 101, 9)])
    expect(gateway.positions(account)).toMatchObject([{ qty: '0' }])
    expect(gateway.close(account, PERP, 'ui')).toMatchObject({ ok: false, code: 'position' })

    // 反手：多 2 → 卖 4 → 空 2
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '2' }, 'ui')
    fake.feed(PERP, [rawPrint(t(30), 100, 9)])
    expect(gateway.reverse(account, PERP, 'ui')).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(t(40), 100, 9)])
    expect(gateway.positions(account)).toMatchObject([{ qty: '-2' }])
  })

  it('不能做空的品种：卖出不能超过持仓，也没有反手', async () => {
    const { gateway, fake, account } = await withAccount()
    const sell = (qty: string): OrderRequest => ({ account, instrument: SPOT, side: 'sell', type: 'market', qty })
    expect(gateway.place(sell('1'), 'ui')).toMatchObject({ ok: false, code: 'position' })
    gateway.place({ account, instrument: SPOT, side: 'buy', type: 'market', qty: '2' }, 'ui')
    fake.feed(SPOT, [rawPrint(t(10), 50, 9)])
    expect(gateway.place(sell('3'), 'ui')).toMatchObject({ ok: false, code: 'position' })
    expect(gateway.reverse(account, SPOT, 'ui')).toMatchObject({ ok: false, code: 'position' })
    expect(gateway.place(sell('2'), 'ui')).toMatchObject({ ok: true })
  })

  it('请求不合法的拒绝，并且什么都没写进台账', async () => {
    const { ledger, gateway, account } = await withAccount()
    const bad = (patch: Partial<OrderRequest>) =>
      gateway.place({ ...limit(account, 'buy', '1', '100'), ...patch }, 'ui')
    expect(bad({ qty: '0' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(bad({ price: '100.5' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(bad({ price: null })).toMatchObject({ ok: false, code: 'invalid' })
    expect(bad({ type: 'stop' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(bad({ instrument: 'NOPE@t' })).toMatchObject({ ok: false, code: 'unknown' })
    expect(bad({ takeProfit: '90' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(bad({ stopLoss: '101' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(orders(ledger)).toHaveLength(0)
  })

  it('回放结束：挂着的单过期，逐笔订阅撤掉，不能再下单；刷新页面留下的旧挂单撤单时标成过期', async () => {
    const env = await withAccount()
    const { ledger, gateway, fake, account } = env
    gateway.place(limit(account, 'buy', '1', '100'), 'ui')
    expect(fake.tapeCount()).toBe(1)
    fake.stop()
    expect(orders(ledger)).toMatchObject([{ state: 'expired', comment: '回放结束' }])
    expect(fake.tapeCount()).toBe(0)
    expect(gateway.place(limit(account, 'buy', '1', '100'), 'ui')).toMatchObject({ ok: false, code: 'ended' })

    // 另一次页面（新的页面标记，回放编号又从 1 起）：旧账户不会被新一段回放认走
    await ledger.flush()
    const second = await setup({ port: env.port, storage: env.memory })
    second.fake.start(1, START)
    expect(second.gateway.place(limit(account, 'buy', '1', '100'), 'ui')).toMatchObject({ ok: false, code: 'ended' })
  })
})

describe('改单与旧挂单', () => {
  it('改价等于重新排队：同价的单里排到后面，之前的逐笔不算', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    const a = gateway.place(limit(account, 'buy', '1', '100'), 'ui')
    const b = gateway.place(limit(account, 'buy', '1', '100'), 'ui')
    // A 把价格改成同一个价：A 重新排队，排到 B 后面
    gateway.amend(a.ok ? a.id! : '', { price: '101' }, 'ui')
    gateway.amend(a.ok ? a.id! : '', { price: '100' }, 'ui')
    // 价 99 量 1：这一笔只够一张，先来的 B 吃
    fake.feed(PERP, [rawPrint(t(10), 99, 1)])
    expect(
      orders(ledger)
        .map((o) => `${o.id === (b.ok ? b.id : '') ? 'B' : 'A'}:${o.state}`)
        .sort(),
    ).toEqual(['A:working', 'B:filled'])
  })

  it('刷新页面留下的挂单：场所不认得，撤单把它标成过期（绑的回放不在了才行）', async () => {
    const env = await withAccount()
    const placed = env.gateway.place(limit(env.account, 'buy', '1', '100'), 'ui')
    await env.ledger.flush()
    const second = await setup({ port: env.port, storage: env.memory })
    const stale = second.ledger.query({ kind: 'orders' }) as Order[]
    expect(stale).toMatchObject([{ id: placed.ok ? placed.id : '', state: 'working' }])
    second.fake.start(1, START)
    expect(second.gateway.cancel(stale[0].id, 'ui')).toMatchObject({ ok: true })
    expect(second.ledger.query({ kind: 'orders' })).toMatchObject([{ state: 'expired' }])
  })
})

describe('全局交易锁', () => {
  it('锁上时下单、改单、撤单、平仓、反手、接受待确认订单全拒，台账里什么也没多；解锁后恢复', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '2' }, 'ui')
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    const resting = gateway.place(limit(account, 'sell', '1', '130'), 'ui')
    const pending = gateway.submitPending(limit(account, 'buy', '1', '90'), '理由')
    expect(pending.ok).toBe(true)
    const before = { orders: orders(ledger).length, trades: trades(ledger).length }

    gateway.setLocked(true)
    expect(gateway.store.state.locked).toBe(true)
    const locked = { ok: false, code: 'locked' }
    expect(gateway.place(limit(account, 'buy', '1', '90'), 'ui')).toMatchObject(locked)
    expect(gateway.amend(resting.ok ? resting.id! : '', { price: '131' }, 'ui')).toMatchObject(locked)
    expect(gateway.cancel(resting.ok ? resting.id! : '', 'ui')).toMatchObject(locked)
    expect(gateway.close(account, PERP, 'ui')).toMatchObject(locked)
    expect(gateway.reverse(account, PERP, 'ui')).toMatchObject(locked)
    expect(gateway.cancelAll(account, undefined, 'ui')).toMatchObject(locked)
    expect(gateway.acceptPending(pending.ok ? pending.id! : '')).toMatchObject(locked)
    expect(gateway.submitPending(limit(account, 'buy', '1', '90'), '')).toMatchObject(locked)
    expect({ orders: orders(ledger).length, trades: trades(ledger).length }).toEqual(before)
    expect(gateway.store.state.pending[0].state).toBe('pending')

    // 锁拦的是进口：已经挂在场所里的单照常撮合
    fake.feed(PERP, [rawPrint(t(20), 131, 9)])
    expect(trades(ledger).at(-1)).toMatchObject({ side: 'sell', qty: '1', price: '130' })

    gateway.setLocked(false)
    expect(gateway.place(limit(account, 'buy', '1', '90'), 'ui')).toMatchObject({ ok: true })
  })

  it('锁存在本机存储里：刷新页面（新的 Gateway）还是锁着；别的标签页改了，下一次操作就认', async () => {
    const env = await setup()
    env.gateway.setLocked(true)
    expect(env.memory.get(TRADE_LOCK_KEY)).toBe('1')
    const reloaded = await setup({ storage: env.memory })
    expect(reloaded.gateway.store.state.locked).toBe(true)
    // 另一个标签页解锁（直接写存储）：这边没收到事件也不会放过——每次操作都现读
    env.memory.set(TRADE_LOCK_KEY, '0')
    reloaded.fake.start(1, START)
    const opened = reloaded.gateway.openReplayAccount({ name: 'a', currency: 'USDT' })
    expect(reloaded.gateway.place(limit(opened.ok ? opened.id! : '', 'buy', '1', '100'), 'ui')).toMatchObject({
      ok: true,
    })
    expect(reloaded.gateway.store.state.locked).toBe(false)
    env.memory.set(TRADE_LOCK_KEY, '1')
    expect(reloaded.gateway.place(limit(opened.ok ? opened.id! : '', 'buy', '1', '100'), 'ui')).toMatchObject({
      ok: false,
      code: 'locked',
    })
  })
})

describe('账户权威与场所', () => {
  it('手工、导入账户不能下单；来源与场所对不上就拒（回放账户只能用回放场所）', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    const manual = ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }
    expect(gateway.place(limit(manual.id, 'buy', '1', '100'), 'ui')).toMatchObject({
      ok: false,
      code: 'venue',
      message: expect.stringContaining('只记已经发生的事'),
    })

    // 请求里写了别的场所
    expect(gateway.place(limit(account, 'buy', '1', '100', { venue: 'binance' }), 'ui')).toMatchObject({
      ok: false,
      code: 'venue',
    })
    expect(gateway.place(limit(account, 'buy', '1', '100', { venue: 'replay' }), 'ui')).toMatchObject({ ok: true })

    // 实盘账户（别的适配器建的）：回放场所不接
    const other = ledger.claimAdapter('binance')
    const live = other({
      type: 'account.create',
      name: '实盘',
      currency: 'USDT',
      source: 'live',
      external: { provider: 'binance', ref: 'main' },
    }) as { id: string }
    expect(gateway.place(limit(live.id, 'buy', '1', '100'), 'ui')).toMatchObject({
      ok: false,
      code: 'venue',
      message: expect.stringContaining('还没有接场所'),
    })

    // 来源是回放、绑的却是别的提供方：来源与场所对不上
    const mixed = other({
      type: 'account.create',
      name: '串了',
      currency: 'USDT',
      source: 'replay',
      external: { provider: 'binance', ref: 'x' },
    }) as { id: string }
    expect(gateway.place(limit(mixed.id, 'buy', '1', '100'), 'ui')).toMatchObject({ ok: false, code: 'venue' })
    void fake
  })

  it('台账里订单和成交只有 Gateway 的写入口写得了：别人拿 adapter 来源直接写、再占一次写入口都不行', async () => {
    const { ledger, account } = await withAccount()
    expect(() => ledger.claimAdapter('replay')).toThrow('已经被占用')
    expect(
      ledger.action(
        {
          type: 'order.add',
          account,
          orders: [{ instrument: PERP, side: 'buy', type: 'market', qty: '1', state: 'working', createdAt: START }],
        },
        'adapter:replay',
      ).ok,
    ).toBe(false)
    // 界面、Agent、导入器写回放账户的订单、成交都不行
    for (const origin of ['ui', 'agent', 'import'] as const) {
      expect(
        ledger.action(
          {
            type: 'order.add',
            account,
            orders: [{ instrument: PERP, side: 'buy', type: 'market', qty: '1', state: 'canceled', createdAt: START }],
          },
          origin,
        ).ok,
      ).toBe(false)
      expect(
        ledger.action(
          {
            type: 'trade.add',
            account,
            trades: [{ instrument: PERP, side: 'buy', qty: '1', price: '100', time: START }],
          },
          origin,
        ).ok,
      ).toBe(false)
    }
  })
})

describe('Agent 的待确认订单', () => {
  it('Agent 不能直接下单；提交的是待确认订单，不进台账，人接受后才下单', async () => {
    const { ledger, gateway, account } = await withAccount()
    expect(gateway.place(limit(account, 'buy', '1', '100'), 'agent' as never)).toMatchObject({
      ok: false,
      code: 'actor',
    })
    expect(gateway.cancel('x', 'agent' as never)).toMatchObject({ ok: false, code: 'actor' })
    expect(gateway.close(account, PERP, 'agent' as never)).toMatchObject({ ok: false, code: 'actor' })

    const submitted = gateway.submitPending(limit(account, 'buy', '1', '100'), '回踩买入')
    expect(submitted).toMatchObject({ ok: true })
    expect(orders(ledger)).toHaveLength(0)
    expect(gateway.store.state.pending).toMatchObject([{ state: 'pending', note: '回踩买入' }])

    const accepted = gateway.acceptPending(submitted.ok ? submitted.id! : '')
    expect(accepted).toMatchObject({ ok: true })
    expect(orders(ledger)).toMatchObject([{ state: 'working', comment: 'Agent 提交，人工确认：回踩买入' }])
    expect(gateway.store.state.pending[0]).toMatchObject({ state: 'accepted' })
    // 处理过的不能再处理
    expect(gateway.acceptPending(submitted.ok ? submitted.id! : '')).toMatchObject({ ok: false })
  })

  it('提交时就校验：不合法的请求当场被拒；人拒绝的不下单；接受时账户出了问题（回放结束）会被拒并记下原因', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    expect(gateway.submitPending(limit(account, 'buy', '0', '100'), '')).toMatchObject({ ok: false, code: 'invalid' })
    expect(gateway.store.state.pending).toHaveLength(0)

    const a = gateway.submitPending(limit(account, 'buy', '1', '100'), '')
    const b = gateway.submitPending(limit(account, 'buy', '1', '101'), '')
    expect(gateway.rejectPending(a.ok ? a.id! : '')).toMatchObject({ ok: true })
    fake.stop()
    expect(gateway.acceptPending(b.ok ? b.id! : '')).toMatchObject({ ok: false, code: 'ended' })
    expect(gateway.store.state.pending.map((x) => x.state)).toEqual(['rejected', 'rejected'])
    expect(orders(ledger)).toHaveLength(0)
  })
})
