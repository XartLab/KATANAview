// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, it, vi } from 'vite-plus/test'
import fc from 'fast-check'
import * as ledgerModule from '@katanaview/ledger'
import { engineOrderAmendSchema, type EngineOrderSubmit } from '@katanaview/market/wire/engine-orders'
import { createManualClock } from '../dev/manual-clock.ts'
import { simAdapter } from '../dev/sim-source.ts'
import { createScope } from '../sources.ts'
import { createTrading, type Trading } from './ops.ts'
import { SIM1, T0 } from './test-support.ts'

let trading: Trading | undefined
afterEach(() => {
  trading?.close()
  trading = undefined
  vi.restoreAllMocks()
})

const call = { role: 'ui' as const, signal: new AbortController().signal }
const instance = { id: 'trend', account: 'SIM-A', state: 'running', limits: null }
const identity = { v: 2, instance_id: instance.id, client_order_id: 'buy-1' }
const submit: EngineOrderSubmit = {
  ...identity,
  type: 'order.submit',
  instrument: SIM1,
  side: 'buy',
  order_type: 'limit',
  price: '100',
  qty: '0.5',
  reduce_only: false,
}

async function setup() {
  const created = vi.spyOn(ledgerModule, 'createLedger')
  const changes: { price?: string | null; qty?: string }[] = []
  const accounts: string[] = []
  const clock = createManualClock(T0)
  const scope = createScope([simAdapter()], clock, (s) =>
    createTrading({
      scope: s,
      path: ':memory:',
      replayVenues: ['sim'],
      testing: true,
      decorateVenue: (venue) => ({
        ...venue,
        submit(order, account) {
          accounts.push(account.id)
          return venue.submit(order, account)
        },
        amend(id, patch) {
          const result = venue.amend(id, patch)
          if (result.ok) changes.push(result.update!.orders.find((row) => row.orderId === id)!)
          return result
        },
      }),
    }),
  )
  trading = scope.trading!
  await trading.ready
  scope.replays.set({
    session: 1,
    rev: 1,
    step: 1000,
    speed: 1,
    playing: false,
    wall: T0 + 86_400_000,
    time: T0 - 55_000,
  })
  const { host, engineOrders: orders } = trading
  const open = async (cid: string) => {
    const opened = await host.request(
      'account.replay.open',
      {
        cid,
        input: { name: instance.account, currency: 'USDT', instrument: SIM1, initialCash: '100000' },
      },
      call,
    )
    expect(opened).toMatchObject({ ok: true })
    return (opened as { id: string }).id
  }
  const first = await open('first')
  const ledger = created.mock.results[0]!.value as ledgerModule.Ledger
  const paper = async (cid: string, name: string, initialCash = '100000') => {
    const opened = await host.request(
      'account.paper.open',
      { cid, input: { name, market: 'crypto', initialCash } },
      call,
    )
    expect(opened).toMatchObject({ ok: true })
    return (opened as { id: string }).id
  }
  const finish = async (account = first) => {
    expect(await host.request('account.replay.finish', { cid: `finish-${account}`, account }, call)).toMatchObject({
      ok: true,
    })
  }
  return { first, open, host, orders, changes, accounts, ledger, paper, finish, clock }
}

async function running() {
  const env = await setup()
  const { orders, clock, ledger, paper, finish } = env
  await finish()
  // 随机序列可能连续买入 22 次，按 SIM1 每手约 60000、每次半手留足模拟资金。
  const original = await paper('original', instance.account, '1000000')
  const market = (client_order_id: string, close = false) =>
    orders.handle(
      {
        ...submit,
        client_order_id,
        order_type: 'market',
        price: undefined,
        side: close ? 'sell' : 'buy',
        reduce_only: close,
      },
      instance,
    )
  function filled(reply: ReturnType<typeof market>) {
    if (reply.type !== 'order.ack') throw new Error(reply.reason)
    const row = () => ledger.orderById(reply.venue_order_id)
    for (let i = 0; i < 30 && row()?.state !== 'filled'; i++) clock.set(clock.now() + 100)
    expect(row()).toMatchObject({ accountId: original, state: 'filled', filledQty: submit.qty })
  }
  const rest = (client_order_id: string) => {
    const ack = orders.handle({ ...submit, client_order_id }, instance)
    if (ack.type !== 'order.ack') throw new Error(ack.reason)
    expect(ledger.orderById(ack.venue_order_id)).toMatchObject({ accountId: original, state: 'working' })
    return ack
  }
  const cancel = (ack: ReturnType<typeof rest>) => {
    expect(
      orders.handle({ ...identity, client_order_id: ack.client_order_id, type: 'order.cancel' }, instance),
    ).toEqual(ack)
    expect(ledger.orderById(ack.venue_order_id)?.state).toBe('canceled')
  }
  const checkOwner = (lots: number) => {
    const all = ledger.queryAll({ kind: 'orders' }) as ledgerModule.Order[]
    const fills = (ledger.queryAll({ kind: 'trades' }) as ledgerModule.Trade[]).filter((t) => t.kind === 'fill')
    expect(fills.length).toBeGreaterThan(0)
    for (const row of [...all, ...fills]) expect(row.accountId).toBe(original)
    const position = ledger
      .derive()
      .positions(original)
      .find((row) => row.instrument === SIM1)
    expect(position?.qty ?? '0').toBe(String(lots * Number(submit.qty)))
  }
  filled(market('entry'))
  checkOwner(1)
  const pending = rest(identity.client_order_id)
  return { ...env, original, market, filled, rest, cancel, checkOwner, pending }
}

it.each(['撤单', '改单', '只减仓平仓', '开新仓'])(
  '策略成交后新增同名账户，%s只按原委托和实例归属处理',
  async (action) => {
    const { paper, pending, cancel, market, filled, orders, ledger, checkOwner } = await running()
    await paper('duplicate', instance.account)
    if (action === '撤单') cancel(pending)
    if (action === '改单') {
      expect(orders.handle({ ...identity, type: 'order.amend', price: '90' }, instance)).toEqual(pending)
      expect(ledger.orderById(pending.venue_order_id)?.price).toBe('90')
    }
    if (action === '只减仓平仓') filled(market('exit', true))
    if (action === '开新仓') {
      expect(market('new')).toMatchObject({ type: 'order.reject', check: 'venue' })
      expect(ledger.queryAll({ kind: 'orders' })).toHaveLength(2)
      cancel(pending)
    }
    checkOwner(action === '只减仓平仓' ? 0 : 1)
  },
)

it('同名账户里另一实例用同委托号，原实例仍能改单、撤单和平仓', async () => {
  const { paper, orders, cancel, pending, filled, market, ledger } = await running()
  const account = await paper('second', instance.account)
  const other = orders.handle({ ...submit, instance_id: 'other' }, { ...instance, id: 'other', account })
  if (other.type !== 'order.ack') throw new Error(other.reason)
  expect(orders.handle({ ...identity, type: 'order.amend', price: '90' }, instance)).toEqual(pending)
  cancel(pending)
  filled(market('exit', true))
  expect(ledger.orderById(other.venue_order_id)).toMatchObject({ accountId: account, state: 'working', price: '100' })
})

it('同一实例在两户下过单，归属不唯一时拒绝平仓，撤单按委托号区分', async () => {
  const { paper, orders, cancel, pending, market } = await running()
  const account = await paper('second', instance.account)
  const second = { ...instance, account }
  expect(orders.handle({ ...submit, client_order_id: 'other' }, second).type).toBe('order.ack')
  expect(market('exit', true)).toMatchObject({ type: 'order.reject', check: 'venue' })
  cancel(pending)
  expect(orders.handle(submit, second).type).toBe('order.ack')
  expect(orders.handle({ ...identity, type: 'order.cancel' }, instance)).toMatchObject({
    type: 'order.reject',
    check: 'venue',
  })
})

it('随机增减同名账户与交易，委托和成交始终在原账户，能撤能平，有歧义不开仓', async () => {
  const action = fc.constantFrom('模拟', '回放', '归档', '结束', '开仓', '挂单', '撤单', '平仓')
  await fc.assert(
    fc.asyncProperty(fc.array(action, { minLength: 6, maxLength: 22 }), async (steps) => {
      try {
        const { paper, open, finish, ledger, pending, rest, market, filled, cancel, checkOwner, orders } =
          await running()
        const papers: string[] = []
        let replay: string | undefined
        const resting = [pending]
        let lots = 1
        for (const [i, step] of steps.entries()) {
          const id = `step-${i}`
          switch (step) {
            case '模拟':
              papers.push(await paper(id, instance.account))
              break
            case '回放':
              replay ??= await open(id)
              break
            case '归档': {
              const account = papers.pop()
              if (account)
                expect(ledger.action({ type: 'account.update', account, patch: { archived: true } }, 'ui').ok).toBe(
                  true,
                )
              break
            }
            case '结束':
              if (replay) await finish(replay)
              replay = undefined
              break
            case '撤单':
              if (resting.length) cancel(resting.pop()!)
              break
            case '平仓':
              if (lots) {
                filled(market(id, true))
                lots--
              }
              break
            case '挂单':
            case '开仓':
              if (papers.length || replay) {
                const reply = step === '开仓' ? market(id) : orders.handle({ ...submit, client_order_id: id }, instance)
                expect(reply).toMatchObject({ type: 'order.reject', check: 'venue' })
              } else if (step === '挂单') resting.push(rest(id))
              else {
                filled(market(id))
                lots++
              }
          }
          checkOwner(lots)
        }
        for (const ack of resting) cancel(ack)
        while (lots > 0) filled(market(`exit-${lots--}`, true))
        checkOwner(0)
      } finally {
        trading?.close()
        vi.restoreAllMocks()
      }
    }),
    { numRuns: 30 },
  )
})

it.each([
  ['price', '90', '91'],
  ['qty', '0.3', '0.4'],
] as const)('策略改单 %s 按 A → B → A 生效，连续重发不重复执行', async (field, a, b) => {
  const { orders, changes, ledger } = await setup()
  const ack = orders.handle(submit, instance)
  if (ack.type !== 'order.ack') throw new Error(ack.reason)
  for (const [index, value] of [a, b, a].entries()) {
    const intent = engineOrderAmendSchema.parse({ ...identity, type: 'order.amend', [field]: value })
    expect(orders.handle(intent, instance)).toEqual(ack)
    expect(changes.at(-1)?.[field]).toBe(value)
    expect(ledger.orderById(ack.venue_order_id)?.[field]).toBe(value)
    expect(orders.handle({ ...intent }, instance)).toEqual(ack)
    expect(changes).toHaveLength(index + 1)
  }
})

it.each([
  ['price', '90', '91'],
  ['qty', '0.3', '0.4'],
] as const)('带动作号的改单 %s 迟到重试不覆盖后一次改单，同号换参数拒绝', async (field, a, b) => {
  const { orders, changes } = await setup()
  const ack = orders.handle(submit, instance)
  expect(ack.type).toBe('order.ack')
  const amend = (request_id: string, value: string) =>
    orders.handle(
      engineOrderAmendSchema.parse({ ...identity, type: 'order.amend', request_id, [field]: value }),
      instance,
    )
  expect(amend('a', a)).toEqual(ack)
  expect(amend('b', b)).toEqual(ack)
  expect(amend('a', a)).toEqual(ack)
  expect(changes.map((row) => row[field])).toEqual([a, b])
  expect(amend('a', b)).toMatchObject({ type: 'order.reject', check: 'invalid' })
  expect(amend('c', a)).toEqual(ack)
  expect(changes.map((row) => row[field])).toEqual([a, b, a])
})

it('同场回放重开同名账户，策略单只到新账户', async () => {
  const { first, open, finish, orders, accounts } = await setup()
  await finish()
  const second = await open('second')
  expect(second).not.toBe(first)
  expect(orders.handle(submit, instance).type).toBe('order.ack')
  expect(accounts).toEqual([second])
})

it('同名回放换账户后复用委托号，不能拿到旧账户回执', async () => {
  const { first, open, finish, orders, accounts } = await setup()
  const ack = orders.handle(submit, instance)
  expect(ack.type).toBe('order.ack')
  await finish()
  const second = await open('second')
  const next = orders.handle(submit, instance)
  expect(next.type).toBe('order.ack')
  expect(next).not.toEqual(ack)
  expect(accounts).toEqual([first, second])
})

it('已结束的回放账户按编号提交和预检都拒绝', async () => {
  const { first, open, finish, host, orders, accounts } = await setup()
  await finish()
  await open('second')
  const request = { account: first, instrument: SIM1, side: 'buy', type: 'limit', price: '100', qty: '0.5' }
  expect.soft(await host.request('order.check', { request }, call)).toMatchObject({ ok: false, code: 'ended' })
  expect
    .soft(await host.request('order.place', { cid: 'old', request }, call))
    .toMatchObject({ ok: false, code: 'ended' })
  expect.soft(orders.handle(submit, { ...instance, account: first }).type).toBe('order.reject')
  expect(orders.gated(first)).toBe(false)
  expect(accounts).toEqual([])
})

it.each([false, true])('两个同名模拟账户按名称下单，首个已归档为 %s', async (archived) => {
  const { orders, accounts, paper, ledger } = await setup()
  const account = '同名模拟盘'
  const first = await paper('one', account)
  const second = await paper('two', account)
  if (archived) {
    expect(ledger.action({ type: 'account.update', account: first, patch: { archived: true } }, 'ui').ok).toBe(true)
    expect(orders.gated(first)).toBe(false)
  }
  const reply = orders.handle(submit, { ...instance, account })
  expect(reply.type).toBe(archived ? 'order.ack' : 'order.reject')
  expect(orders.gated(account)).toBe(archived)
  expect(accounts).toEqual(archived ? [second] : [])
  if (!archived) {
    expect(orders.handle(submit, { ...instance, account: second }).type).toBe('order.ack')
    expect(accounts).toEqual([second])
  }
})

it('账户编号优先于另一账户的同名匹配，失效编号不回落到名称', async () => {
  const { orders, accounts, paper, ledger, first, finish } = await setup()
  const second = await paper('two', first)
  expect(ledger.action({ type: 'account.update', account: first, patch: { name: second } }, 'ui').ok).toBe(true)
  expect(orders.handle(submit, { ...instance, account: second }).type).toBe('order.ack')
  expect(accounts).toEqual([second])
  await finish()
  expect(orders.handle({ ...submit, client_order_id: 'buy-2' }, { ...instance, account: first }).type).toBe(
    'order.reject',
  )
})
