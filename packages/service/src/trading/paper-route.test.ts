import { afterEach, describe, expect, it } from 'vite-plus/test'
import { dec, ZERO, paperRouteCheck, type InstrumentInput } from '@katanaview/ledger'
import { TRADING_OPS, type PaperRouteResult, type TradingResult } from '@katanaview/market/wire/trading'
import { cid, cleanup, connectTrading, ORIGIN, lane, snapshot, start, T0 } from './test-support.ts'
import { planRoute } from './paper-route.ts'
import { replayRoute } from './paper-route-progress.ts'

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

  it('不同数量步长先给整手留量，不能因为便宜档位先占就误报无法全成', () => {
    const input = { venues, side: 'buy' as const, qty: '0.9', requireFull: true }
    const fine = { ...a, spec: { ...a.spec, qtyStep: '0.2' }, book: { ...a.book, asks: [{ price: 99, amount: 0.6 }] } }
    const coarse = { ...b, spec: { ...b.spec, qtyStep: '0.5', minQty: '0.5' } }
    const result = planRoute(input, [fine, coarse], 'q', T0)
    expect(result).toMatchObject({
      ok: true,
      quote: { qty: '0.9', unfilled: '0', venues: [{ routed: '0.4' }, { routed: '0.5' }] },
    })
    expect(result.ok && result.quote.blocked).toBeUndefined()
    expect(planRoute({ ...input, singleVenue: true }, [fine, coarse], 'q', T0)).toMatchObject({
      ok: true,
      quote: { qty: '0.6', blocked: 'partial' },
    })
  })

  const stepped = (id: string, price: number, step: string, fee = '0') => ({
    ...market(id, 'ALPHA-USD.' + id, price, fee),
    spec: { ...spec, ref: 'ALPHA-USD.' + id, qtyStep: step, minQty: step },
  })
  const references = (books: (typeof a)[]) => books.map((m) => ({ account: m.account, instrument: m.spec.ref }))

  it('两种步长任一优先都会卡尾数，精确组合同时减少两边的最大可发量', () => {
    const books = [stepped('a', 100, '0.2'), stepped('b', 101, '0.3')]
    const input = { venues: references(books), side: 'buy' as const, qty: '0.7', requireFull: true }
    const result = planRoute(input, books, 'q', T0)
    expect(result).toMatchObject({
      ok: true,
      quote: {
        solver: 'exact',
        qty: '0.7',
        unfilled: '0',
        total: '70.3',
        legs: [
          { account: 'a', qty: '0.4' },
          { account: 'b', qty: '0.3' },
        ],
        venues: [
          { routed: '0.4', alone: { qty: '0.6', depth: [{ qty: '0.6', price: '100', fee: '0' }] } },
          { routed: '0.3', alone: { qty: '0.6', depth: [{ qty: '0.6', price: '101', fee: '0' }] } },
        ],
      },
    })
    expect(result.ok && result.quote.blocked).toBeUndefined()
    expect(result.ok && result.quote.comparison).toBeUndefined()
    expect(planRoute({ ...input, qty: '0.79' }, books, 'q', T0)).toMatchObject({
      ok: true,
      quote: {
        solver: 'exact',
        qty: '0.7',
        unfilled: '0.09',
        blocked: 'partial',
      },
    })
  })

  it('已能全成也要比较净额，买入最省、卖出最多，独立场所同量才计算节省', () => {
    for (const side of ['buy', 'sell'] as const) {
      const buy = side === 'buy'
      const books = [
        stepped('a', buy ? 100 : 110, '0.2', '0.001'),
        stepped('b', buy ? 101 : 109, '0.3'),
        stepped('c', buy ? 150 : 100, '0.1'),
      ]
      const result = planRoute({ venues: references(books), side, qty: '0.7' }, books, 'q', T0)
      expect(result).toMatchObject({
        ok: true,
        quote: {
          solver: 'exact',
          qty: '0.7',
          unfilled: '0',
          total: buy ? '70.34' : '76.656',
          fees: buy ? '0.04' : '0.044',
          legs: [
            { account: 'a', qty: '0.4' },
            { account: 'b', qty: '0.3' },
          ],
          comparison: { account: 'c', saving: buy ? '34.66' : '6.656' },
        },
      })
    }
  })

  it('最小委托量按每一档向上取整，独立报价也应为后档保留可发手数', () => {
    const m = stepped('a', 100, '0.1')
    m.spec.minQty = '0.25'
    m.book.asks = [
      { price: 100, amount: 0.4 },
      { price: 101, amount: 0.3 },
    ]
    const books = [m, { ...stepped('b', 102, '0.2'), cash: ZERO }]
    const result = planRoute({ venues: references(books), side: 'buy', qty: '0.6' }, books, 'q', T0)
    expect(result).toMatchObject({
      ok: true,
      quote: {
        solver: 'exact',
        qty: '0.6',
        total: '60.3',
        venues: [
          {
            alone: {
              qty: '0.6',
              depth: [
                { price: '100', qty: '0.3' },
                { price: '101', qty: '0.3' },
              ],
            },
          },
          { alone: { qty: '0', depth: [] } },
        ],
      },
    })
  })

  it('卖出先最大化可成交量，保留不同比例的前档以同时满足剩余额度、持仓和逐档限价', () => {
    const m = stepped('a', 110, '0.1', '0.001')
    m.book.bids = [
      { price: 110, amount: 0.2 },
      { price: 100, amount: 0.2 },
      { price: 90, amount: 0.1 },
    ]
    const books = [
      { ...m, cap: '40', turnover: dec('10'), held: dec('0.3') },
      { ...stepped('b', 120, '0.2'), held: ZERO },
    ]
    const input = { venues: references(books), side: 'sell' as const, qty: '0.4' }
    expect(planRoute(input, books, 'q', T0)).toMatchObject({
      ok: true,
      quote: {
        solver: 'exact',
        qty: '0.3',
        unfilled: '0.1',
        total: '29.97',
        fees: '0.03',
        legs: [
          { price: '110', qty: '0.1' },
          { price: '100', qty: '0.1' },
          { price: '90', qty: '0.1' },
        ],
      },
    })
    expect(planRoute({ ...input, limit: '100' }, books, 'q', T0)).toMatchObject({
      ok: true,
      quote: {
        solver: 'exact',
        qty: '0.2',
        total: '21.978',
        legs: [{ price: '110', qty: '0.2' }],
      },
    })
  })

  it('三种步长与逐场所额度的全部小规模组合，逐一核对最大可成量及同量含费最优值', () => {
    const books = [
      { ...stepped('a', 100, '0.2', '0.001'), cap: '80' },
      { ...stepped('b', 100.5, '0.3', '0.003'), cap: '60.3' },
      { ...stepped('c', 99.8, '0.5', '0.002'), cap: '49.9' },
    ]
    books[0]!.spec.minQty = '0.3'
    // 独立列出 4 × 3 × 2 个可行组合，按十分之一单位比较，不使用求解器的候选表。
    for (const side of ['buy', 'sell'] as const) {
      const net = books.map((book) =>
        dec(String(book.book.asks[0]!.price)).times(
          side === 'buy' ? dec('1').plus(book.rates.commissionRate) : dec('1').minus(book.rates.commissionRate),
        ),
      )
      for (let demand = 1; demand <= 21; demand++) {
        let filled = 0,
          best = ZERO
        for (const x of [0, 4, 6, 8])
          for (const y of [0, 3, 6])
            for (const z of [0, 5]) {
              const qty = x + y + z
              if (qty > demand || qty < filled) continue
              const total = net[0]!.times(x).plus(net[1]!.times(y)).plus(net[2]!.times(z)).div(10)
              if (qty > filled || (side === 'buy' ? total.lt(best) : total.gt(best))) {
                filled = qty
                best = total
              }
            }
        const result = planRoute(
          { venues: references(books), side, qty: dec('0.1').times(demand).toFixed() },
          books,
          'q',
          T0,
        )
        expect(result).toMatchObject({
          ok: true,
          quote: { solver: 'exact', qty: dec('0.1').times(filled).toFixed(), total: best.toFixed() },
        })
      }
    }
  })

  it('按确定的枚举上限降级，保持原限价、全量门槛和同帧可复核性；同质盘口沿用原路径', () => {
    const books = [stepped('a', 100, '0.000001'), stepped('b', 101, '0.1')]
    const quote = () =>
      planRoute({ venues: references(books), side: 'buy', qty: '6', limit: '100', requireFull: true }, books, 'q', T0)
    const first = quote()
    expect(first).toMatchObject({
      ok: true,
      quote: {
        solver: 'bounded',
        qty: '5',
        unfilled: '1',
        blocked: 'partial',
        legs: [{ account: 'a', qty: '5' }],
      },
    })
    expect(quote()).toEqual(first)
    const pooled = planRoute({ venues, side: 'buy', qty: '1' }, [a, b], 'q', T0)
    expect(pooled.ok && pooled.quote.solver).toBeUndefined()
  })

  it('两段路由按委托号而非成交顺序核对，价格与费用相抵仍需提示，缺量不记节省', () => {
    const sale = { account: 'a', instrument: 'X', price: '100', qty: '1', fee: '1' }
    const ticket = {
      side: 'sell' as const,
      quote: 'USD',
      legs: [sale],
      conversion: { legs: [{ ...sale, instrument: 'Y', qty: '2', price: '45' }] },
    }
    const fill = {
      id: 'f',
      accountId: 'a',
      orderId: 'o1',
      kind: 'fill' as const,
      deletedAt: null,
      side: 'sell' as const,
      instrument: 'X',
      price: '99.5',
      qty: '1',
      fees: [{ kind: 'commission' as const, amount: '0.5', currency: 'USD' }],
    }
    const buy = { ...fill, id: 'b', orderId: 'o2', instrument: 'Y', side: 'buy' as const, price: '45' }
    const ids = ['o1', 'o2']
    const audit = paperRouteCheck(ticket, ids, [buy, { ...buy, id: 'b2' }, fill])!
    expect(audit.map((row) => row.issue)).toEqual(['cost', null])
    expect(audit[0]!.priceCost?.toFixed()).toBe('0.5')
    expect(audit[0]!.feeCost?.toFixed()).toBe('-0.5')
    expect(paperRouteCheck(ticket, ids, [buy])?.map((row) => row.issue)).toEqual(['pending', 'quantity'])
    expect(paperRouteCheck(ticket, ids, [buy])?.[1]?.priceCost).toBeNull()
    expect(paperRouteCheck(ticket, ids, [{ ...fill, accountId: 'b' }])?.[0]?.issue).toBe('identity')
    expect(paperRouteCheck(ticket, ids, [{ ...fill, fees: [{ ...fill.fees[0]!, currency: 'CNY' }] }])?.[0]?.issue).toBe(
      'currency',
    )
    expect(paperRouteCheck(ticket, ['o1', 'o1'], [fill])).toBeNull()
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

it('独立源和时钟必须可核对，过期档不合并，异币种、重复源或错误单位整单不报价', () => {
  const attach = (v: typeof a, source: string, time: number) => ({
    ...v,
    book: { ...v.book, source, time, instrument: v.spec.ref, base: v.spec.base, quote: v.spec.quote, contractSize: 1 },
  })
  const old = attach(a, 'one', T0 - 10_000)
  const valid = attach(b, 'two', T0)
  const input = { venues, side: 'buy' as const, qty: '1' }
  expect(planRoute(input, [old, valid], 'test', T0)).toMatchObject({
    ok: true,
    quote: {
      venues: [
        { source: 'one', stale: true, routed: '0', bid: null, ask: null },
        { source: 'two', stale: false, routed: '1' },
      ],
      legs: [{ account: 'b', qty: '1' }],
    },
  })
  for (const patch of [
    { source: 'one' },
    { time: T0 + 1 },
    { quote: 'CNY' },
    { contractSize: 100 },
    { instrument: 'wrong' },
  ])
    expect(planRoute(input, [old, { ...valid, book: { ...valid.book, ...patch } }], 'test', T0)).toMatchObject({
      ok: false,
    })
})

it('两张报价跨连接只占用相应现金、信用和档位，错误连接不能释放，过期、撤销和成功成交各释放一次', async () => {
  const t = await setup()
  const copy = await connectTrading(t.port, ORIGIN, t.token)
  try {
    const venues = t.venues.slice(0, 1)
    const a = await t.quote({ venues })
    const gross = dec(a.total).minus(a.fees)
    const capped = [{ ...venues[0]!, cap: gross.toFixed() }]
    const blocked = await copy.request('order.routeQuote', { venues: capped, qty: '1', side: 'buy' })
    expect(blocked).toMatchObject({
      ok: true,
      quote: {
        qty: '0',
        venues: [
          {
            reserved: a.total,
            reservedCredit: gross.toFixed(),
            credit: '0',
            available: dec('100000').minus(a.total).toFixed(),
          },
        ],
      },
    })
    expect(await copy.request('order.routeFill', { cid: cid(), quote: a.id, action: 'release' })).toMatchObject({
      ok: false,
    })
    const release = { quote: a.id, action: 'release' }
    expect(await t.cmd('order.routeFill', release)).toMatchObject({ ok: true })
    expect(await t.cmd('order.routeFill', release)).toMatchObject({ ok: false })
    const b = await t.quote({ venues })
    const second = await t.quote({ venues, slot: 'second' })
    expect(second.venues[0]!.reserved).toBe(b.total)
    expect(await t.cmd('order.routeFill', { quote: b.id })).toMatchObject({ ok: true })
    expect(await t.cmd('order.routeFill', { quote: second.id })).toMatchObject({ ok: true })
    const cash = dec('100000').minus(b.total).minus(second.total)
    const park = await t.quote({ venues })
    expect(park.venues[0]).toMatchObject({ available: cash.toFixed(), reserved: '0' })
    await t.setTime(park.expires)
    const open = await t.quote({ venues, slot: 'second' })
    expect(open.venues[0]).toMatchObject({ available: cash.toFixed(), reserved: '0' })
    expect(await t.cmd('order.routeFill', { quote: park.id })).toMatchObject({ ok: false })
    const sale = await t.quote({ venues, side: 'sell', qty: '1.5' })
    const another = await t.quote({ venues, side: 'sell', qty: '1.5', slot: 'second' })
    expect(sale.qty).toBe('1.5')
    expect(another.qty).toBe('0.5')
    expect(another.venues[0]!.reserved).toBe('1.5')
  } finally {
    copy.close()
  }
})

it('余量确认之前拒绝改派，重放同一受理号不再成交，部分成交和改派后的账本总量等于母单', async () => {
  const t = await setup()
  const first = await t.quote({ singleVenue: true })
  const request = { cid: cid(), quote: first.id, action: 'partial' }
  const result = (await t.ui.request('order.routeFill', request)) as TradingResult
  expect(await t.ui.request('order.routeFill', request)).toEqual(result)
  if (!result.ok || !result.route?.next) throw Error('missing partial')
  const pending = result.route.next
  expect(result.route.progress).toMatchObject({ state: 'working', filled: '0.5', remaining: '0.5' })
  expect(await t.cmd('order.routeFill', { quote: pending.id, action: 'reject' })).toMatchObject({ ok: false })
  expect(await t.cmd('order.routeFill', { quote: pending.id })).toMatchObject({ ok: false })
  const retry = (await t.cmd('order.routeFill', { quote: pending.id, action: 'cancel' })) as TradingResult
  if (!retry.ok || !retry.route?.next) throw Error('missing new venue')
  expect(retry.route.progress).toMatchObject({ state: 'retry', remaining: '0.5', duplicates: 1, reordered: 1 })
  expect(retry.route.next.legs[0]!.account).not.toBe(first.legs[0]!.account)
  expect(await t.cmd('order.routeFill', { quote: pending.id, action: 'cancel' })).toMatchObject({ ok: false })
  expect(await t.cmd('order.routeFill', { quote: retry.route.next.id })).toMatchObject({
    ok: true,
    route: { progress: { state: 'closed', filled: '1', remaining: '0' } },
  })
  const ledger = await snapshot(t.ui)
  expect((ledger.trades ?? []).reduce((sum, t) => sum.plus(String(t.qty)), ZERO).toFixed()).toBe('1')
})

it('撤单乱序按回报序号恢复，重报内容冲突、空洞、提前改派或重复使用同一成交均停止路由', () => {
  const base = { account: 'a', attempt: 'first', qty: '1' }
  const submit = { ...base, seq: 1, kind: 'submit' as const }
  const fill = { ...base, seq: 2, kind: 'fill' as const, qty: '0.4', orders: ['1'] }
  const cancel = { ...base, seq: 3, kind: 'cancel' as const, qty: '0.6' }
  const second = { ...submit, seq: 4, attempt: 'next', account: 'b', qty: '0.6' }
  const finish = { ...second, seq: 5, kind: 'fill' as const, orders: ['2'] }
  expect(replayRoute('first', '1', [submit, cancel, fill, fill, second, finish])).toMatchObject({
    state: 'closed',
    remaining: '0',
    duplicates: 1,
    reordered: 1,
  })
  for (const bad of [
    [submit, cancel],
    [submit, fill, { ...fill, qty: '0.6' }],
    [submit, fill, { ...second, seq: 3 }],
    [submit, fill, cancel, second, { ...finish, qty: '0.7' }],
    [submit, fill, cancel, second, { ...finish, orders: ['1'] }],
  ])
    expect(replayRoute('first', '1', bad)).toBeNull()
})

it('隔离盘演练第二跳拒单时第一跳的现金、持仓、费用和深度一起回滚，随后同一账户能重新成交', async () => {
  const t = await setup()
  const buy = await t.quote()
  expect(await t.cmd('order.routeFill', { quote: buy.id })).toMatchObject({ ok: true })
  const before = await snapshot(t.ui)
  // 工作台在整个拒单和重试过程中持续订阅增量；重新订阅全量会掩盖游标越过回滚记录。
  const watch = t.ui.watch('ledger.watch')
  const synced = () => watch.items.filter((item) => (item as { type: string }).type === 'synced').length
  await watch.until(() => synced() === 1)
  const initial = watch.items.length
  const input = { side: 'sell', qty: '0.2', convertTo: 'SIM4USDT.SIM' }
  const failed = await t.quote(input)
  expect(await t.cmd('order.routeFill', { quote: failed.id, action: 'failConversion' })).toMatchObject({
    ok: false,
    code: 'venue',
  })
  const after = await snapshot(t.ui)
  expect(after.orders).toEqual(before.orders)
  expect(after.trades).toEqual(before.trades)
  expect(watch.items).toHaveLength(initial)
  const retry = await t.quote(input)
  expect(retry.conversion?.balances).toEqual(failed.conversion?.balances)
  expect(retry.legs).toEqual(failed.legs)
  for (const balance of retry.conversion!.balances!) {
    expect(dec(balance.spent).plus(balance.remainder).toFixed()).toBe(balance.proceeds)
    expect(dec(balance.remainder).gte(0)).toBe(true)
  }
  const result = (await t.cmd('order.routeFill', { quote: retry.id })) as TradingResult
  if (!result.ok || !result.ids) throw Error('missing conversion receipts')
  await watch.until(() => synced() > 1)
  const delta = watch.items.slice(initial) as { type: string; kind?: string; record?: { orderId: string } }[]
  const ids = delta.filter((item) => item.kind === 'trades').map((item) => item.record!.orderId)
  expect(ids).toHaveLength(retry.legs.length + retry.conversion!.legs.length)
  expect(ids.sort()).toEqual([...result.ids].sort())
  watch.close()
})

it('同个纸盘的普通委托与调拨不能重复动用报价预占的现金和持仓，释放后恢复', async () => {
  const t = await setup()
  const venues = [t.venues[0]!]
  const { account, instrument } = venues[0]!
  const buy = await t.quote({ venues, qty: '1' })
  const price = dec('100000').minus(dec(buy.total).div(2)).div('1.001').toFixed(0)
  const check = (side: 'buy' | 'sell') =>
    t.ui.request('order.check', { request: { account, instrument, type: 'limit', side, price, qty: '1' } })
  const transfer = () =>
    t.cmd('account.paper.transfer', {
      from: account,
      to: t.venues[1]!.account,
      currency: 'USDT',
      step: { kind: 'check', amount: price },
    })
  expect(await check('buy')).toMatchObject({ ok: false, code: 'margin' })
  expect(await transfer()).toMatchObject({ ok: false, code: 'margin' })
  expect(await t.cmd('order.routeFill', { quote: buy.id, action: 'release' })).toMatchObject({ ok: true })
  expect(await check('buy')).toMatchObject({ ok: true })
  expect(await transfer()).toMatchObject({ ok: true })
  const again = await t.quote({ venues, qty: '1' })
  expect(await t.cmd('order.routeFill', { quote: again.id })).toMatchObject({ ok: true })
  const sell = await t.quote({ venues, side: 'sell', qty: '1' })
  expect(sell.qty).toBe('1')
  expect(await check('sell')).toMatchObject({ ok: false, code: 'position' })
  expect(await t.cmd('order.routeFill', { quote: sell.id, action: 'release' })).toMatchObject({ ok: true })
  expect(await check('sell')).toMatchObject({ ok: true })
})
