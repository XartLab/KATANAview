// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  type InstrumentInput,
  type Order,
  type Trade,
  createLedger,
  type Ledger,
  createMemoryPort,
  type LedgerPort,
} from '@katanaview/ledger'
import { T0, why, messageContaining } from '@katanaview/ledger/testing'
import { createGateway, TRADE_LOCK_KEY, type ExecutionGateway } from './gateway.ts'
import { createFakeReplayPort, rawPrint } from './test-port.ts'
import type { OrderRequest } from './types.ts'

// Execution Gateway 的测试（决策记录 0006、0016）：交易锁、账户权威与场所、Agent 的待确认订单、下单到成交写进台账的整条线。
// 回放用测试自己放的逐笔成交（test-port.ts），价格最小价位 1、数量步长 0；手算的结果写在用例注释里。

const PERP = 'PERP@t'
const SPOT = 'SPOT@t'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
  [SPOT]: { ref: SPOT, kind: 'spot', base: 'S', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '1' },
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
  const opened = env.gateway.openReplayAccount(extra ?? { name: '回放', currency: 'USDT', instrument: PERP })
  if (!opened.ok) throw new Error(why(opened))
  return { ...env, account: opened.id! }
}

const orders = (ledger: Ledger, account?: string) => ledger.query({ kind: 'orders', account }) as Order[]
const trades = (ledger: Ledger, account?: string) => ledger.query({ kind: 'trades', account }) as Trade[]
const live = (ledger: Ledger) => orders(ledger).filter((o) => o.state === 'working' || o.state === 'partial')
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
    expect(env.gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP })).toMatchObject({
      ok: false,
      code: 'ended',
    })
    env.fake.start(1, START)
    const opened = env.gateway.openReplayAccount({
      name: '回放',
      currency: 'USDT',
      instrument: PERP,
      initialCash: '10000',
    })
    expect(opened.ok).toBe(true)
    const [account] = env.ledger.query({ kind: 'accounts' }) as { source: string; external: { provider: string } }[]
    expect(account).toMatchObject({ source: 'replay', external: { provider: 'replay' } })
    expect(env.ledger.query({ kind: 'cashflows' })).toMatchObject([{ kind: 'deposit', amount: '10000', time: START }])
  })
})

describe('下单到成交', () => {
  it('限价买单：挂着等，价格穿过才成交；部分成交按逐笔量；成交、委托状态、仓位都进台账', async () => {
    const { ledger, gateway, fake, account } = await withAccount({
      name: '回放',
      currency: 'USDT',
      instrument: PERP,
      commissionRate: '0.001',
    })
    fake.feed(PERP, [rawPrint(t(1), 101, 1)])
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
    fake.feed(PERP, [rawPrint(t(1), 101, 1)])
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

  it('全平：一批（账户，品种）各自平仓，哪条没平都在 legs 里，别的不受影响；重复的只平一次', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '3' }, 'ui')
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    gateway.place(limit(account, 'sell', '1', '120'), 'ui')
    // 第二条是没有持仓的品种：这一条失败，第一条照平
    const result = gateway.flatten(
      [
        { accountId: account, instrument: PERP },
        { accountId: account, instrument: PERP },
        { accountId: account, instrument: SPOT },
      ],
      'ui',
    )
    expect(result).toMatchObject({ ok: false, code: 'position' })
    expect(result.legs).toEqual([
      { accountId: account, instrument: PERP, ok: true, message: messageContaining('已平仓') },
      { accountId: account, instrument: SPOT, ok: false, message: messageContaining('没有仓位') },
    ])
    // 挂单被撤，市价卖 3 只提交了一次
    expect(orders(ledger).map((o) => `${o.side}/${o.type}/${o.state}`)).toEqual([
      'buy/market/filled',
      'sell/limit/canceled',
      'sell/market/working',
    ])
    fake.feed(PERP, [rawPrint(t(20), 101, 9)])
    expect(gateway.positions(account)).toMatchObject([{ qty: '0' }])
    // 全平成功
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' }, 'ui')
    fake.feed(PERP, [rawPrint(t(30), 101, 9)])
    expect(gateway.flatten([{ accountId: account, instrument: PERP }], 'ui')).toMatchObject({
      ok: true,
      message: messageContaining('平了 1 条'),
    })
    expect(gateway.flatten([], 'ui')).toMatchObject({ ok: false, code: 'invalid', legs: [] })
    expect(gateway.flatten([{ accountId: account, instrument: PERP }], 'agent' as never)).toMatchObject({
      ok: false,
      code: 'actor',
    })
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

  it('不能做空的品种：卖出不能超过仓位，也没有反手', async () => {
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

  it('回放停了（退出）：挂着的单留在台账里不动，逐笔订阅撤掉，不能再下单；刷新页面后旧账户不会被新一段认走', async () => {
    const env = await withAccount()
    const { ledger, gateway, fake, account } = env
    gateway.place(limit(account, 'buy', '1', '100'), 'ui')
    expect(fake.tapeCount()).toBe(1)
    fake.stop()
    expect(orders(ledger)).toMatchObject([{ state: 'working' }])
    expect(gateway.store.state.ended).toEqual({ accountId: account, resumable: true })
    expect(fake.tapeCount()).toBe(0)
    expect(gateway.place(limit(account, 'buy', '1', '100'), 'ui')).toMatchObject({ ok: false, code: 'ended' })

    // 另一次页面（新的页面标记，回放编号又从 1 起）：旧账户不会被新一段回放认走
    await ledger.flush()
    const second = await setup({ port: env.port, storage: env.memory })
    second.fake.start(1, START)
    expect(second.gateway.place(limit(account, 'buy', '1', '100'), 'ui')).toMatchObject({ ok: false, code: 'ended' })
  })
})

describe('仓位上的止盈止损（保护单）', () => {
  const buy = async (qty = '3') => {
    const env = await withAccount()
    env.gateway.place({ account: env.account, instrument: PERP, side: 'buy', type: 'market', qty }, 'ui')
    env.fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    return env
  }
  it('设止盈止损：量是现在的仓位，方向相反；止盈穿过成交，另一张自动撤；平仓盈亏手算对得上', async () => {
    const { ledger, gateway, fake, account } = await buy()
    expect(gateway.setProtection(account, PERP, { takeProfit: '110', stopLoss: '95' }, 'ui')).toMatchObject({
      ok: true,
    })
    expect(live(ledger).map((o) => `${o.type}/${o.side}/${o.qty}/${o.price ?? o.stopPrice}`)).toEqual([
      'limit/sell/3/110',
      'stop/sell/3/95',
    ])
    // 价 111 量 9：止盈限价卖 110，111 穿过 → 3@110；止损撤
    fake.feed(PERP, [rawPrint(t(20), 111, 9)])
    expect(trades(ledger).map((x) => `${x.side}${x.qty}@${x.price}`)).toEqual(['buy3@100', 'sell3@110'])
    expect(orders(ledger).map((o) => o.state)).toEqual(['filled', 'filled', 'canceled'])
    expect(gateway.positions(account)).toMatchObject([{ qty: '0' }])
    // (110 − 100) × 3 = 30
    expect(ledger.query({ kind: 'matches', account })).toMatchObject([{ pnl: '30' }])
  })

  it('止损触发：价格到了止损价，按那一笔的价成交；止盈撤；亏损 (94 − 100) × 3 = −18', async () => {
    const { ledger, gateway, fake, account } = await buy()
    gateway.setProtection(account, PERP, { takeProfit: '110', stopLoss: '95' }, 'ui')
    fake.feed(PERP, [rawPrint(t(20), 94, 9)])
    expect(trades(ledger).map((x) => `${x.side}${x.qty}@${x.price}`)).toEqual(['buy3@100', 'sell3@94'])
    expect(orders(ledger).map((o) => o.state)).toEqual(['filled', 'canceled', 'filled'])
    expect(ledger.query({ kind: 'matches', account })).toMatchObject([{ pnl: '-18' }])
  })

  it('已有的保护单改价，不新建；null 撤掉这一边；方向不对的价当场拒，什么都不改', async () => {
    const { ledger, gateway, account } = await buy()
    gateway.setProtection(account, PERP, { takeProfit: '110' }, 'ui')
    const [first] = live(ledger)
    expect(gateway.setProtection(account, PERP, { takeProfit: '112' }, 'ui')).toMatchObject({ ok: true })
    expect(live(ledger)).toMatchObject([{ id: first.id, price: '112' }])
    // 止盈要在最新价（100）上方，止损要在下方；两边一起设时第二边不合法，第一边也不留
    expect(gateway.setProtection(account, PERP, { takeProfit: '99' }, 'ui')).toMatchObject({
      ok: false,
      code: 'invalid',
    })
    expect(gateway.setProtection(account, PERP, { takeProfit: '113', stopLoss: '101' }, 'ui')).toMatchObject({
      ok: false,
      code: 'invalid',
    })
    expect(live(ledger)).toMatchObject([{ id: first.id, price: '112' }])
    expect(gateway.setProtection(account, PERP, { stopLoss: '96' }, 'ui')).toMatchObject({ ok: true })
    expect(live(ledger)).toHaveLength(2)
    expect(gateway.setProtection(account, PERP, { takeProfit: null }, 'ui')).toMatchObject({ ok: true })
    expect(live(ledger).map((o) => o.type)).toEqual(['stop'])
    expect(gateway.setProtection(account, PERP, {}, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
  })

  it('空头仓位的止盈在下、止损在上；没有仓位不能设；锁上不能设', async () => {
    const env = await withAccount()
    const { ledger, gateway, fake, account } = env
    expect(gateway.setProtection(account, PERP, { takeProfit: '90' }, 'ui')).toMatchObject({
      ok: false,
      code: 'position',
    })
    gateway.place({ account, instrument: PERP, side: 'sell', type: 'market', qty: '2' }, 'ui')
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    expect(gateway.setProtection(account, PERP, { takeProfit: '105' }, 'ui')).toMatchObject({
      ok: false,
      code: 'invalid',
    })
    expect(gateway.setProtection(account, PERP, { takeProfit: '90', stopLoss: '105' }, 'ui')).toMatchObject({
      ok: true,
    })
    expect(live(ledger).map((o) => `${o.type}/${o.side}`)).toEqual(['limit/buy', 'stop/buy'])
    gateway.setLocked(true)
    // 锁着时移除止损（放松保护）被拒；撤止盈、收紧放行见 lock-reduce-only.test.ts
    expect(gateway.setProtection(account, PERP, { stopLoss: null }, 'ui')).toMatchObject({
      ok: false,
      code: 'locked',
    })
  })

  it('仓位变小，保护单缩到仓位那么大；仓位平了（手动平仓），保护单跟着撤', async () => {
    const { ledger, gateway, fake, account } = await buy()
    gateway.setProtection(account, PERP, { takeProfit: '110', stopLoss: '95' }, 'ui')
    // 手动卖 1：持仓 3 → 2，两张保护单的量缩到 2
    gateway.place({ account, instrument: PERP, side: 'sell', type: 'market', qty: '1' }, 'ui')
    fake.feed(PERP, [rawPrint(t(20), 101, 9)])
    expect(live(ledger).map((o) => o.qty)).toEqual(['2', '2'])
    // 平仓：保护单与别的挂单都撤（平仓先撤单），仓位平
    expect(gateway.close(account, PERP, 'ui')).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(t(30), 101, 9)])
    expect(gateway.positions(account)).toMatchObject([{ qty: '0' }])
    expect(live(ledger)).toEqual([])
  })
})

describe('带着随单止盈止损平仓（回放账户）', () => {
  it('× 与只减仓的市价单都一次平掉，随单止盈止损跟着撤，不留下会开反向仓的单', async () => {
    for (const how of ['close', 'ticket'] as const) {
      const { ledger, gateway, fake, account } = await withAccount()
      gateway.place(limit(account, 'buy', '3', '100', { takeProfit: '110', stopLoss: '95' }), 'ui')
      fake.feed(PERP, [rawPrint(t(10), 99, 9)])
      const result =
        how === 'close'
          ? gateway.close(account, PERP, 'ui')
          : gateway.place({ account, instrument: PERP, side: 'sell', type: 'market', qty: '3', reduceOnly: true }, 'ui')
      expect(result).toMatchObject({ ok: true })
      fake.feed(PERP, [rawPrint(t(20), 101, 9)])
      expect(gateway.positions(account)).toMatchObject([{ qty: '0' }])
      expect(orders(ledger).filter((o) => o.state === 'working' || o.state === 'partial')).toEqual([])
      fake.feed(PERP, [rawPrint(t(30), 94, 9), rawPrint(t(40), 111, 9)])
      expect(gateway.positions(account)).toMatchObject([{ qty: '0' }])
    }
  })
})

describe('暂停、继续与结束一次回放交易', () => {
  const accountOf = (ledger: Ledger) =>
    (ledger.query({ kind: 'accounts' }) as { id: string; replay: { lastTime: number; endedAt: number | null } }[])[0]

  it('回放账户记着品种、起点、资金、佣金；成交一发生就把最后一刻往前推', async () => {
    const { ledger, gateway, fake, account } = await withAccount({
      name: '回放',
      currency: 'USDT',
      instrument: PERP,
      initialCash: '10000',
      commissionRate: '0.0004',
      commissionPerUnit: '0.5',
    })
    expect(accountOf(ledger).replay).toMatchObject({
      instrument: PERP,
      start: START,
      cash: '10000',
      commissionRate: '0.0004',
      commissionPerUnit: '0.5',
      lastTime: START,
      endedAt: null,
    })
    // 记过资金的永续账户下单要按最新价算保证金（决策记录 0026）：先放一笔逐笔，市价单才有价可算
    fake.feed(PERP, [rawPrint(t(5), 100, 1)])
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '2' }, 'ui')
    fake.feed(PERP, [rawPrint(t(40), 100, 9)])
    expect(accountOf(ledger).replay.lastTime).toBe(t(40))
    // 手续费 = 100 × 2 × 0.0004 + 2 × 0.5 = 1.08
    expect(trades(ledger)[0].fees).toEqual([{ kind: 'commission', amount: '1.08', currency: 'USDT' }])
  })

  it('specOf 只读：台账里没有的品种问品种目录，不往台账里写（界面渲染时会调它）；回放到的最新价要有逐笔才有', async () => {
    const env = await setup()
    expect(env.gateway.specOf(PERP)).toMatchObject({ ref: PERP, quote: 'USDT' })
    expect(env.gateway.specOf('NOPE@t')).toBeNull()
    expect(env.ledger.query({ kind: 'instruments' })).toEqual([])
    env.fake.start(1, START)
    const opened = env.gateway.openReplayAccount({ name: 'a', currency: 'USDT', instrument: PERP })
    const id = opened.ok ? opened.id! : ''
    expect(env.gateway.quote(id, PERP)).toBeNull()
    env.fake.feed(PERP, [rawPrint(t(10), 100, 1)])
    expect(env.gateway.quote(id, PERP)).toBe('100')
  })

  it('ownQuote（#336）：回放账户只用回放到的价；没有逐笔、回放结束是 null；手工账户没有自己的行情（undefined，走实时价）', async () => {
    const env = await setup()
    env.fake.start(1, START)
    const opened = env.gateway.openReplayAccount({ name: 'a', currency: 'USDT', instrument: PERP })
    const id = opened.ok ? opened.id! : ''
    expect(env.gateway.ownQuote(id, PERP)).toBeNull()
    env.fake.feed(PERP, [rawPrint(t(10), 100, 1)])
    expect(env.gateway.ownQuote(id, PERP)).toBe('100')
    env.fake.feed(PERP, [rawPrint(t(20), 104, 1)])
    expect(env.gateway.ownQuote(id, PERP)).toBe('104')
    const manual = env.ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui')
    expect(env.gateway.ownQuote(manual.ok ? manual.id! : 'x', PERP)).toBeUndefined()
    expect(env.gateway.ownQuote('不存在', PERP)).toBeUndefined()
    env.fake.stop()
    expect(env.gateway.ownQuote(id, PERP)).toBeNull()
  })

  it('品种不认得、资金不合法、重复开都拒；一段回放只有一个账户', async () => {
    const env = await setup()
    env.fake.start(1, START)
    const open = (extra: Record<string, unknown>) =>
      env.gateway.openReplayAccount({ name: 'a', currency: 'USDT', instrument: PERP, ...extra } as never)
    expect(open({ instrument: 'NOPE@t' })).toMatchObject({ ok: false, code: 'unknown' })
    expect(open({ currency: 'CNY' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(open({ initialCash: '0' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(open({ commissionRate: '-1' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(open({ slippageTicks: 1.5 })).toMatchObject({ ok: false, code: 'invalid' })
    expect(open({})).toMatchObject({ ok: true })
    expect(open({})).toMatchObject({ ok: false, code: 'invalid' })
    expect(env.ledger.query({ kind: 'accounts' })).toHaveLength(1)
  })

  it('退出回放：挂单留在台账里，弹出结果（可继续）；下一段回放里继续，账户重新绑上，挂单接回，之后的逐笔照常成交', async () => {
    const env = await withAccount()
    const { ledger, gateway, fake, account } = env
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '2' }, 'ui')
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    gateway.place(limit(account, 'buy', '1', '90'), 'ui')
    gateway.setProtection(account, PERP, { takeProfit: '110', stopLoss: '80' }, 'ui')
    fake.stop()
    expect(gateway.store.state.ended).toEqual({ accountId: account, resumable: true })
    expect(gateway.pausedReplayAccounts().map((a) => a.id)).toEqual([account])
    expect(gateway.replayAccount()).toBeUndefined()
    expect(live(ledger).map((o) => `${o.type}/${o.side}`)).toEqual(['limit/buy', 'limit/sell', 'stop/sell'])

    // 回放时刻比账户记到的最后一刻早，接不上
    fake.start(2, START)
    expect(gateway.resumeReplayAccount(account)).toMatchObject({ ok: false, code: 'invalid' })
    fake.stop()
    fake.start(3, t(10))
    expect(gateway.resumeReplayAccount(account)).toMatchObject({ ok: true })
    expect(gateway.store.state.ended).toBeNull()
    expect(gateway.replayAccount()?.id).toBe(account)
    expect(gateway.pausedReplayAccounts()).toEqual([])
    // 接回的挂单照常撮合：价 89 吃 1@90 的限价买（止损在 80，没到），价 111 吃止盈
    fake.feed(PERP, [rawPrint(t(20), 89, 9)])
    expect(trades(ledger).map((x) => `${x.side}${x.qty}@${x.price}`)).toEqual(['buy2@100', 'buy1@90'])
    fake.feed(PERP, [rawPrint(t(30), 111, 9)])
    // 保护单是持仓 2 时设的（量 2），止盈成交 2@110；剩下的 1 没有保护
    expect(trades(ledger).at(-1)).toMatchObject({ side: 'sell', qty: '2', price: '110' })
    expect(gateway.positions(account)).toMatchObject([{ qty: '1' }])
  })

  it('反手还没成交就暂停：续接以后第一笔就打到止损价，也只反手一次', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' }, 'ui')
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    gateway.setProtection(account, PERP, { stopLoss: '90' }, 'ui')
    expect(gateway.reverse(account, PERP, 'ui').ok).toBe(true)
    fake.stop()
    fake.start(3, t(10))
    expect(gateway.resumeReplayAccount(account)).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(t(20), 89, 9)])
    fake.feed(PERP, [rawPrint(t(30), 89, 9)])
    expect(gateway.positions(account)).toMatchObject([{ qty: '-1' }])
    expect(live(ledger)).toEqual([])
  })

  it('跳回实时（结束）：挂单全撤，记下结束的时刻，弹出结果（不能继续）；结束的不能再继续；再停回放不会重复弹', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    gateway.place(limit(account, 'buy', '1', '90'), 'ui')
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' }, 'ui')
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    expect(gateway.finishReplayAccount(account)).toMatchObject({ ok: true })
    expect(live(ledger)).toEqual([])
    expect(accountOf(ledger).replay.endedAt).toBe(t(10))
    expect(gateway.store.state.ended).toEqual({ accountId: account, resumable: false })
    gateway.dismissEnded()
    fake.stop()
    expect(gateway.store.state.ended).toBeNull()
    fake.start(2, t(100))
    expect(gateway.resumeReplayAccount(account)).toMatchObject({ ok: false, code: 'ended' })
    expect(gateway.pausedReplayAccounts()).toEqual([])
  })

  it('没做过交易也没挂过单的回放，退出不弹结果', async () => {
    const { gateway, fake } = await withAccount()
    fake.stop()
    expect(gateway.store.state.ended).toBeNull()
  })

  it('删除这次记录：账户连同成交、委托、资金流水一起没了；挂单先撤', async () => {
    const { ledger, gateway, fake, account } = await withAccount({
      name: '回放',
      currency: 'USDT',
      instrument: PERP,
      initialCash: '1000',
    })
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' }, 'ui')
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    gateway.place(limit(account, 'buy', '1', '90'), 'ui')
    fake.stop()
    expect(gateway.deleteReplayRecord(account)).toMatchObject({ ok: true })
    expect(ledger.query({ kind: 'accounts' })).toEqual([])
    expect(trades(ledger)).toEqual([])
    expect(orders(ledger)).toEqual([])
    expect(ledger.query({ kind: 'cashflows' })).toEqual([])
    expect(gateway.store.state.ended).toBeNull()
    // 别的来源的账户不归它删
    const manual = ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }
    expect(gateway.deleteReplayRecord(manual.id)).toMatchObject({ ok: false, code: 'account' })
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

  it('刷新页面留下的挂单：场所不认得，撤单把它标成已撤销（绑的回放不在了才行）', async () => {
    const env = await withAccount()
    const placed = env.gateway.place(limit(env.account, 'buy', '1', '100'), 'ui')
    await env.ledger.flush()
    const second = await setup({ port: env.port, storage: env.memory })
    const stale = second.ledger.query({ kind: 'orders' }) as Order[]
    expect(stale).toMatchObject([{ id: placed.ok ? placed.id : '', state: 'working' }])
    second.fake.start(1, START)
    expect(second.gateway.cancel(stale[0].id, 'ui')).toMatchObject({ ok: true })
    expect(second.ledger.query({ kind: 'orders' })).toMatchObject([{ state: 'canceled' }])
  })
})

describe('全局交易锁', () => {
  it('锁上时只拦增加敞口的：开仓单、反手、接受开仓的待确认被拒，台账里什么也没多；平仓、撤单放行；解锁后恢复', async () => {
    const { ledger, gateway, fake, account } = await withAccount()
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '2' }, 'ui')
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    const resting = gateway.place(limit(account, 'sell', '1', '130'), 'ui')
    const pending = gateway.submitPending(limit(account, 'buy', '1', '90'), '理由', 'script:t')
    expect(pending.ok).toBe(true)
    const before = { orders: orders(ledger).length, trades: trades(ledger).length }

    gateway.setLocked(true)
    expect(gateway.store.state.locked).toBe(true)
    const locked = { ok: false, code: 'locked' }
    expect(gateway.place(limit(account, 'buy', '1', '90'), 'ui')).toMatchObject(locked)
    expect(gateway.reverse(account, PERP, 'ui')).toMatchObject(locked)
    expect(gateway.acceptPending(pending.ok ? pending.id! : '')).toMatchObject(locked)
    expect(gateway.submitPending(limit(account, 'buy', '1', '90'), '', 'script:t')).toMatchObject(locked)
    expect({ orders: orders(ledger).length, trades: trades(ledger).length }).toEqual(before)
    expect(gateway.store.state.pending[0].state).toBe('pending')

    // 减仓的放行：撤掉挂着的减仓卖单、平仓
    expect(gateway.cancel(resting.ok ? resting.id! : '', 'ui')).toMatchObject({ ok: true })
    expect(gateway.close(account, PERP, 'ui')).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(t(20), 100, 9)])
    expect(trades(ledger).at(-1)).toMatchObject({ side: 'sell', qty: '2' })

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
    const opened = reloaded.gateway.openReplayAccount({ name: 'a', currency: 'USDT', instrument: PERP })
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
    const { ledger, gateway, account } = await withAccount()
    const manual = ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }
    expect(gateway.place(limit(manual.id, 'buy', '1', '100'), 'ui')).toMatchObject({
      ok: false,
      code: 'venue',
      message: messageContaining('只记已经发生的事'),
    })

    // 请求里写了别的场所
    expect(gateway.place(limit(account, 'buy', '1', '100', { venue: 'BINANCE' }), 'ui')).toMatchObject({
      ok: false,
      code: 'venue',
    })
    expect(gateway.place(limit(account, 'buy', '1', '100', { venue: 'replay' }), 'ui')).toMatchObject({ ok: true })

    // 实盘账户（别的适配器建的）：回放场所不接
    const other = ledger.claimAdapter('elsewhere')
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
      message: messageContaining('还没有接场所'),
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

    const submitted = gateway.submitPending(limit(account, 'buy', '1', '100'), '回踩买入', 'script:t')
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
    expect(gateway.submitPending(limit(account, 'buy', '0', '100'), '', 'script:t')).toMatchObject({
      ok: false,
      code: 'invalid',
    })
    expect(gateway.store.state.pending).toHaveLength(0)

    const a = gateway.submitPending(limit(account, 'buy', '1', '100'), '', 'script:t')
    const b = gateway.submitPending(limit(account, 'buy', '1', '101'), '', 'script:t')
    expect(gateway.rejectPending(a.ok ? a.id! : '')).toMatchObject({ ok: true })
    fake.stop()
    expect(gateway.acceptPending(b.ok ? b.id! : '')).toMatchObject({ ok: false, code: 'ended' })
    expect(gateway.store.state.pending.map((x) => x.state)).toEqual(['rejected', 'rejected'])
    expect(orders(ledger)).toHaveLength(0)
  })
})

describe('decorateVenue：更新订阅走装饰后的场所', () => {
  it('装饰器包在 onUpdate 外面的，成交时能看到更新（服务靠它推 fill 事件）；dispose 时订阅被释放', async () => {
    const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => T0 + 24 * 3600_000 })
    await ledger.ready
    const fake = createFakeReplayPort()
    const seenFills: string[] = []
    let released = 0
    const gateway = createGateway({
      ledger,
      storage: { getItem: () => null, setItem: () => {} },
      replay: fake.port,
      specFor: (ref) => SPECS[ref] ?? null,
      decorateVenue: (venue) => ({
        ...venue,
        onUpdate: (listener) => {
          const stop = venue.onUpdate((update) => {
            listener(update)
            for (const fill of update.fills) seenFills.push(fill.orderId)
          })
          return () => {
            released += 1
            stop()
          }
        },
      }),
    })
    fake.start(1, START)
    const opened = gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP })
    if (!opened.ok) throw new Error(why(opened))
    fake.feed(PERP, [rawPrint(t(1), 100, 100)])
    const placed = gateway.place({ account: opened.id!, instrument: PERP, side: 'buy', type: 'market', qty: '1' }, 'ui')
    expect(placed).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(t(2), 100, 100)])
    expect(seenFills).toHaveLength(1)
    gateway.dispose()
    expect(released).toBe(1)
  })
})

describe('按 K 线估算的回放交易（#394，决策记录 0032）', () => {
  const MIN = 60_000
  /** 回放起点之后第 n 根 1 分钟线。 */
  const bar = (n: number, open: number, high: number, low: number, close: number, volume = 100) => ({
    time: START + n * MIN,
    end: START + (n + 1) * MIN,
    open,
    high,
    low,
    close,
    volume,
  })
  const metaOf = (ledger: Ledger) =>
    (ledger.query({ kind: 'accounts' }) as { replay: { fidelity?: string; lastTime: number } }[])[0].replay

  it('现货 TWAP 同一根 K 线两段穿价只成交一份，下一期仍能继续', async () => {
    const { fake, gateway, ledger } = await setup()
    fake.barsOnly(SPOT)
    fake.start(1, START)
    const opened = gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: SPOT })
    if (!opened.ok) throw Error(JSON.stringify(opened))
    const placed = gateway.place(
      {
        account: opened.id!,
        instrument: SPOT,
        side: 'buy',
        type: 'limit',
        qty: '5',
        price: '100',
        slice: { kind: 'twap', szLimit: '1', pxLimit: '100', timeInterval: '300', pxSpread: '0' },
      },
      'ui',
    )
    if (!placed.ok) throw Error(JSON.stringify(placed))
    for (const n of [0, 5]) {
      fake.feedBars(SPOT, [bar(n, 100, 102, 99, 101, 40)])
      const parent = ledger.orderById(placed.id!)!
      expect(parent.slice!.piece!.filledQty).toBe('1')
      expect(parent.filledQty).toBe(n === 0 ? '1' : '2')
      expect(trades(ledger).map((fill) => fill.qty)).toEqual(n === 0 ? ['1'] : ['1', '1'])
    }
  })

  it('这一段没有逐笔：账户记成按 K 线估算，撮合用已收盘的 K 线，不订逐笔', async () => {
    const env = await setup()
    env.fake.barsOnly(PERP)
    env.fake.start(1, START)
    const opened = env.gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP })
    const account = opened.ok ? opened.id! : ''
    expect(metaOf(env.ledger).fidelity).toBe('bar')
    expect(env.fake.barTapeCount()).toBe(1)
    expect(env.fake.tapeCount()).toBe(0)

    // 市价买 1、括号单止盈 103 止损 98：下一根（开盘在提交时刻）开100 高104 低97 收102
    // 入场：按开盘价 100；止盈止损都在这一根范围里 → 止盈这一根不成交（B6）；止损的额度在入场成交的那个点之后才有：
    // 路径 O100 L97 H104 C102，100→97 这一段止损到价按触发价 98
    env.gateway.place(
      { account, instrument: PERP, side: 'buy', type: 'market', qty: '1', takeProfit: '103', stopLoss: '98' },
      'ui',
    )
    env.fake.feedBars(PERP, [bar(0, 100, 104, 97, 102)])
    expect(trades(env.ledger).map((x) => `${x.side} ${x.price}x${x.qty} @${x.time - START}`)).toEqual([
      'buy 100x1 @0',
      'sell 98x1 @20000',
    ])
    expect(live(env.ledger)).toEqual([])
    expect(env.gateway.quote(account, PERP)).toBe('102')
    expect(metaOf(env.ledger).lastTime).toBe(t(20_000))
  })

  it('有逐笔的那一段照旧按逐笔撮合，账户上不带估算标记', async () => {
    const { ledger, fake } = await withAccount()
    expect(metaOf(ledger).fidelity).toBeUndefined()
    expect(fake.tapeCount()).toBe(1)
    expect(fake.barTapeCount()).toBe(0)
  })

  it('参考价只当最新价：不撮合，也不算账户走到了哪一刻', async () => {
    const env = await setup()
    env.fake.barsOnly(PERP)
    env.fake.start(1, START)
    const opened = env.gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP })
    const account = opened.ok ? opened.id! : ''
    env.gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' }, 'ui')
    env.fake.feedBars(PERP, [{ ...bar(0, 100, 104, 97, 102), end: START, reference: true }])
    expect(env.gateway.quote(account, PERP)).toBe('102')
    expect(trades(env.ledger)).toEqual([])
    expect(live(env.ledger)).toHaveLength(1)
  })

  it('这里没有成交数据、取不到：下单当场拒并说怎么办，恢复了照常收；已经挂着的不动', async () => {
    const env = await setup()
    env.fake.barsOnly(PERP)
    env.fake.start(1, START)
    const opened = env.gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP })
    const account = opened.ok ? opened.id! : ''
    const buy = () => env.gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' }, 'ui')
    expect(buy()).toMatchObject({ ok: true })
    env.fake.feedState(PERP, { state: 'none' })
    expect(env.gateway.replayFeed()).toEqual({ state: 'none' })
    expect(buy()).toMatchObject({ ok: false, message: { id: 'execution.venue.noReplayData' } })
    env.fake.feedState(PERP, { state: 'failed', detail: '断网' })
    expect(buy()).toMatchObject({ ok: false, message: { values: { detail: '断网' } } })
    expect(live(env.ledger)).toHaveLength(1)
    env.fake.feedState(PERP, null)
    expect(buy()).toMatchObject({ ok: true })
    expect(env.gateway.replayFeed()).toBeNull()
  })

  it('按逐笔撮合的回放交易接不到没有逐笔的那一段上；按 K 线估算的照样接得上', async () => {
    const tick = await withAccount()
    tick.fake.stop()
    tick.fake.barsOnly(PERP)
    tick.fake.start(2, t(10))
    expect(tick.gateway.resumeReplayAccount(tick.account)).toMatchObject({ ok: false, code: 'venue' })

    const env = await setup()
    env.fake.barsOnly(PERP)
    env.fake.start(1, START)
    const opened = env.gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP })
    env.fake.stop()
    env.fake.start(2, t(10))
    expect(env.gateway.resumeReplayAccount(opened.ok ? opened.id! : '')).toMatchObject({ ok: true })
    expect(env.fake.barTapeCount()).toBe(1)
  })
})
