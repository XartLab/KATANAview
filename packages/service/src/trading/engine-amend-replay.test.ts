// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, it, vi } from 'vite-plus/test'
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
  const scope = createScope([simAdapter()], createManualClock(T0), (s) =>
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
  const paper = async (cid: string, name: string) => {
    const opened = await host.request(
      'account.paper.open',
      { cid, input: { name, market: 'crypto', initialCash: '100000' } },
      call,
    )
    expect(opened).toMatchObject({ ok: true })
    return (opened as { id: string }).id
  }
  const finish = async () => {
    expect(await host.request('account.replay.finish', { cid: 'finish', account: first }, call)).toMatchObject({
      ok: true,
    })
  }
  return { first, open, host, orders, changes, accounts, ledger, paper, finish }
}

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
