import { afterEach, describe, expect, it } from 'vite-plus/test'
import { dec, ZERO, type InstrumentInput } from '@katanaview/ledger'
import { TRADING_OPS, type PaperRouteResult } from '@katanaview/market/wire/trading'
import { cid, cleanup, connectTrading, ORIGIN, lane, snapshot, start, T0 } from './test-support.ts'
import { planRoute } from './paper-route.ts'

afterEach(cleanup)
const spec: InstrumentInput = {
  ref: 'ALPHA-USD.A',
  base: 'ALPHA',
  quote: 'USD',
  kind: 'spot',
  qtyStep: '0.1',
  minQty: '0.1',
  contractSize: '1',
  tickSize: '0.01',
}
const market = (account: string, ref: string, price: number, fee: string) => ({
  account,
  spec: { ...spec, ref },
  rates: { commissionRate: fee, commissionMin: '0', transferRate: '0', stampRate: '0' },
  cash: dec('500'),
  held: dec('1.75'),
  book: { bids: [{ price, amount: 5 }], asks: [{ price, amount: 5 }] },
})
const a = market('a', 'ALPHA-USD.A', 100, '0.002')
const b = market('b', 'ALPHAUSD.B', 100.1, '0')
const venues = [a, b].map((m) => ({ account: m.account, instrument: m.spec.ref }))

describe('标准盘口路由', () => {
  it('不同原生代码按资产归一，较贵的毛价加费后反而更便宜，额度、限价、余额和最小步长同时约束', () => {
    const input = { venues, side: 'buy' as const, qty: '3.25' }
    const result = planRoute(
      input,
      [
        { ...a, cash: dec('150') },
        { ...b, cap: '200.2' },
      ],
      'q',
      T0,
    )
    expect(result).toMatchObject({
      ok: true,
      quote: {
        qty: '3.2',
        unfilled: '0.05',
        total: '320.44',
        fees: '0.24',
        legs: [
          { account: 'b', qty: '2', price: '100.1' },
          { account: 'a', qty: '1.2', price: '100' },
        ],
      },
    })
    expect(planRoute({ ...input, limit: '100' }, [a, b], 'q', T0)).toMatchObject({
      ok: true,
      quote: { legs: [{ account: 'a', qty: '3.2' }] },
    })
    expect(planRoute({ ...input, side: 'sell', limit: '100.1' }, [a, b], 'q', T0)).toMatchObject({
      ok: true,
      quote: { qty: '1.7', unfilled: '1.55' },
    })
    expect(planRoute({ ...input, qty: '1e4' }, [a, b], 'q', T0)).toMatchObject({ ok: false })
    expect(planRoute(input, [a, { ...b, spec: { ...b.spec, quote: 'CNY' } }], 'q', T0)).toMatchObject({ ok: false })
    expect(planRoute(input, [a, a], 'q', T0)).toMatchObject({ ok: false })
  })
  it('同量才比较净额，单场所优先满足数量，余量不够全成不得兑现', () => {
    const cheap = {
      ...a,
      book: {
        ...a.book,
        asks: [
          { price: 99, amount: 1 },
          { price: 102, amount: 2 },
        ],
      },
    }
    const input = { venues, side: 'buy' as const, qty: '2' }
    expect(planRoute(input, [cheap, b], 'q', T0)).toMatchObject({
      ok: true,
      quote: {
        total: '199.298',
        comparison: { account: 'b', saving: '0.902' },
        venues: [
          { alone: { qty: '2', average: '100.701' }, routed: '1' },
          { alone: { qty: '2', average: '100.1' }, routed: '1' },
        ],
      },
    })
    expect(planRoute({ ...input, singleVenue: true }, [cheap, b], 'q', T0)).toMatchObject({
      ok: true,
      quote: {
        total: '200.2',
        legs: [{ account: 'b', qty: '2' }],
      },
    })
    const partial = planRoute(
      { ...input, requireFull: true },
      [
        { ...cheap, cap: '99' },
        { ...b, cap: '50' },
      ],
      'q',
      T0,
    )
    expect(partial).toMatchObject({ ok: true, quote: { qty: '1.4', blocked: 'partial' } })
    if (partial.ok) expect(partial.quote.comparison).toBeUndefined()
    const indivisible = { ...b, spec: { ...b.spec, minQty: '2' } }
    expect(planRoute(input, [cheap, indivisible], 'q', T0)).toMatchObject({
      ok: true,
      quote: { qty: '2', total: '200.2' },
    })
    expect(planRoute({ ...input, minReceive: '1' }, [cheap, b], 'q', T0)).toMatchObject({ ok: false })
    const seller = {
      ...b,
      book: {
        ...b.book,
        bids: [
          { price: 104, amount: 0.5 },
          { price: 98, amount: 1 },
        ],
      },
    }
    expect(planRoute({ ...input, qty: '1', side: 'sell' }, [a, seller], 'q', T0)).toMatchObject({
      ok: true,
      quote: {
        total: '101.9',
        comparison: { account: 'b', saving: '0.9' },
      },
    })
  })

  it('对外成交请求不能指定成交价格或账户', () => {
    expect(TRADING_OPS['order.routeFill'].params.safeParse({ cid: cid(), quote: 'q', price: '1' }).success).toBe(false)
  })
})
async function setup(venueHooks?: Parameters<typeof start>[0]) {
  const { port } = await start(venueHooks)
  const l = await lane(port)
  const cmd = (op: string, p: Record<string, unknown>) => l.ui.request(op, { cid: cid(), ...p })
  const open = async (name: string, commissionRate: string) => {
    const result = (await cmd('account.paper.open', {
      input: { market: 'crypto', initialCash: '100000', name, commissionRate, commissionMin: '0' },
    })) as { ok: boolean; id: string }
    expect(result).toMatchObject({ ok: true })
    return { account: result.id, instrument: 'SIM3USDT.SIM' }
  }
  const venues = [await open('east', '0.001'), await open('west', '0.0005')]
  const quote = async (p: Record<string, unknown> = {}) => {
    const reply = (await l.ui.request('order.routeQuote', { venues, side: 'buy', qty: '1', ...p })) as PaperRouteResult
    if (!reply.ok) throw new Error(JSON.stringify(reply))
    return reply.quote
  }
  return { ...l, port, cmd, venues, quote }
}
it('原模拟服务 → 含费报价 → 真实撮合回报 → 两段兑换，重发不会多成交', async () => {
  const { ui, cmd, quote } = await setup()
  const buy = await quote()
  expect(buy.qty).toBe('1')
  expect((await snapshot(ui)).trades ?? []).toHaveLength(0)
  const params = { quote: buy.id, cid: cid() }
  const result = await ui.request('order.routeFill', params)
  expect(result).toMatchObject({ ok: true })
  expect(await ui.request('order.routeFill', params)).toEqual(result)
  expect(await cmd('order.routeFill', { quote: buy.id })).toMatchObject({ ok: false })
  const ledger = await snapshot(ui)
  expect(ledger.orders?.every((o) => o.state === 'filled')).toBe(true)
  expect(ledger.trades).toHaveLength(buy.legs.length)
  const fees = (ledger.trades ?? [])
    .flatMap((t) => t.fees as { amount: string }[])
    .reduce((sum, f) => sum.plus(f.amount), ZERO)
  expect(fees.toFixed()).toBe(buy.fees)
  const convert = await quote({ side: 'sell', qty: '0.2', convertTo: 'SIM4USDT.SIM' })
  expect(convert.conversion).toBeDefined()
  expect(dec(convert.conversion!.spent).plus(convert.conversion!.remainder).toFixed()).toBe(convert.total)
  expect(await cmd('order.routeFill', { quote: convert.id })).toMatchObject({ ok: true })
  expect((await snapshot(ui)).trades).toHaveLength(
    buy.legs.length + convert.legs.length + convert.conversion!.legs.length,
  )
  const sell = await quote({ side: 'sell', qty: '5' })
  expect(sell.qty).toBe('0.8')
  expect(await cmd('order.routeFill', { quote: sell.id })).toMatchObject({ ok: true })
  expect((await quote({ side: 'sell' })).qty).toBe('0')
})
it('全量和最低换入由服务裁决，拒绝后不留下任一腿', async () => {
  const { ui, cmd, quote } = await setup()
  const buy = await quote({ singleVenue: true, requireFull: true })
  expect(new Set(buy.legs.map((l) => l.account)).size).toBe(1)
  expect(await cmd('order.routeFill', { quote: buy.id })).toMatchObject({ ok: true })
  const before = await snapshot(ui)
  for (const params of [
    { qty: '2', requireFull: true },
    { qty: '0.2', convertTo: 'SIM4USDT.SIM', minReceive: '100000000' },
  ]) {
    const denied = await quote({ ...params, side: 'sell' })
    expect(denied.blocked).toBe(params.requireFull ? 'partial' : 'minimum')
    expect(await cmd('order.routeFill', { quote: denied.id })).toMatchObject({ ok: false })
  }
  expect((await snapshot(ui)).trades).toEqual(before.trades)
  expect((await snapshot(ui)).orders).toEqual(before.orders)
})

it('账户错配、非界面角色、失效报价、交易锁不写入任何委托', async () => {
  const t = await setup()
  const input = { venues: t.venues, side: 'buy', qty: '1' }
  await expect(t.agent.request('order.routeQuote', input)).rejects.toMatchObject({ code: 'forbidden' })
  expect(await t.ui.request('order.routeQuote', { ...input, venues: [t.venues[0], t.venues[0]] })).toMatchObject({
    ok: false,
  })
  expect(
    await t.ui.request('order.routeQuote', { ...input, venues: [{ account: 'live', instrument: 'SIM3USDT.SIM' }] }),
  ).toMatchObject({ ok: false })
  const a = await t.quote()
  await t.setTime(T0 + 10001)
  expect(await t.cmd('order.routeFill', { quote: a.id })).toMatchObject({ ok: false })
  const b = await t.quote()
  await t.cmd('lock.set', { locked: true })
  expect(await t.cmd('order.routeFill', { quote: b.id })).toMatchObject({ ok: false, code: 'locked' })
  expect((await snapshot(t.ui)).orders ?? []).toHaveLength(0)
})

it('报价绑定原连接，其他窗口无法兑现；额度按台账已成量扣减并在新交易日重置', async () => {
  const t = await setup()
  const copy = await connectTrading(t.port, ORIGIN, t.token)
  try {
    const q = await t.quote()
    expect(await copy.request('order.routeFill', { cid: cid(), quote: q.id })).toMatchObject({ ok: false })
    expect(await t.cmd('order.routeFill', { quote: q.id })).toMatchObject({ ok: true })
    const cap = dec(q.total).minus(q.fees).toFixed()
    const venue = t.venues.find((v) => v.account === q.legs[0]!.account)!
    const used = q.legs
      .filter((l) => l.account === venue.account)
      .reduce((sum, l) => sum.plus(dec(l.price).times(l.qty)), ZERO)
    const next = await t.quote({ venues: [{ ...venue, cap: used.toFixed() }] })
    expect(next.venues[0]).toMatchObject({ turnover: used.toFixed(), credit: '0' })
    expect(next.qty).toBe('0')
    await t.setTime(T0 + 86400000)
    const fresh = await t.quote({ venues: [{ ...venue, cap }] })
    expect(fresh.venues[0]).toMatchObject({ turnover: '0', credit: cap })
  } finally {
    copy.close()
  }
})
it('第二段撮合抛错时不留下第一段订单、成交和费用', async () => {
  let second = false
  const t = await setup({
    venueHooks: {
      onSubmit(order) {
        if (order.instrument === 'SIM4USDT.SIM') {
          second = true
          throw new Error('第二场所不可用')
        }
      },
    },
  })
  const q = await t.quote()
  expect(await t.cmd('order.routeFill', { quote: q.id })).toMatchObject({ ok: true })
  const before = await snapshot(t.ui)
  const conversion = await t.quote({ side: 'sell', qty: '0.1', convertTo: 'SIM4USDT.SIM' })
  expect(await t.cmd('order.routeFill', { quote: conversion.id })).toMatchObject({ ok: false })
  expect(second).toBe(true)
  const after = await snapshot(t.ui)
  expect(after.orders).toEqual(before.orders)
  expect(after.trades).toEqual(before.trades)
})
