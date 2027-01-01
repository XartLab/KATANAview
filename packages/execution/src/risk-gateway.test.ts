// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  type Account,
  type AccountSnapshot,
  type InstrumentInput,
  type Order,
  type Trade,
  utcClock,
  createLedger,
  type Ledger,
  createMemoryPort,
} from '@katanaview/ledger'
import { T0, why } from '@katanaview/ledger/testing'
import { createRiskStore, RISK_KEY } from './risk/store.ts'
import type { Limit, LimitAction, LimitKind } from './risk/types.ts'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort, createVenueSpy, rawPrint } from './test-port.ts'
import type { OrderRequest, VenueFactory } from './types.ts'
import type { ExchangeIdentity, ReportedFill } from './venue-reports.ts'

// 风险限额在 Gateway 里的执行（决策记录 0021）：越限后拒单 / 只许减仓 / 锁定、平仓与撤单放行、事前型限额、换日解除、
// 放宽的冷却、存储坏了不悄悄放行。回放用测试自己放的逐笔成交，价格最小价位 1；手算的结果写在用例注释里。

const PERP = 'PERP@t'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
}
const HOUR = 3600_000
/** 2026-10-01 00:00:01 UTC：回放从这一天开始，日界线用 UTC 0 点。 */
const START = T0 + 1000
const t = (ms: number) => START + ms

async function setup(options: { memory?: Map<string, string>; seedPrint?: boolean } = {}) {
  let counter = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * HOUR,
    newId: () => `l${Math.random().toString(16).slice(2, 10)}${++counter}`,
  })
  await ledger.ready
  const memory = options.memory ?? new Map<string, string>()
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, v: string) => void memory.set(key, v),
  }
  const fake = createFakeReplayPort()
  let ids = 0
  const wall = { now: 1_000_000 }
  const gateway = createGateway({
    ledger,
    storage,
    replay: fake.port,
    specFor: (ref) => SPECS[ref] ?? null,
    newId: () => `g${++ids}x${Math.random().toString(16).slice(2, 10)}`,
    clock: utcClock,
    wallNow: () => wall.now,
    riskPollMs: 0,
  })
  fake.start(1, START)
  const opened = gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP, initialCash: '10000' })
  if (!opened.ok) throw new Error(why(opened))
  const account = idOf(opened)
  // 记过资金的永续账户下单要按最新价算保证金（决策记录 0026）：先放一笔逐笔（回放时刻前进 1 毫秒，它自己不会被撮合），市价单才有价可算
  if (options.seedPrint !== false) fake.feed(PERP, [rawPrint(START + 1, 100, 1)])
  const setLimit = (
    kind: LimitKind,
    value: string,
    action: LimitAction = 'reduceOnly',
    lossThreshold: string | null = null,
  ) => {
    const limit: Limit = {
      kind,
      accountId: account,
      value,
      action,
      lossThreshold: kind === 'consecutiveLosses' ? (lossThreshold ?? '0') : null,
    }
    const result = gateway.risk.action({ type: 'limit.set', limit, confirmed: true })
    if (!result.ok) throw new Error(why(result))
    return result
  }
  return { ledger, gateway, fake, memory, storage, wall, account, setLimit }
}

const idOf = (result: unknown): string => (result as { id: string }).id
const orders = (ledger: Ledger) => ledger.query({ kind: 'orders' }) as Order[]
const trades = (ledger: Ledger) => ledger.query({ kind: 'trades' }) as Trade[]
const live = (ledger: Ledger) => orders(ledger).filter((o) => o.state === 'working' || o.state === 'partial')
const market = (account: string, side: 'buy' | 'sell', qty: string): OrderRequest => ({
  account,
  instrument: PERP,
  side,
  type: 'market',
  qty,
})
const limitOrder = (account: string, side: 'buy' | 'sell', qty: string, price: string): OrderRequest => ({
  account,
  instrument: PERP,
  side,
  type: 'limit',
  qty,
  price,
})

/** 买 10 张成交在 100，然后行情掉到 94：浮亏 (94 − 100) × 10 = 60。 */
async function loseSixty() {
  const env = await setup()
  env.setLimit('dailyLoss', '50')
  expect(env.gateway.place(market(env.account, 'buy', '10'), 'ui')).toMatchObject({ ok: true })
  env.fake.feed(PERP, [rawPrint(t(10), 100, 10)])
  env.fake.feed(PERP, [rawPrint(t(20), 94, 1)])
  return env
}

describe('日亏限额：越限后只许减仓', () => {
  it('浮亏 60 超过限额 50：开仓单被拒并写清原因，台账不多一条记录；减仓放行；反向超出仓位的整张拒', async () => {
    const { ledger, gateway, account } = await loseSixty()
    const before = orders(ledger).length
    const refused = gateway.place(market(account, 'buy', '1'), 'ui')
    expect(refused).toMatchObject({ ok: false, code: 'risk' })
    expect(why(refused as Parameters<typeof why>[0])).toContain('日亏限额 50 USDT')
    expect(why(refused as Parameters<typeof why>[0])).toContain('当前 60')
    expect(why(refused as Parameters<typeof why>[0])).toContain('只许减仓')
    expect(why(refused as Parameters<typeof why>[0])).toContain('2026-10-02 00:00 解除')
    expect(orders(ledger)).toHaveLength(before)

    // 持仓 10：卖 11 既减又反向，整张拒；卖 4 放行
    expect(gateway.place(market(account, 'sell', '11'), 'ui')).toMatchObject({ ok: false, code: 'risk' })
    expect(orders(ledger)).toHaveLength(before)
    expect(gateway.place(market(account, 'sell', '4'), 'ui')).toMatchObject({ ok: true })
    expect(gateway.risk.view(account)?.lock).toMatchObject({ mode: 'reduceOnly', kind: 'dailyLoss' })
  })

  it('已挂的减仓单算进可平的量：仓位 10 已挂卖 8，再卖 3 就超出了', async () => {
    const { gateway, account } = await loseSixty()
    expect(gateway.place(limitOrder(account, 'sell', '8', '120'), 'ui')).toMatchObject({ ok: true })
    expect(gateway.place(limitOrder(account, 'sell', '3', '121'), 'ui')).toMatchObject({ ok: false, code: 'risk' })
    expect(gateway.place(limitOrder(account, 'sell', '2', '121'), 'ui')).toMatchObject({ ok: true })
  })

  it('越限时撤掉会加仓的挂单，减仓的挂单留着', async () => {
    const env = await setup()
    env.setLimit('dailyLoss', '50')
    env.gateway.place(market(env.account, 'buy', '10'), 'ui')
    env.fake.feed(PERP, [rawPrint(t(10), 100, 10)])
    expect(env.gateway.place(limitOrder(env.account, 'buy', '2', '80'), 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.place(limitOrder(env.account, 'sell', '3', '130'), 'ui')).toMatchObject({ ok: true })
    env.fake.feed(PERP, [rawPrint(t(20), 94, 1)])
    env.gateway.risk.sync(env.account)
    expect(live(env.ledger).map((o) => `${o.side}${o.qty}`)).toEqual(['sell3'])
    expect(orders(env.ledger).find((o) => o.side === 'buy' && o.qty === '2')).toMatchObject({ state: 'canceled' })
  })

  it('不到限额不拦：浮亏 40 还差 10，使用度 80% 是「接近」', async () => {
    const env = await setup()
    env.setLimit('dailyLoss', '50')
    env.gateway.place(market(env.account, 'buy', '10'), 'ui')
    env.fake.feed(PERP, [rawPrint(t(10), 100, 10)])
    env.fake.feed(PERP, [rawPrint(t(20), 96, 1)])
    expect(env.gateway.place(market(env.account, 'buy', '1'), 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.risk.view(env.account)?.evaluation.statuses[0]).toMatchObject({ level: 'near', current: '40' })
  })

  it('过了日界线自动解除，旧仓位的浮亏不算进新的一天', async () => {
    const { gateway, fake, account, memory } = await loseSixty()
    expect(gateway.place(market(account, 'buy', '1'), 'ui')).toMatchObject({ ok: false, code: 'risk' })
    fake.setTime(START + 24 * HOUR)
    expect(gateway.place(market(account, 'buy', '1'), 'ui')).toMatchObject({ ok: true })
    expect(gateway.risk.view(account)?.lock).toBeNull()
    const history = gateway.risk.data().history
    expect(history).toMatchObject([{ kind: 'dailyLoss', current: '60', limit: '50', action: 'reduceOnly' }])
    expect(history[0].releasedAt).not.toBeNull()
    expect(memory.get(RISK_KEY)).toContain('"locks":{}')
  })

  it('平仓后已实现的亏损也算：浮亏 60 平掉，今日已平净盈亏 −60，开仓仍被拦', async () => {
    const { gateway, fake, account } = await loseSixty()
    expect(gateway.close(account, PERP, 'ui')).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(t(30), 94, 10)])
    expect(gateway.place(market(account, 'buy', '1'), 'ui')).toMatchObject({ ok: false, code: 'risk' })
    expect(gateway.risk.view(account)?.evaluation.pnl.realized.toFixed()).toBe('-60')
  })
})

describe('动作：锁定', () => {
  it('锁定拒下单与改单，平仓与撤单放行（这与全局交易锁不同）', async () => {
    const env = await setup()
    env.setLimit('dailyLoss', '50', 'lock')
    env.gateway.place(market(env.account, 'buy', '10'), 'ui')
    env.fake.feed(PERP, [rawPrint(t(10), 100, 10)])
    // 挂一张减仓单，越限前
    const resting = env.gateway.place(limitOrder(env.account, 'sell', '3', '130'), 'ui')
    env.fake.feed(PERP, [rawPrint(t(20), 94, 1)])
    // 连减仓的新单也拒
    expect(env.gateway.place(limitOrder(env.account, 'sell', '1', '131'), 'ui')).toMatchObject({
      ok: false,
      code: 'risk',
    })
    expect(why(env.gateway.place(market(env.account, 'sell', '1'), 'ui') as Parameters<typeof why>[0])).toContain(
      '风控锁定',
    )
    // 改单拒
    expect(env.gateway.amend(idOf(resting), { price: '125' }, 'ui')).toMatchObject({ ok: false, code: 'risk' })
    // 撤单放行
    expect(env.gateway.cancel(idOf(resting), 'ui')).toMatchObject({ ok: true })
    // 平仓放行
    expect(env.gateway.close(env.account, PERP, 'ui')).toMatchObject({ ok: true })
    // 反手是平掉再反向开，开的那一半要拦
    expect(env.gateway.reverse(env.account, PERP, 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })

  it.each(['lock', 'reduceOnly'] as const)(
    '全平（flatten）也是减仓：越限（%s）后照样平掉，挂单一并撤掉；反手那一半仍被拦',
    async (action) => {
      const env = await setup()
      env.setLimit('dailyLoss', '50', action)
      env.gateway.place(market(env.account, 'buy', '10'), 'ui')
      env.fake.feed(PERP, [rawPrint(t(10), 100, 10)])
      const resting = env.gateway.place(limitOrder(env.account, 'sell', '3', '130'), 'ui')
      env.fake.feed(PERP, [rawPrint(t(20), 94, 1)])
      // 越限了：新开仓被拦
      expect(env.gateway.place(market(env.account, 'buy', '1'), 'ui')).toMatchObject({ ok: false, code: 'risk' })
      // 全平放行：每条各自平，结果逐条返回
      const result = env.gateway.flatten([{ accountId: env.account, instrument: PERP }], 'ui')
      expect(result).toMatchObject({ ok: true, legs: [{ accountId: env.account, instrument: PERP, ok: true }] })
      env.fake.feed(PERP, [rawPrint(t(30), 94, 10)])
      expect(env.gateway.positions(env.account).map((row) => row.qty)).toEqual(['0'])
      expect(orders(env.ledger).find((o) => o.id === idOf(resting))?.state).toBe('canceled')
      expect(live(env.ledger)).toEqual([])
    },
  )

  it('Agent 提交的待确认订单：锁着时提交就被拒；提交后才越限，接受时被拒并记下原因', async () => {
    const env = await setup()
    env.setLimit('dailyLoss', '50')
    env.gateway.place(market(env.account, 'buy', '10'), 'ui')
    env.fake.feed(PERP, [rawPrint(t(10), 100, 10)])
    const queued = env.gateway.submitPending(market(env.account, 'buy', '1'), '加仓', 'agent:x')
    expect(queued).toMatchObject({ ok: true })
    env.fake.feed(PERP, [rawPrint(t(20), 94, 1)])
    const accepted = env.gateway.acceptPending(idOf(queued))
    expect(accepted).toMatchObject({ ok: false, code: 'risk' })
    expect(env.gateway.store.state.pending[0]).toMatchObject({ state: 'rejected' })
    expect(env.gateway.submitPending(market(env.account, 'buy', '1'), '再试', 'agent:x')).toMatchObject({
      ok: false,
      code: 'risk',
    })
  })

  it('全局交易锁照旧：解开越限也不会把它带开', async () => {
    const env = await setup()
    env.gateway.setLocked(true)
    expect(env.gateway.place(market(env.account, 'buy', '1'), 'ui')).toMatchObject({ ok: false, code: 'locked' })
  })
})

describe('事前型限额：不下锁，按成交后的值判', () => {
  it('最大笔数：挂着的开仓单也算，第三张被拒，撤掉一张又能下', async () => {
    const env = await setup()
    env.setLimit('maxTrades', '2')
    const a = env.gateway.place(limitOrder(env.account, 'buy', '1', '50'), 'ui')
    expect(env.gateway.place(limitOrder(env.account, 'buy', '1', '51'), 'ui')).toMatchObject({ ok: true })
    const refused = env.gateway.place(limitOrder(env.account, 'buy', '1', '52'), 'ui')
    expect(refused).toMatchObject({ ok: false, code: 'risk' })
    expect(why(refused as Parameters<typeof why>[0])).toContain('这张单会是第 3 笔')
    env.gateway.cancel(idOf(a), 'ui')
    expect(env.gateway.place(limitOrder(env.account, 'buy', '1', '52'), 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.risk.view(env.account)?.lock).toBeNull()
  })

  it('总名义敞口 1000：在途开仓单按最坏情况计入；减仓的单不受限', async () => {
    const env = await setup()
    env.setLimit('grossExposure', '1000')
    expect(env.gateway.place(limitOrder(env.account, 'buy', '5', '100'), 'ui')).toMatchObject({ ok: true })
    // 在途 5 + 这张 6 = 11 × 100 = 1100 > 1000
    const refused = env.gateway.place(limitOrder(env.account, 'buy', '6', '100'), 'ui')
    expect(refused).toMatchObject({ ok: false, code: 'risk' })
    expect(why(refused as Parameters<typeof why>[0])).toContain('1100 USDT（估算）')
    expect(env.gateway.place(limitOrder(env.account, 'buy', '5', '100'), 'ui')).toMatchObject({ ok: true })
    // 成交 10 张后已满：卖出（减仓）放行
    env.fake.feed(PERP, [rawPrint(t(10), 99, 10)])
    expect(trades(env.ledger).reduce((sum, x) => sum + Number(x.qty), 0)).toBe(10)
    expect(env.gateway.place(market(env.account, 'sell', '3'), 'ui')).toMatchObject({ ok: true })
  })

  it('市价单没有最新价就算不出敞口：拒并说明', async () => {
    const env = await setup({ seedPrint: false })
    env.setLimit('grossExposure', '1000')
    const refused = env.gateway.place(market(env.account, 'buy', '1'), 'ui')
    expect(refused).toMatchObject({ ok: false, code: 'risk' })
    expect(why(refused as Parameters<typeof why>[0])).toContain('没有最新价')
  })

  it('「仅通知」的限额不拦单，也不下锁', async () => {
    const env = await setup()
    env.setLimit('maxTrades', '1', 'notify')
    env.gateway.place(limitOrder(env.account, 'buy', '1', '50'), 'ui')
    expect(env.gateway.place(limitOrder(env.account, 'buy', '1', '51'), 'ui')).toMatchObject({ ok: true })
  })
})

describe('放宽的冷却（经 Gateway 改限额）', () => {
  it('放宽进待生效，旧限额继续管用；24 小时后确认才生效；收紧立即生效', async () => {
    const env = await setup()
    env.setLimit('maxTrades', '1')
    env.gateway.place(limitOrder(env.account, 'buy', '1', '50'), 'ui')
    const loosen = env.setLimit('maxTrades', '5')
    expect(loosen).toMatchObject({ effect: 'pending' })
    // 冷却期内旧限额照旧
    expect(env.gateway.place(limitOrder(env.account, 'buy', '1', '51'), 'ui')).toMatchObject({
      ok: false,
      code: 'risk',
    })
    const id = env.gateway.risk.data().pending[0].id
    env.wall.now += 24 * HOUR - 1
    expect(env.gateway.risk.action({ type: 'pending.confirm', id })).toMatchObject({ ok: false, code: 'cooldown' })
    env.wall.now += 1
    expect(env.gateway.risk.action({ type: 'pending.confirm', id })).toMatchObject({ ok: true, effect: 'applied' })
    expect(env.gateway.place(limitOrder(env.account, 'buy', '1', '51'), 'ui')).toMatchObject({ ok: true })
    // 收紧立即生效
    expect(env.setLimit('maxTrades', '2')).toMatchObject({ effect: 'applied' })
    expect(env.gateway.place(limitOrder(env.account, 'buy', '1', '52'), 'ui')).toMatchObject({
      ok: false,
      code: 'risk',
    })
  })

  it('设限额不带确认就拒；不认得的账户拒', async () => {
    const env = await setup()
    const limit: Limit = { kind: 'dailyLoss', accountId: env.account, value: '50', action: 'lock', lossThreshold: null }
    expect(env.gateway.risk.action({ type: 'limit.set', limit, confirmed: false })).toMatchObject({
      ok: false,
      code: 'confirm',
    })
    expect(
      env.gateway.risk.action({ type: 'limit.set', limit: { ...limit, accountId: 'nope' }, confirmed: true }),
    ).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('存储', () => {
  it('每次检查现读：另一个标签页写进存储的限额马上管用', async () => {
    const env = await setup()
    createRiskStore(env.storage).update((data) => ({
      data: {
        ...data,
        limits: [{ kind: 'maxTrades', accountId: env.account, value: '1', action: 'reduceOnly', lossThreshold: null }],
      },
      result: null,
    }))
    env.gateway.place(limitOrder(env.account, 'buy', '1', '50'), 'ui')
    expect(env.gateway.place(limitOrder(env.account, 'buy', '1', '51'), 'ui')).toMatchObject({
      ok: false,
      code: 'risk',
    })
  })

  it('存储坏了不悄悄当作没有限额：状态写 unreadable，改限额被拒，重置之后才恢复', async () => {
    const env = await setup()
    env.memory.set(RISK_KEY, '{坏了')
    expect(env.gateway.risk.status()).toBe('unreadable')
    expect(env.gateway.risk.view(env.account)?.status).toBe('unreadable')
    const limit: Limit = { kind: 'dailyLoss', accountId: env.account, value: '50', action: 'lock', lossThreshold: null }
    expect(env.gateway.risk.action({ type: 'limit.set', limit, confirmed: true })).toMatchObject({ ok: false })
    env.gateway.risk.reset()
    expect(env.gateway.risk.status()).toBe('ok')
    expect(env.gateway.risk.action({ type: 'limit.set', limit, confirmed: true })).toMatchObject({ ok: true })
  })

  it('越限状态写进存储：刷新页面（重读存储）后还在', async () => {
    const env = await loseSixty()
    env.gateway.risk.sync(env.account)
    const reread = createRiskStore(env.storage).read().data
    expect(reread.locks[env.account]).toMatchObject({ mode: 'reduceOnly', kind: 'dailyLoss' })
  })
})

describe('手工账户', () => {
  it('不经 Gateway 的账户拦不住：只显示，enforced 是 false', async () => {
    const env = await setup()
    const created = env.ledger.action(
      { type: 'account.create', name: '手工', currency: 'USDT', source: 'manual', positionMode: 'netting' },
      'ui',
    )
    expect(created.ok).toBe(true)
    expect(env.gateway.risk.view((created as { id: string }).id)).toMatchObject({ enforced: false })
  })
})

describe('以账户权益为准的隔夜仓位、资金费与出入金（#3755、#3650）', () => {
  it('隔夜仓位次日继续亏 100：次日今日盈亏为 -100，日亏限额算 100 并越限', async () => {
    const { ledger, gateway, fake, account } = await loseSixty()
    // 第 1 天持仓 10 @100、现价 94（权益 9940）；跨到第 2 天，锁解除并记录第 2 天起点权益 9940
    fake.setTime(START + 24 * HOUR)
    expect(gateway.place(market(account, 'buy', '1'), 'ui')).toMatchObject({ ok: true })
    // 撤掉刚下的市价单前的成交不触发（没推逐笔前挂着，不干扰）→ 直接推第 2 天跌到 84 的逐笔前先把新单撤了，只留隔夜 10 张
    for (const order of live(ledger)) gateway.cancel(order.id, 'ui')
    fake.feed(PERP, [rawPrint(START + 24 * HOUR + 10_000, 84, 1)])
    const view = gateway.risk.view(account)
    expect(view?.evaluation.pnl.basis).toBe('equity')
    expect(view?.evaluation.pnl.total.toFixed()).toBe('-100')
    expect(view?.evaluation.pnl.dailyLoss.toFixed()).toBe('100')
    expect(gateway.place(market(account, 'buy', '1'), 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })

  it('资金费三例（#3650）：亏 60 收 40 算亏 60；亏 60 付 40 算亏 100；付 40 收 30 算亏 40', async () => {
    const runFunding = async (loss: boolean, flows: readonly string[], limit: string) => {
      const env = await setup()
      env.setLimit('dailyLoss', limit)
      if (loss) {
        expect(env.gateway.place(market(env.account, 'buy', '10'), 'ui')).toMatchObject({ ok: true })
        env.fake.feed(PERP, [rawPrint(t(10), 100, 10)])
        env.fake.feed(PERP, [rawPrint(t(20), 94, 1)])
      }
      const writer = env.ledger.claimAdapter('test-funding')
      const res = writer({
        type: 'cashflow.add',
        account: env.account,
        cashflows: flows.map((amount, i) => ({
          time: t(30 + i),
          kind: 'funding' as const,
          currency: 'USDT',
          amount,
          instrument: PERP,
          note: 'test funding',
        })),
      })
      expect(res.ok).toBe(true)
      return env.gateway.risk.view(env.account)!
    }

    const case1 = await runFunding(true, ['40'], '50')
    expect(case1.evaluation.pnl.total.toFixed()).toBe('-20')
    expect(case1.evaluation.pnl.dailyLoss.toFixed()).toBe('60')
    expect(case1.evaluation.statuses[0]).toMatchObject({ current: '60', level: 'breached' })

    const case2 = await runFunding(true, ['-40'], '50')
    expect(case2.evaluation.pnl.total.toFixed()).toBe('-100')
    expect(case2.evaluation.pnl.dailyLoss.toFixed()).toBe('100')
    expect(case2.evaluation.statuses[0]).toMatchObject({ current: '100', level: 'breached' })

    const case3 = await runFunding(false, ['-40', '30'], '50')
    expect(case3.evaluation.pnl.total.toFixed()).toBe('-10')
    expect(case3.evaluation.pnl.dailyLoss.toFixed()).toBe('40')
    expect(case3.evaluation.statuses[0]).toMatchObject({ current: '40', level: 'near' })
  })

  it('转入 1000 不算盈利（不触发日盈上限），转出 1000 不算亏损（不触发日亏限额）', async () => {
    const env = await setup()
    env.setLimit('dailyProfit', '500')
    env.setLimit('dailyLoss', '500')
    const writer = env.ledger.claimAdapter('test-transfer')
    expect(
      writer({
        type: 'cashflow.add',
        account: env.account,
        cashflows: [{ time: t(10), kind: 'deposit', currency: 'USDT', amount: '1000', note: '转入' }],
      }).ok,
    ).toBe(true)
    expect(env.gateway.risk.view(env.account)?.evaluation.pnl.total.toFixed()).toBe('0')
    expect(env.gateway.place(market(env.account, 'buy', '1'), 'ui')).toMatchObject({ ok: true })

    expect(
      writer({
        type: 'cashflow.add',
        account: env.account,
        cashflows: [{ time: t(20), kind: 'withdraw', currency: 'USDT', amount: '-1000', note: '转出' }],
      }).ok,
    ).toBe(true)
    expect(env.gateway.risk.view(env.account)?.evaluation.pnl.total.toFixed()).toBe('0')
    expect(env.gateway.risk.view(env.account)?.lock).toBeNull()
  })
})

describe('限额永远不能比分项算法松：五种缺数场景与过夜断线（#3755）', () => {
  const EXCHANGE_PERP = 'BTCUSDT-PERP.OKX'
  const EXCHANGE_USDC_PERP = 'BTCUSDC-PERP.OKX'
  const EXCHANGE_SPECS: Record<string, InstrumentInput> = {
    ...SPECS,
    [EXCHANGE_PERP]: {
      ref: EXCHANGE_PERP,
      kind: 'linear',
      base: 'BTC',
      quote: 'USDT',
      tickSize: '0.1',
      contractSize: '1',
      qtyStep: '0',
    },
    [EXCHANGE_USDC_PERP]: {
      ref: EXCHANGE_USDC_PERP,
      kind: 'linear',
      base: 'BTC',
      quote: 'USDC',
      tickSize: '0.1',
      contractSize: '1',
      qtyStep: '0',
    },
  }
  const OKX_LIVE: ExchangeIdentity = {
    provider: 'okx',
    ref: 'okx:risk-e2e:live',
    env: 'live',
    name: 'OKX Risk E2E',
    currency: 'USDT',
  }

  async function setupExchange(initialNow: number) {
    let counter = 0
    const wall = { now: initialNow }
    const prices = new Map<string, string>([[EXCHANGE_PERP, '100']])
    const ledger = createLedger({
      open: () => Promise.resolve(createMemoryPort()),
      now: () => wall.now + 24 * HOUR,
      newId: () => `e${++counter}`,
    })
    await ledger.ready
    const memory = new Map<string, string>()
    const spy = createVenueSpy()
    const liveVenue: VenueFactory = () => ({
      id: 'okx-live-test',
      source: 'live',
      check: () => ({ ok: true }),
      now: () => wall.now,
      configure: () => undefined,
      submit: () => ({ ok: true }),
      amend: () => ({ ok: true }),
      cancel: () => ({ ok: true }),
      knows: () => false,
      restore: () => ({ ok: true }),
      lastTime: () => wall.now,
      watch: () => undefined,
      lastPrice: (_account, ref) => prices.get(ref) ?? null,
      onUpdate: () => () => undefined,
      dispose: () => undefined,
    })
    let ids = 0
    const gateway = createGateway({
      ledger,
      storage: {
        getItem: (key) => memory.get(key) ?? null,
        setItem: (key, value) => void memory.set(key, value),
      },
      replay: createFakeReplayPort().port,
      venues: [(lookup) => spy.decorate(liveVenue(lookup))],
      specFor: (ref) => EXCHANGE_SPECS[ref] ?? null,
      newId: () => `eg${++ids}`,
      clock: utcClock,
      wallNow: () => wall.now,
      riskPollMs: 0,
    })
    const accountId = () => {
      const found = (ledger.queryAll({ kind: 'accounts' }) as Account[]).find(
        (item) => item.external?.ref === OKX_LIVE.ref,
      )
      if (!found) throw new Error('expected exchange account')
      return found.id
    }
    const setDailyLoss = (value: string) => {
      const res = gateway.risk.action({
        type: 'limit.set',
        limit: { kind: 'dailyLoss', accountId: accountId(), value, action: 'reduceOnly', lossThreshold: null },
        confirmed: true,
      })
      if (!res.ok) throw new Error(why(res))
    }
    const balances = (equityUsd: string) => ({
      equityUsd,
      items: [{ ccy: 'USDT', equity: equityUsd, cash: equityUsd, available: equityUsd, frozen: '0', equityUsd }],
    })
    const fill = (
      execId: string,
      side: 'buy' | 'sell',
      qty: string,
      price: string,
      time: number,
      instrument = EXCHANGE_PERP,
    ): ReportedFill => ({
      execId,
      exchangeOrderId: `ex-${execId}`,
      instrument,
      side,
      qty,
      price,
      time,
      fee: null,
      liquidity: 'taker',
    })
    const buyOne = (): OrderRequest => ({
      account: accountId(),
      instrument: EXCHANGE_PERP,
      side: 'buy',
      type: 'market',
      qty: '1',
    })
    return { ledger, gateway, wall, prices, accountId, setDailyLoss, balances, fill, buyOne, spy }
  }

  it('日亏只许减仓时，保留交易所持多 1 的外部卖出止损，即使没标只减仓', async () => {
    const env = await setupExchange(T0 + HOUR)
    const at = env.wall.now
    env.gateway.reports.snapshot(OKX_LIVE, {
      at,
      hedge: false,
      balances: env.balances('10000'),
      fills: [env.fill('long', 'buy', '1', '100', at)],
      positions: [{ instrument: EXCHANGE_PERP, qty: '1', avgPrice: '100' }],
      orders: [
        {
          exchangeOrderId: 'external-stop',
          clientId: null,
          external: true,
          instrument: EXCHANGE_PERP,
          side: 'sell',
          type: 'stop',
          reduceOnly: false,
          tif: 'GTC',
          state: 'working',
          qty: '1',
          price: null,
          filledQty: '0',
          avgPrice: null,
          createdAt: at,
          updatedAt: at,
        },
      ],
    })
    const account = env.accountId()
    expect(env.gateway.positions(account)).toMatchObject([{ qty: '1' }])
    expect(live(env.ledger)).toMatchObject([{ exchangeOrderId: 'external-stop', by: 'external', type: 'stop' }])
    env.setDailyLoss('5')
    env.prices.set(EXCHANGE_PERP, '94')
    env.gateway.risk.sync(account)
    expect(env.gateway.risk.view(account)?.lock).toMatchObject({ kind: 'dailyLoss', mode: 'reduceOnly' })
    expect(env.spy.calls.cancel).toEqual([])
  })

  it('情形 1（起点晚于 0 点）：今天先亏 500 才打开软件，日亏限额 300 必须越限并拦单', async () => {
    const env = await setupExchange(T0 + 9 * HOUR)
    env.gateway.reports.snapshot(OKX_LIVE, {
      orders: [],
      fills: [env.fill('f1', 'buy', '10', '100', T0 + 2 * HOUR), env.fill('f2', 'sell', '10', '50', T0 + 3 * HOUR)],
      positions: [],
      balances: env.balances('9500'),
      hedge: false,
      at: T0 + 9 * HOUR,
    })
    env.setDailyLoss('300')
    const view = env.gateway.risk.view(env.accountId())!
    expect(Number(view.evaluation.pnl.dailyLoss.toFixed())).toBeGreaterThanOrEqual(500)
    expect(view.evaluation.pnl.missing).toContain('lateBaseline')
    expect(view.evaluation.statuses[0]).toMatchObject({ level: 'breached' })
    expect(env.gateway.place(env.buyOne(), 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })

  it('情形 2（权益读数早于最新成交）：平仓亏 500 但交易所权益尚未推来，日亏限额 300 必须越限并拦单', async () => {
    const env = await setupExchange(T0 + 10_000)
    env.gateway.reports.snapshot(OKX_LIVE, {
      orders: [],
      fills: [],
      positions: [],
      balances: env.balances('10000'),
      hedge: false,
      at: T0 + 10_000,
    })
    env.setDailyLoss('300')
    env.wall.now = T0 + HOUR
    env.gateway.reports.update(OKX_LIVE, {
      orders: [],
      fills: [env.fill('f1', 'buy', '10', '100', T0 + 30 * 60_000), env.fill('f2', 'sell', '10', '50', T0 + HOUR)],
      positions: [],
      hedge: false,
    })
    const view = env.gateway.risk.view(env.accountId())!
    expect(Number(view.evaluation.pnl.dailyLoss.toFixed())).toBeGreaterThanOrEqual(500)
    expect(view.evaluation.pnl.missing).toContain('staleEquity')
    expect(view.evaluation.statuses[0]).toMatchObject({ level: 'breached' })
    expect(env.gateway.place(env.buyOne(), 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })

  it('情形 3（亏 500 又从资金账户转入 1000 且转账未入账）：日亏限额 300 必须越限并拦单', async () => {
    const env = await setupExchange(T0 + 10_000)
    env.gateway.reports.snapshot(OKX_LIVE, {
      orders: [],
      fills: [],
      positions: [],
      balances: env.balances('10000'),
      hedge: false,
      at: T0 + 10_000,
    })
    env.setDailyLoss('300')
    env.wall.now = T0 + HOUR
    env.gateway.reports.update(OKX_LIVE, {
      orders: [],
      fills: [env.fill('f1', 'buy', '10', '100', T0 + 30 * 60_000), env.fill('f2', 'sell', '10', '50', T0 + HOUR)],
      positions: [],
      balances: env.balances('10500'),
      hedge: false,
    })
    const view = env.gateway.risk.view(env.accountId())!
    expect(Number(view.evaluation.pnl.dailyLoss.toFixed())).toBeGreaterThanOrEqual(500)
    expect(view.evaluation.statuses[0]).toMatchObject({ level: 'breached' })
    expect(env.gateway.place(env.buyOne(), 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })

  it('情形 4（亏 60、收资金费 40 且资金费流水未入账）：日亏不能被收到资金费抵成 20，必须至少按 60 算', async () => {
    const env = await setupExchange(T0 + 10_000)
    env.gateway.reports.snapshot(OKX_LIVE, {
      orders: [],
      fills: [],
      positions: [],
      balances: env.balances('10000'),
      hedge: false,
      at: T0 + 10_000,
    })
    env.setDailyLoss('300')
    env.wall.now = T0 + HOUR
    env.gateway.reports.update(OKX_LIVE, {
      orders: [],
      fills: [env.fill('f1', 'buy', '10', '100', T0 + 30 * 60_000), env.fill('f2', 'sell', '10', '94', T0 + HOUR)],
      positions: [],
      balances: env.balances('9980'),
      hedge: false,
    })
    const view = env.gateway.risk.view(env.accountId())!
    expect(Number(view.evaluation.pnl.dailyLoss.toFixed())).toBeGreaterThanOrEqual(60)
    expect(view.evaluation.pnl.missing).toContain('fundingUnsynced')
  })

  it('情形 5（没亏、转出 1000 且转账未同步）：限额按分项算为 0 不误锁，标 transfersUnsynced', async () => {
    const env = await setupExchange(T0 + 10_000)
    env.gateway.reports.snapshot(OKX_LIVE, {
      orders: [],
      fills: [],
      positions: [],
      balances: env.balances('10000'),
      hedge: false,
      at: T0 + 10_000,
    })
    env.setDailyLoss('300')
    env.wall.now = T0 + HOUR
    env.gateway.reports.update(OKX_LIVE, {
      orders: [],
      fills: [],
      positions: [],
      balances: env.balances('9000'),
      hedge: false,
    })
    const view = env.gateway.risk.view(env.accountId())!
    expect(view.evaluation.pnl.dailyLoss.toFixed()).toBe('0')
    expect(view.evaluation.pnl.total.toFixed()).toBe('-1000')
    expect(view.evaluation.pnl.missing).toContain('transfersUnsynced')
    expect(view.evaluation.statuses[0]).toMatchObject({ current: '0', level: 'ok' })
    expect(env.gateway.place(env.buyOne(), 'ui')).toMatchObject({ ok: true })
  })

  it('断线过夜：昨天权益不能存成今日 0 点起点；次日重连后 10800 亏到 10000 按 800 越限', async () => {
    const YESTERDAY = T0 - 24 * HOUR
    const env = await setupExchange(YESTERDAY + 12 * HOUR)
    env.gateway.reports.snapshot(OKX_LIVE, {
      orders: [],
      fills: [],
      positions: [],
      balances: env.balances('10000'),
      hedge: false,
      at: YESTERDAY + 12 * HOUR,
    })
    env.setDailyLoss('300')
    env.wall.now = YESTERDAY + 23 * HOUR
    env.gateway.reports.link(OKX_LIVE, 'disconnected', false)
    // 次日 00:00:30 仍断着线：不能拿昨天 12:00 的 10000 当今天 0 点起点
    env.wall.now = T0 + 30_000
    env.gateway.risk.sync(env.accountId())
    const todaySnapsBeforeReconnect = (
      env.ledger.queryAll({ kind: 'accountSnapshots', account: env.accountId() }) as AccountSnapshot[]
    ).filter((snap) => snap.time >= T0 && snap.time < T0 + 24 * HOUR)
    expect(todaySnapsBeforeReconnect).toEqual([])

    // 09:00 重连拿到今日真实读数 10800，记录起点 10800（时刻 09:00，非 0 点）
    env.wall.now = T0 + 9 * HOUR
    env.gateway.reports.snapshot(OKX_LIVE, {
      orders: [],
      fills: [],
      positions: [],
      balances: env.balances('10800'),
      hedge: false,
      at: T0 + 9 * HOUR,
    })
    const todaySnaps = (
      env.ledger.queryAll({ kind: 'accountSnapshots', account: env.accountId() }) as AccountSnapshot[]
    ).filter((snap) => snap.time >= T0 && snap.time < T0 + 24 * HOUR)
    expect(todaySnaps).toHaveLength(1)
    expect(todaySnaps[0]).toMatchObject({ time: T0 + 9 * HOUR, equity: '10800' })

    // 随后平仓亏 800、权益从 10800 跌到 10000：按今日起点 10800 算亏 800，必须越限并拦单
    env.wall.now = T0 + 10 * HOUR
    env.gateway.reports.update(OKX_LIVE, {
      orders: [],
      fills: [
        env.fill('r1', 'buy', '10', '100', T0 + 9 * HOUR + 10 * 60_000),
        env.fill('r2', 'sell', '10', '20', T0 + 10 * HOUR),
      ],
      positions: [],
      balances: env.balances('10000'),
      hedge: false,
    })
    const view = env.gateway.risk.view(env.accountId())!
    expect(view.evaluation.pnl.total.toFixed()).toBe('-800')
    expect(Number(view.evaluation.pnl.dailyLoss.toFixed())).toBeGreaterThanOrEqual(800)
    expect(view.evaluation.statuses[0]).toMatchObject({ level: 'breached' })
    expect(env.gateway.place(env.buyOne(), 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })

  it('交易所余额推送静默时，新开仓位浮动盈亏须跟随实时价触发日亏限额', async () => {
    const env = await setupExchange(T0 + 10_000)
    env.gateway.reports.snapshot(OKX_LIVE, {
      orders: [],
      fills: [],
      positions: [],
      balances: env.balances('10000'),
      hedge: false,
      at: T0 + 10_000,
    })
    env.setDailyLoss('300')
    env.wall.now = T0 + HOUR
    env.gateway.reports.update(OKX_LIVE, {
      orders: [],
      fills: [env.fill('open1', 'buy', '10', '100', T0 + HOUR)],
      positions: [{ instrument: EXCHANGE_PERP, qty: '10', avgPrice: '100' }],
      balances: env.balances('10000'),
      hedge: false,
    })
    // 20 秒后价格跌到 50（浮亏 500），交易所未推新余额
    env.wall.now = T0 + HOUR + 20_000
    env.prices.set(EXCHANGE_PERP, '50')
    const view = env.gateway.risk.view(env.accountId())!
    expect(Number(view.evaluation.pnl.dailyLoss.toFixed())).toBeGreaterThanOrEqual(500)
    expect(view.evaluation.statuses[0]).toMatchObject({ level: 'breached' })
    expect(env.gateway.place(env.buyOne(), 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })

  it('接入转账流水后：同步完成且出金入账不误锁，隔夜亏 500 照常越限，transferUnread 置位立即回退分项', async () => {
    const env = await setupExchange(T0 + 10_000)
    env.gateway.reports.snapshot(OKX_LIVE, {
      orders: [],
      fills: [],
      positions: [],
      balances: env.balances('10000'),
      hedge: false,
      at: T0 + 10_000,
    })
    env.setDailyLoss('300')

    // 首次资金费与转账同步完成（水位落在 linkAt - 60_000 容差内）
    env.wall.now = T0 + 20_000
    env.gateway.reports.update(OKX_LIVE, {
      orders: [],
      fills: [],
      funding: { checkedTo: T0 + 20_000 - 60_000, cursor: null },
      transfer: { checkedTo: T0 + 20_000 - 60_000, cursor: null, unread: false },
      hedge: false,
    })

    // 2 小时后持续在线转出 1000 且转账流水已入账：净权益 -1000 扣净转入 -1000 得今日盈亏 0，不误锁
    env.wall.now = T0 + 2 * HOUR
    env.gateway.reports.update(OKX_LIVE, {
      orders: [],
      fills: [],
      cashflows: [
        {
          dedupeKey: 'okx:bill:wd-1',
          time: T0 + 2 * HOUR - 5_000,
          kind: 'withdraw',
          currency: 'USDT',
          amount: '-1000',
          instrument: null,
        },
      ],
      transfer: { checkedTo: T0 + 2 * HOUR - 30_000, cursor: null, unread: false },
      balances: env.balances('9000'),
      hedge: false,
    })
    const afterWithdraw = env.gateway.risk.view(env.accountId())!
    expect(afterWithdraw.evaluation.pnl.basis).toBe('equity')
    expect(afterWithdraw.evaluation.pnl.missing).toEqual([])
    expect(afterWithdraw.evaluation.pnl.netTransfer.toFixed()).toBe('-1000')
    expect(afterWithdraw.evaluation.pnl.dailyLoss.toFixed()).toBe('0')
    expect(env.gateway.place(env.buyOne(), 'ui')).toMatchObject({ ok: true })

    // 4 小时后持续在线且钱包接口无权限（transferUnread: true）期间再转出 800：按分项兜底不误锁
    env.wall.now = T0 + 4 * HOUR
    env.gateway.reports.update(OKX_LIVE, {
      orders: [],
      fills: [],
      transfer: { unread: true },
      balances: env.balances('8200'),
      hedge: false,
    })
    const whileUnread = env.gateway.risk.view(env.accountId())!
    expect(whileUnread.evaluation.pnl.basis).toBe('fallback')
    expect(whileUnread.evaluation.pnl.missing).toContain('transfersUnsynced')
    expect(whileUnread.evaluation.pnl.dailyLoss.toFixed()).toBe('0')
    expect(env.gateway.place(env.buyOne(), 'ui')).toMatchObject({ ok: true })

    // 权限恢复、补齐转出 800 并清除 transferUnread 后，随后隔夜仓亏 500（权益跌至 7700）：按权益越限并拦单
    env.wall.now = T0 + 5 * HOUR
    env.gateway.reports.update(OKX_LIVE, {
      orders: [],
      fills: [],
      cashflows: [
        {
          dedupeKey: 'okx:bill:wd-2',
          time: T0 + 4 * HOUR - 1_000,
          kind: 'withdraw',
          currency: 'USDT',
          amount: '-800',
          instrument: null,
        },
      ],
      transfer: { checkedTo: T0 + 5 * HOUR - 30_000, cursor: null, unread: false },
      balances: env.balances('7700'),
      hedge: false,
    })
    const afterLoss = env.gateway.risk.view(env.accountId())!
    expect(afterLoss.evaluation.pnl.basis).toBe('equity')
    expect(afterLoss.evaluation.pnl.missing).toEqual([])
    expect(afterLoss.evaluation.pnl.netTransfer.toFixed()).toBe('-1800')
    expect(afterLoss.evaluation.pnl.dailyLoss.toFixed()).toBe('500')
    expect(afterLoss.evaluation.statuses[0]).toMatchObject({ level: 'breached' })
    expect(env.gateway.place(env.buyOne(), 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })

  it('多币种日亏（代定）：USDT 亏 180、USDC 赚 70 时展示 -110，日亏限额 150 必须越限并拦单', async () => {
    const env = await setupExchange(T0 + 10_000)
    env.gateway.reports.snapshot(OKX_LIVE, {
      orders: [],
      fills: [],
      positions: [],
      balances: env.balances('10000'),
      hedge: false,
      at: T0 + 10_000,
    })
    env.setDailyLoss('150')

    env.wall.now = T0 + HOUR
    env.gateway.reports.update(OKX_LIVE, {
      orders: [],
      fills: [
        env.fill('u-open', 'buy', '10', '100', T0 + 20 * 60_000, EXCHANGE_PERP),
        env.fill('u-close', 'sell', '10', '82', T0 + 30 * 60_000, EXCHANGE_PERP),
        env.fill('c-open', 'buy', '10', '100', T0 + 40 * 60_000, EXCHANGE_USDC_PERP),
        env.fill('c-close', 'sell', '10', '107', T0 + 50 * 60_000, EXCHANGE_USDC_PERP),
      ],
      positions: [],
      funding: { checkedTo: T0 + HOUR - 30_000, cursor: null },
      transfer: { checkedTo: T0 + HOUR - 30_000, cursor: null, unread: false },
      balances: {
        equityUsd: '9890',
        items: [
          { ccy: 'USDT', equity: '9820', cash: '9820', available: '9820', frozen: '0', equityUsd: '9820' },
          { ccy: 'USDC', equity: '70', cash: '70', available: '70', frozen: '0', equityUsd: '70' },
        ],
      },
      hedge: false,
    })
    const view = env.gateway.risk.view(env.accountId())!
    expect(view.evaluation.pnl.basis).toBe('equity')
    expect(view.evaluation.pnl.total.toFixed()).toBe('-110')
    expect(view.evaluation.pnl.dailyLoss.toFixed()).toBe('180')
    expect(view.evaluation.statuses[0]).toMatchObject({ level: 'breached' })
    expect(env.gateway.place(env.buyOne(), 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })
})
