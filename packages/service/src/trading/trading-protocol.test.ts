// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { LIMIT_KINDS } from '@katanaview/execution'
import { LIMIT_ACTION_NAMES, LIMIT_KIND_NAMES, TRADING_OPS } from '@katanaview/market/wire/trading'
import { cleanup, cid, snapshot, spy, start, T0, SIM1, total, trader } from './test-support.ts'

afterEach(cleanup)

// 交易模块的协议测试（决策记录 0029 第 9 节 PR2 的验收）：真 WebSocket，经测试车道；每条车道一个内存库的交易模块，用例之间互不影响。
// 要真进程的（崩溃恢复、第二个进程）在 trading-process.test.ts，库坏了的在 trading-storage.test.ts。

it('分档保护不混传整仓价，替换时必须附仓位和原单版本快照', () => {
  const schema = TRADING_OPS['protection.set'].params
  const scope = { cid: 'exit-test', account: 'paper', instrument: SIM1 }
  const levels = [{ qty: '0.01', takeProfit: '101', stopLoss: '99' }]
  const plan = { ...scope, levels, positionQty: '0.02', expectedExits: [{ id: 'one', rev: 2 }] }
  expect(schema.parse(plan)).toEqual(plan)
  expect(schema.safeParse({ ...scope, levels }).success).toBe(false)
  expect(schema.safeParse({ ...plan, levels: [] }).success).toBe(false)
  expect(schema.safeParse({ ...plan, levels: Array.from({ length: 5 }, () => levels[0]) }).success).toBe(false)
  expect(schema.safeParse({ ...plan, stopLoss: '96' }).success).toBe(false)
  expect(schema.safeParse({ ...scope, takeProfit: '120' }).success).toBe(true)
})

const LOCKED = { ok: false, code: 'locked' }

describe('锁上以后直接往服务发命令也被拒（0029 验收 1）', () => {
  it('lock.set 之后 order.place 开仓回 locked；台账行数不变，场所收到 0 次 submit', async () => {
    const { port } = await start()
    const t = await trader(port)
    expect(await t.lock(true)).toEqual({ ok: true })
    const before = total({ ...(await snapshot(t.ui)), intents: [], batches: [] })
    const submits = spy.calls.submit.length
    expect(await t.place(t.order('buy', '1'))).toMatchObject(LOCKED)
    expect(await t.place(t.order('buy', '1', { type: 'limit', price: t.limitBelow() }))).toMatchObject(LOCKED)
    // 台账里没有多出委托与成交；被拦的两张各记了一条被拒的意图（#1992，订单追踪要看到为什么没下）
    const after = await snapshot(t.ui)
    expect(total({ ...after, intents: [], batches: [] })).toBe(before)
    expect(after.intents.map((intent) => intent.rulesHit)).toEqual([['locked'], ['locked']])
    expect(spy.calls.submit.length).toBe(submits)
    // 解锁以后同样的单就进去了：证明上面拒的是锁，不是别的
    expect(await t.lock(false)).toEqual({ ok: true })
    expect(await t.place(t.order('buy', '1', { type: 'limit', price: t.limitBelow() }))).toMatchObject({ ok: true })
    expect(spy.calls.submit.length).toBe(submits + 1)
  })
})

describe('锁上时叫外部引擎停（#1479，0042 第 4 条）', () => {
  it('从没锁到锁上叫一次引擎（tradeLocked）；已经锁着再锁、解锁都不叫；再锁上又叫一次', async () => {
    let calls = 0
    const engine = {
      watch: () => () => {},
      stop: async () => ({ ok: true as const }),
      instance: async () => ({ ok: true as const }),
      claim: async () => ({ ok: true as const }),
      setParams: async () => ({ ok: true as const }),
      setBudget: async () => ({ ok: true as const, effect: 'applied' as const }),
      setLimits: async () => ({ ok: true as const }),
      confirmLimits: async () => ({ ok: true as const }),
      cancelLimits: async () => ({ ok: true as const }),
      confirmBudget: async () => ({ ok: true as const, effect: 'applied' as const }),
      catalog: async () => ({ ok: false as const, message: 'no catalog' }),
      create: async () => ({ ok: false as const, message: 'no create' }),
      tradeLocked: async () => void (calls += 1),
    }
    const { port } = await start({ engine })
    const t = await trader(port)
    await t.lock(true)
    expect(calls).toBe(1)
    await t.lock(true)
    expect(calls).toBe(1)
    await t.lock(false)
    expect(calls).toBe(1)
    await t.lock(true)
    expect(calls).toBe(2)
  })
})

describe('急停（#1991 M1）', () => {
  it('锁上交易、撤掉能撤的挂单、保护性止损留着，清单写明撤了什么、留着什么、剩下什么仓位', async () => {
    const { port } = await start()
    const t = await trader(port)
    await t.fill('buy', '1')
    const stop = Math.round(t.last() * 0.9)
    const profit = Math.round(t.last() * 1.1)
    expect(
      await t.cmd('protection.set', {
        account: t.account,
        instrument: SIM1,
        takeProfit: String(profit),
        stopLoss: String(stop),
      }),
    ).toMatchObject({ ok: true })
    const resting = await t.place(t.order('buy', '1', { type: 'limit', price: t.limitBelow() }))
    expect(resting).toMatchObject({ ok: true })
    expect(await t.working()).toHaveLength(3)

    const result = (await t.cmd('risk.estop')) as {
      ok: true
      alreadyLocked: boolean
      engineRequested: boolean
      canceled: { type: string }[]
      kept: { type: string }[]
      positions: { qty: string; account: string }[]
    }
    expect(result).toMatchObject({ ok: true, alreadyLocked: false, engineRequested: false })
    expect(result.canceled.map((order) => order.type).sort()).toEqual(['limit', 'limit'])
    expect(result.kept.map((order) => order.type)).toEqual(['stop'])
    expect(result.positions).toMatchObject([{ account: t.account, qty: '1' }])
    // 台账里真的只剩止损；锁真的锁上了：开仓被拒，仓位还在
    expect((await t.working()).map((row) => row.type)).toEqual(['stop'])
    expect(await t.place(t.order('buy', '1'))).toMatchObject(LOCKED)
    expect(await t.net()).toBeCloseTo(1)
  })

  it('已经锁着再急停：照样撤单，标明之前就锁着', async () => {
    const { port } = await start()
    const t = await trader(port)
    await t.lock(true)
    expect(await t.cmd('risk.estop')).toMatchObject({
      ok: true,
      alreadyLocked: true,
      canceled: [],
      kept: [],
      positions: [],
    })
  })

  it('agent 角色急停被拒（只有人能停）', async () => {
    const { port } = await start()
    const t = await trader(port)
    await expect(t.agent.request('risk.estop', { cid: cid() })).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('锁着时只许减仓：第 4 节的表，每行一条断言', () => {
  it('开仓、加仓、反手被拒；减仓、平仓放行', async () => {
    const { port } = await start()
    const t = await trader(port)
    await t.fill('buy', '1')
    expect(await t.net()).toBeCloseTo(1)
    await t.lock(true)
    expect(await t.place(t.order('buy', '1'))).toMatchObject(LOCKED) // 加仓
    expect(await t.place(t.order('sell', '2'))).toMatchObject(LOCKED) // 一张单反手
    expect(await t.cmd('position.reverse', { account: t.account, instrument: SIM1 })).toMatchObject(LOCKED)
    expect(await t.place(t.order('sell', '0.4'))).toMatchObject({ ok: true }) // 减仓
    await t.advance()
    expect(await t.net()).toBeCloseTo(0.6)
    expect(await t.cmd('position.close', { account: t.account, instrument: SIM1 })).toMatchObject({ ok: true }) // 平仓
    await t.advance()
    expect(await t.net()).toBeCloseTo(0)
    expect(await t.place(t.order('buy', '1'))).toMatchObject(LOCKED) // 从空仓开仓
  })

  it('撤止损、把止损挪远被拒；撤止盈、把止损挪近放行；保护单的新设与收紧放行，移除与放松被拒', async () => {
    const { port } = await start()
    const t = await trader(port)
    await t.fill('buy', '1')
    const stop = Math.round(t.last() * 0.9)
    const profit = Math.round(t.last() * 1.1)
    expect(
      await t.cmd('protection.set', {
        account: t.account,
        instrument: SIM1,
        takeProfit: String(profit),
        stopLoss: String(stop),
      }),
    ).toMatchObject({ ok: true })
    const legs = await t.working()
    const stopOrder = legs.find((row) => row.type === 'stop')!
    const profitOrder = legs.find((row) => row.type === 'limit')!
    expect(stopOrder && profitOrder).toBeTruthy()
    await t.lock(true)
    expect(await t.cmd('order.cancel', { order: stopOrder.id })).toMatchObject(LOCKED)
    expect(await t.cmd('order.amend', { order: stopOrder.id, patch: { stopPrice: String(stop - 100) } })).toMatchObject(
      LOCKED,
    ) // 挪远
    expect(await t.cmd('protection.set', { account: t.account, instrument: SIM1, stopLoss: null })).toMatchObject(
      LOCKED,
    ) // 移除
    expect(
      await t.cmd('protection.set', { account: t.account, instrument: SIM1, stopLoss: String(stop - 100) }),
    ).toMatchObject(LOCKED) // 放松
    expect(
      await t.cmd('protection.set', { account: t.account, instrument: SIM1, stopLoss: String(stop + 100) }),
    ).toMatchObject({ ok: true }) // 收紧
    expect(await t.cmd('order.amend', { order: stopOrder.id, patch: { stopPrice: String(stop + 200) } })).toMatchObject(
      {
        ok: true,
      },
    ) // 挪近
    expect(await t.cmd('order.cancel', { order: profitOrder.id })).toMatchObject({ ok: true }) // 撤止盈
  })

  it('改杠杆：提高、改保证金模式被拒，降低放行', async () => {
    const { port } = await start()
    const t = await trader(port)
    const change = (extra: Record<string, unknown>) => ({ account: t.account, instrument: SIM1, ...extra })
    expect(await t.cmd('margin.set', { change: change({ kind: 'leverage', leverage: 10 }) })).toMatchObject({
      ok: true,
    })
    await t.lock(true)
    expect(await t.cmd('margin.set', { change: change({ kind: 'leverage', leverage: 15 }) })).toMatchObject(LOCKED)
    expect(await t.cmd('margin.set', { change: change({ kind: 'mode', mode: 'isolated' }) })).toMatchObject(LOCKED)
    expect(await t.cmd('margin.set', { change: change({ kind: 'leverage', leverage: 5 }) })).toMatchObject({ ok: true })
  })

  it('order.check 预检也按锁判：开仓回 locked，减仓通过', async () => {
    const { port } = await start()
    const t = await trader(port)
    await t.fill('buy', '1')
    await t.lock(true)
    expect(await t.ui.request('order.check', { request: t.order('buy', '1') })).toMatchObject(LOCKED)
    expect(await t.ui.request('order.check', { request: t.order('sell', '0.5') })).toMatchObject({ ok: true })
  })
})

describe('agent 角色', () => {
  const uiOnly = Object.entries(TRADING_OPS).filter(([, def]) => !(def.roles as readonly string[]).includes('agent'))

  it('op 表里只有 order.check 和 pending.submit 给 agent', () => {
    expect(
      Object.entries(TRADING_OPS)
        .filter(([, def]) => (def.roles as readonly string[]).includes('agent'))
        .map(([name]) => name)
        .sort(),
    ).toEqual(['order.check', 'pending.submit'])
  })

  it('order.place、pending.accept、lock.set、risk.action 都回 forbidden；表里其余只给 ui 的 op 也一样', async () => {
    const { port } = await start()
    const t = await trader(port)
    const submits = spy.calls.submit.length
    const before = total(await snapshot(t.ui))
    await expect(t.agent.request('order.place', { cid: cid(), request: t.order('buy', '1') })).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(t.agent.request('pending.accept', { cid: cid(), id: 'p-x' })).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(t.agent.request('lock.set', { cid: cid(), locked: false })).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(
      t.agent.request('risk.action', { cid: cid(), action: { type: 'pending.cancel', id: 'x' } }),
    ).rejects.toMatchObject({ code: 'forbidden' })
    // 角色先于参数：连参数都不对的请求，没权限的也只知道 forbidden
    for (const [name, def] of uiOnly) {
      if (def.kind === 'request') await expect(t.agent.request(name, {})).rejects.toMatchObject({ code: 'forbidden' })
      else {
        const watch = t.agent.watch(name, {})
        await watch.until(() => watch.error !== null)
        expect(watch.error).toMatchObject({ code: 'forbidden' })
      }
    }
    expect(spy.calls.submit.length).toBe(submits)
    expect(total(await snapshot(t.ui))).toBe(before)
  })

  it('pending.submit 成功：减仓单入队；锁着时增加敞口的被拒绝入队；人接受以前一张单也没发出去', async () => {
    const { port } = await start()
    const t = await trader(port)
    await t.fill('buy', '1')
    const submits = spy.calls.submit.length
    const queued = await t.agent.request('pending.submit', {
      cid: cid(),
      request: t.order('sell', '0.5'),
      note: '先减一半',
      agent: 'agent:test',
    })
    expect(queued).toMatchObject({ ok: true })
    await t.lock(true)
    expect(
      await t.agent.request('pending.submit', {
        cid: cid(),
        request: t.order('buy', '1'),
        note: '加仓',
        agent: 'agent:test',
      }),
    ).toMatchObject(LOCKED)
    expect(
      await t.agent.request('pending.submit', {
        cid: cid(),
        request: t.order('sell', '0.2'),
        note: '再减一点',
        agent: 'agent:test',
      }),
    ).toMatchObject({ ok: true })
    expect(spy.calls.submit.length).toBe(submits)
    const trading = t.ui.watch('trading.watch')
    await trading.until(() => trading.items.length > 0)
    const state = (trading.items.at(-1) as { state: { pending: { state: string }[] } }).state
    expect(state.pending.filter((item) => item.state === 'pending')).toHaveLength(2)
    // 锁着时人接受减仓单：放行
    expect(await t.cmd('pending.accept', { id: (queued as { id: string }).id })).toMatchObject({ ok: true })
    expect(spy.calls.submit.length).toBe(submits + 1)
  })

  it('待确认订单 1 小时没人处理就作废，不能再接受', async () => {
    const { port } = await start()
    const t = await trader(port)
    await t.fill('buy', '1')
    const queued = (await t.agent.request('pending.submit', {
      cid: cid(),
      request: t.order('sell', '0.5'),
      note: '减仓',
      agent: 'agent:test',
    })) as { id: string }
    await t.setTime(T0 + 3_600_000 + 1_000)
    expect(await t.cmd('pending.accept', { id: queued.id })).toMatchObject({ ok: false, code: 'unknown' })
    expect(await t.net()).toBeCloseTo(1)
  })
})

describe('cid 去重', () => {
  it('同一个 cid 发两次，只有一张单，两次回的结果一样', async () => {
    const { port } = await start()
    const t = await trader(port)
    const request = t.order('buy', '1', { type: 'limit', price: t.limitBelow() })
    const submits = spy.calls.submit.length
    const params = { cid: 'same-cid', request }
    const first = await t.ui.request('order.place', params)
    const second = await t.ui.request('order.place', params)
    expect(first).toMatchObject({ ok: true })
    expect(second).toEqual(first)
    expect(spy.calls.submit.length).toBe(submits + 1)
    expect(await t.working()).toHaveLength(1)
  })

  it('同一个 cid 配不同的参数：拒，不当作重试', async () => {
    const { port } = await start()
    const t = await trader(port)
    const price = t.limitBelow()
    await t.ui.request('order.place', { cid: 'reuse', request: t.order('buy', '1', { type: 'limit', price }) })
    expect(
      await t.ui.request('order.place', { cid: 'reuse', request: t.order('buy', '2', { type: 'limit', price }) }),
    ).toMatchObject({ ok: false, code: 'invalid' })
    expect(await t.working()).toHaveLength(1)
  })

  it('被拒的结果也记着：锁着时重试同一个 cid，解锁以后仍是第一次的拒绝，不会偷偷下单', async () => {
    const { port } = await start()
    const t = await trader(port)
    await t.lock(true)
    const params = { cid: 'rejected-once', request: t.order('buy', '1') }
    expect(await t.ui.request('order.place', params)).toMatchObject(LOCKED)
    await t.lock(false)
    expect(await t.ui.request('order.place', params)).toMatchObject(LOCKED)
    expect(await t.net()).toBe(0)
    expect(await t.working()).toHaveLength(0)
  })
})

describe('四条订阅', () => {
  it('trading.watch：先推一次状态；锁的变化推新状态；待确认入队推 pending.added 事件', async () => {
    const { port } = await start()
    const t = await trader(port)
    const watch = t.ui.watch('trading.watch')
    await watch.until(() => watch.items.length > 0)
    type State = {
      locked: { locked: boolean; at: number | null; by: string | null }
      storage: { state: string }
      venues: unknown[]
    }
    const states = () =>
      (watch.items as { kind: string; state: State }[])
        .filter((item) => item.kind === 'state')
        .map((item) => item.state)
    expect(states()[0]).toMatchObject({ locked: { locked: false }, storage: { state: 'ok' } })
    expect(states()[0].venues).toEqual([
      { id: 'replay', source: 'replay', amend: true, tifs: ['GTC'], triggerPxTypes: ['last', 'mark'], state: 'ready' },
      // 模拟盘多两种：次日开盘、今日收盘（#3044，只有 A 股模拟盘的市价单能选，网关校验）
      {
        id: 'paper',
        source: 'paper',
        amend: true,
        tifs: ['GTC', 'at_open', 'at_close'],
        triggerPxTypes: ['last', 'mark'],
        state: 'ready',
      },
    ])
    await t.lock(true)
    await watch.until(() => states().at(-1)?.locked.locked === true)
    expect(states().at(-1)?.locked).toEqual({ locked: true, at: T0, by: 'ui' })
    await t.lock(false)
    await t.fill('buy', '1')
    await t.agent.request('pending.submit', {
      cid: cid(),
      request: t.order('sell', '0.5'),
      note: 'x',
      agent: 'agent:test',
    })
    await watch.until(() => watch.items.some((item) => (item as { event?: string }).event === 'pending.added'))
  })

  it('ledger.watch：首推全量以 synced 收尾；之后只推增量；带 since 重订不重推旧的', async () => {
    const { port } = await start()
    const t = await trader(port)
    const watch = t.ui.watch('ledger.watch')
    const synced = () => watch.items.filter((item) => (item as { type: string }).type === 'synced') as { rev: number }[]
    await watch.until(() => synced().length > 0)
    expect((watch.items[0] as { type: string }).type).toBe('reset')
    const rev = synced()[0].rev
    const known = watch.items.length
    await t.place(t.order('buy', '1', { type: 'limit', price: t.limitBelow() }))
    await watch.until(() => synced().length > 1)
    const added = watch.items.slice(known) as { type: string; kind?: string }[]
    expect(added.some((item) => item.type === 'record' && item.kind === 'orders')).toBe(true)
    expect(added.some((item) => item.type === 'reset')).toBe(false)
    // 断线重订：带上次的 rev，只补错过的
    const resumed = t.ui.watch('ledger.watch', { since: rev })
    await resumed.until(() => resumed.items.some((item) => (item as { type: string }).type === 'synced'))
    const kinds = (resumed.items as { type: string; kind?: string }[])
      .filter((item) => item.type === 'record')
      .map((item) => item.kind)
    expect(kinds).toContain('orders')
    expect(kinds).not.toContain('accounts')
    expect(kinds).not.toContain('instruments')
  })

  it('ledger.watch：带 since 且恰好等于当前 rev 重订：没有增量也以 synced(当前 rev) 收尾，之后没变化不再推', async () => {
    const { port } = await start()
    const t = await trader(port)
    const first = t.ui.watch('ledger.watch')
    await first.until(() => first.items.some((item) => (item as { type: string }).type === 'synced'))
    const rev = (first.items.at(-1) as { rev: number }).rev
    first.close()
    const resumed = t.ui.watch('ledger.watch', { since: rev })
    await resumed.until(() => resumed.items.some((item) => (item as { type: string }).type === 'synced'))
    expect(resumed.items).toEqual([{ type: 'synced', rev }])
  })

  it('risk.watch：设限额以后推这个账户的读数；account.quote.watch：回放往前走，价格跟着推', async () => {
    const { port } = await start()
    const t = await trader(port)
    const risk = t.ui.watch('risk.watch')
    await risk.until(() => risk.items.length > 0)
    expect(
      await t.cmd('risk.action', {
        action: {
          type: 'limit.set',
          limit: { kind: 'dailyLoss', accountId: t.account, value: '500', action: 'lock' },
          confirmed: true,
        },
      }),
    ).toMatchObject({ ok: true, effect: 'applied' })
    await risk.until(() => (risk.items.at(-1) as { view: { limits: unknown[] } }).view.limits.length === 1)
    expect((risk.items.at(-1) as { account: string }).account).toBe(t.account)

    const before = t.quote.items.length
    await t.advance(60_000)
    await t.quote.until(() => t.quote.items.length > before)
    expect(Number((t.quote.items.at(-1) as [string, string])[1])).toBeGreaterThan(0)
  })
})

describe('前端切到服务以后要读的视图（0029 PR3 补的 op 与字段）', () => {
  type State = {
    replay: { account: string | null; paused: string[] }
    ended: { accountId: string; resumable: boolean } | null
    risk: string
  }
  const stateOf = (watch: { items: unknown[] }) =>
    (watch.items as { kind: string; state: State }[]).filter((item) => item.kind === 'state').at(-1)!.state

  it('trading.watch 带当前回放账户和暂停着的回放账户；回放结束后 ended 推出来，account.replay.dismiss 清掉', async () => {
    const { port } = await start()
    const t = await trader(port)
    const watch = t.ui.watch('trading.watch')
    await watch.until(() => watch.items.length > 0)
    expect(stateOf(watch)).toMatchObject({ replay: { account: t.account, paused: [] }, ended: null, risk: 'ok' })
    // 有过交易才有结果弹窗；退出回放（这一段结束）：账户暂停、可以接着继续
    await t.fill('buy', '1')
    await t.ui.request('replay.end', { session: 1 })
    await watch.until(() => stateOf(watch).ended !== null)
    expect(stateOf(watch)).toMatchObject({
      replay: { account: null, paused: [t.account] },
      ended: { accountId: t.account, resumable: true },
    })
    expect(await t.cmd('account.replay.dismiss')).toEqual({ ok: true })
    await watch.until(() => stateOf(watch).ended === null)
    expect(stateOf(watch).replay.paused).toEqual([t.account])
  })

  it('margin.setting 给永续合约的杠杆与规则；margin.estimate 给下单前的预估；账户不对回 account 拒', async () => {
    const { port } = await start()
    const t = await trader(port)
    expect(await t.ui.request('margin.setting', { account: t.account, instrument: SIM1 })).toMatchObject({
      ok: true,
      setting: { mode: 'cross', leverage: 20, custom: false, maxLeverage: 125 },
    })
    const estimate = (await t.ui.request('margin.estimate', { request: t.order('buy', '2') })) as {
      ok: boolean
      estimate: { notional: string; initialMargin: string }
    }
    expect(estimate.ok).toBe(true)
    expect(Number(estimate.estimate.notional)).toBeCloseTo(t.last() * 2, 0)
    expect(Number(estimate.estimate.initialMargin)).toBeCloseTo((t.last() * 2) / 20, 0)
    // 改了杠杆，读数跟着变
    expect(
      await t.cmd('margin.set', { change: { kind: 'leverage', account: t.account, instrument: SIM1, leverage: 5 } }),
    ).toMatchObject({ ok: true })
    expect(await t.ui.request('margin.setting', { account: t.account, instrument: SIM1 })).toMatchObject({
      setting: { leverage: 5, custom: true },
    })
    // 账户不存在：没有读数，不是报错
    expect(await t.ui.request('margin.setting', { account: 'nope', instrument: SIM1 })).toEqual({
      ok: true,
      setting: null,
    })
    expect(
      await t.ui.request('margin.estimate', { request: { ...t.order('buy', '1'), account: 'nope' } }),
    ).toMatchObject({ ok: false, code: 'account' })
  })

  it('margin.account 给账户的保证金读数（余额、权益、可用、维持保证金、浮动盈亏）；没有这个账户是 null', async () => {
    const { port } = await start()
    const t = await trader(port)
    expect(await t.ui.request('margin.account', { account: t.account })).toMatchObject({
      ok: true,
      account: { accountId: t.account, maintenance: '0', unrealized: '0' },
    })
    expect(await t.ui.request('margin.account', { account: 'nope' })).toEqual({ ok: true, account: null })
  })

  it('risk.watch 推的视图只有界面要用的字段，每条限额带着使用度', async () => {
    const { port } = await start()
    const t = await trader(port)
    await t.cmd('risk.action', {
      action: {
        type: 'limit.set',
        limit: { kind: 'maxTrades', accountId: t.account, value: '5', action: 'reduceOnly' },
        confirmed: true,
      },
    })
    const risk = t.ui.watch('risk.watch')
    await risk.until(() =>
      risk.items.some((item) => (item as { view: { limits: unknown[] } }).view.limits.length === 1),
    )
    const view = (risk.items.at(-1) as { view: Record<string, unknown> }).view
    expect(Object.keys(view).sort()).toEqual(
      ['accountId', 'enforced', 'evaluation', 'history', 'limits', 'lock', 'pending', 'status'].sort(),
    )
    expect(Object.keys(view.evaluation as object).sort()).toEqual(['incomplete', 'statuses', 'today'])
    expect((view.evaluation as { statuses: { level: string }[] }).statuses[0]).toMatchObject({ level: 'ok' })
    expect(view.enforced).toBe(true)
  })
})

describe('线路上的名字对得上执行包', () => {
  it('限额种类与动作的清单和 execution 包一致（线上一份、包里一份，不许分叉）', () => {
    expect([...LIMIT_KIND_NAMES].sort()).toEqual([...LIMIT_KINDS].sort())
    expect([...LIMIT_ACTION_NAMES].sort()).toEqual(['lock', 'notify', 'reduceOnly'])
  })
})

describe('手动单先问引擎限额（k-atana#3841）', () => {
  it('引擎不放就不下单、不发场所；问的时候带着这张单是不是只减仓（引擎那层对只减仓单不问，见 manual-check.test.ts）', async () => {
    const asked: { side: string; qty: string; reduceOnly: boolean }[] = []
    let answer = { ok: false as boolean, message: '超过单笔名义上限', releasable: false }
    const released: string[] = []
    const engine = {
      watch: () => () => {},
      tradeLocked: async () => {},
      releaseAccount: (account: { id: string }) => released.push(account.id) > 0,
      checkOrder: async (order: { side: string; qty: string; reduceOnly: boolean }) => {
        asked.push({ side: order.side, qty: order.qty, reduceOnly: order.reduceOnly })
        return answer
      },
    } as unknown as NonNullable<Parameters<typeof start>[0]>['engine']
    const { port } = await start({ engine })
    const t = await trader(port)
    const submits = spy.calls.submit.length
    expect(await t.place(t.order('buy', '1'))).toMatchObject({ ok: false, code: 'risk' })
    expect(spy.calls.submit.length).toBe(submits)
    answer = { ok: false, message: '引擎没连上', releasable: true }
    const stopped = await t.place(t.order('buy', '1'))
    const account = t.order('buy', '1').account
    expect(stopped).toMatchObject({ ok: false, releasableAccount: account })
    expect(await t.cmd('engine.release', { account })).toEqual({ ok: true })
    expect(released).toEqual([account])
    answer = { ok: true, message: '', releasable: false }
    expect(await t.place(t.order('buy', '1', { type: 'limit', price: t.limitBelow() }))).toMatchObject({ ok: true })
    await t.place(t.order('sell', '1', { reduceOnly: true }))
    expect(asked).toEqual([
      { side: 'buy', qty: '1', reduceOnly: false },
      { side: 'buy', qty: '1', reduceOnly: false },
      { side: 'buy', qty: '1', reduceOnly: false },
      { side: 'sell', qty: '1', reduceOnly: true },
    ])
  })
})
