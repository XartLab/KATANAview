// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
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
import { createFakeReplayPort, rawPrint } from './test-port.ts'
import type { OrderRequest } from './types.ts'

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
