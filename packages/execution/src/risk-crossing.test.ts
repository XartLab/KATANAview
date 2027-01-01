// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort, utcClock, type Order, type Intent, type Side } from '@katanaview/ledger'
import { T0, why } from '@katanaview/ledger/testing'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort, createVenueSpy, rawPrint } from './test-port.ts'
import type { GatewayResult, OrderRequest } from './types.ts'
import type { LimitKind } from './risk/types.ts'

const A = 'A-PERP@t'
const B = 'B-PERP@t'
const engine = { instance: 'trend', state: 'running', limits: { maxOrderNotional: '1000' } }

function idOf(result: GatewayResult) {
  if (!result.ok || !result.id) throw new Error(JSON.stringify(result))
  return result.id
}

async function setup(held = 0, supportsReduction = true) {
  let time = T0 + 1000
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => time })
  await ledger.ready
  const memory = new Map<string, string>()
  const fake = createFakeReplayPort()
  const spy = createVenueSpy()
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: fake.port,
    specFor: (ref) => ({
      ref,
      kind: 'linear',
      base: ref === A ? 'A' : 'B',
      quote: 'USDT',
      tickSize: '1',
      contractSize: '1',
      qtyStep: '0',
    }),
    clock: utcClock,
    wallNow: () => time,
    riskPollMs: 0,
    decorateVenue: (venue) => spy.decorate(supportsReduction ? venue : { ...venue, reduceOnly: false }),
  })
  fake.start(1, time)
  const account = idOf(
    gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: A, initialCash: '100000' }),
  )
  const feed = (price: number, amount = 100) => fake.feed(A, [rawPrint(++time, price, amount)])
  const limit = (side: Side, qty: number, price: number, instrument = A): OrderRequest => ({
    account,
    instrument,
    side,
    type: 'limit',
    qty: String(qty),
    price: String(price),
  })
  const set = (kind: LimitKind, value: number) => {
    const result = gateway.risk.action({
      type: 'limit.set',
      limit: { kind, accountId: account, value: String(value), action: 'reduceOnly', lossThreshold: null },
      confirmed: true,
    })
    if (!result.ok) throw new Error(why(result))
  }
  const position = () => gateway.positions(account)[0]?.qty
  const live = () =>
    (ledger.queryAll({ kind: 'orders' }) as Order[]).filter((o) => o.state === 'working' || o.state === 'partial')
  feed(100)
  if (held) {
    idOf(
      gateway.place(
        { account, instrument: A, side: held > 0 ? 'buy' : 'sell', type: 'market', qty: String(Math.abs(held)) },
        'ui',
      ),
    )
    feed(100)
    expect(position()).toBe(String(held))
  }
  const batch = (...prices: number[]) =>
    fake.feed(
      A,
      prices.map((price) => rawPrint(++time, price, 100)),
    )
  return { gateway, ledger, spy, account, feed, batch, limit, set, position, live }
}

describe('01 交易锁', () => {
  it.each([
    {
      by: 'ui',
      path: '止损先成交',
      ticks: [
        [89, 100],
        [121, 100],
      ],
    },
    {
      by: 'engine',
      path: '止盈先成交',
      ticks: [
        [111, 100],
        [121, 100],
      ],
    },
    {
      by: 'ui',
      path: '限价部分成交后止损',
      ticks: [
        [121, 1],
        [89, 100],
        [121, 100],
      ],
    },
    {
      by: 'engine',
      path: '止损部分成交后限价',
      ticks: [
        [89, 1],
        [121, 100],
      ],
    },
    {
      by: 'ui',
      path: '限价先成交',
      ticks: [
        [121, 100],
        [89, 100],
      ],
    },
  ] as const)('$by $path 不反手', async ({ by, ticks }) => {
    const { gateway, ledger, account, spy, feed, limit, position, live } = await setup(2)
    expect(
      gateway.setProtection(account, A, { stopLoss: '90', ...(ticks[0][0] === 111 ? { takeProfit: '110' } : {}) }, 'ui')
        .ok,
    ).toBe(true)
    gateway.setLocked(true)
    const id = idOf(gateway.place(limit('sell', 2, 120), by, engine))
    for (const [price, amount] of ticks) {
      feed(price, amount)
      expect(Number(position())).toBeGreaterThanOrEqual(0)
    }
    expect(position()).toBe('0')
    expect(live()).toHaveLength(0)
    if (ticks[0][0] !== 121 && ticks[0][1] === 100) expect(ledger.orderById(id)?.state).toBe('canceled')
    expect(spy.calls.submit.find((o) => o.id === id)?.reduceOnly).toBe(true)
    const intentId = ledger.orderById(id)?.intentId
    expect((ledger.queryAll({ kind: 'intents' }) as Intent[]).find((i) => i.id === intentId)?.request.reduceOnly).toBe(
      true,
    )
  })

  it('场所不保证只减仓就不挂单，仍可平仓', async () => {
    const { gateway, account, limit } = await setup(2, false)
    gateway.setLocked(true)
    const request = limit('sell', 2, 120)
    expect(gateway.check(request).ok).toBe(false)
    expect(gateway.place(request, 'ui').ok).toBe(false)
    expect(gateway.close(account, A, 'ui').ok).toBe(true)
  })
})

describe('02 日亏只许减仓', () => {
  for (const path of ['新单', '改单', '原有挂单'] as const) {
    it.each([8, 10, 11])(path + ' 卖 %i 不越过零仓位', async (qty) => {
      const { gateway, account, feed, set, limit, position, live } = await setup(10)
      set('dailyLoss', 50)
      const sell = (n: number) => gateway.place(limit('sell', n, 120), 'ui')
      if (path === '原有挂单') idOf(sell(qty))
      feed(94)
      gateway.risk.sync(account)
      expect(gateway.risk.view(account)?.lock?.mode).toBe('reduceOnly')
      const result =
        path === '改单' ? gateway.amend(idOf(sell(8)), { qty: String(qty) }, 'ui') : path === '新单' ? sell(qty) : null
      if (result) expect(result.ok).toBe(qty <= 10)
      expect(live().reduce((total, o) => total + Number(o.qty) - Number(o.filledQty), 0)).toBeLessThanOrEqual(10)
      feed(121)
      expect(position()).toBe(String(qty <= 10 ? 10 - qty : path === '改单' ? 2 : 10))
    })
  }
  it('越限前的卖单部分成交后，改单按余量和其他卖单共用可平量', async () => {
    const { gateway, account, limit, set, feed, position } = await setup(10)
    set('dailyLoss', 50)
    const id = idOf(gateway.place(limit('sell', 6, 110), 'ui'))
    idOf(gateway.place(limit('sell', 3, 120), 'ui'))
    feed(111, 2)
    expect(position()).toBe('8')
    feed(89)
    gateway.risk.sync(account)
    expect(gateway.risk.view(account)?.lock?.mode).toBe('reduceOnly')
    expect(gateway.amend(id, { qty: '7' }, 'ui')).toMatchObject({ ok: true })
    expect(gateway.amend(id, { qty: '8' }, 'ui')).toMatchObject({ ok: false, code: 'risk' })
    feed(121)
    expect(position()).toBe('0')
  })
  it.each([1, -1])('多张旧单共用可平量，保留能减的挂单，方向 %i', async (sign) => {
    const { gateway, account, feed, set, limit, position, live } = await setup(10 * sign)
    set('dailyLoss', 50)
    for (const n of [6, 5, 4]) idOf(gateway.place(limit(sign === 1 ? 'sell' : 'buy', n, 100 + sign * (10 + n)), 'ui'))
    feed(100 - sign * 6)
    gateway.risk.sync(account)
    expect(
      live()
        .map((o) => o.qty)
        .sort(),
    ).toEqual(['4', '6'])
    feed(100 + sign * 20)
    expect(position()).toBe('0')
  })
  it.each(['原有挂单', '新单'])('%s 与止损在同批行情成交时不反手', async (path) => {
    const { gateway, account, feed, batch, set, limit, position } = await setup(10)
    set('dailyLoss', 50)
    expect(gateway.setProtection(account, A, { stopLoss: '90' }, 'ui').ok).toBe(true)
    const sell = () => idOf(gateway.place(limit('sell', 8, 120), 'ui'))
    if (path === '原有挂单') sell()
    feed(94)
    gateway.risk.sync(account)
    if (path === '新单') sell()
    batch(89, 121)
    expect(position()).toBe('0')
  })
})

describe('限额收紧后，原单仍能降低风险', () => {
  it.each([{ qty: '7' }, { price: '90' }])('总敞口上限降到 500，买 10 @ 100 改为 %j', async (patch) => {
    const { gateway, limit, set, ledger } = await setup()
    const order = limit('buy', 10, 100)
    const id = idOf(gateway.place(order, 'ui'))
    set('grossExposure', 500)
    expect(gateway.check({ ...order, ...patch })).toMatchObject({ ok: false, code: 'risk' })
    expect(gateway.amend(id, patch, 'ui')).toMatchObject({ ok: true })
    expect(ledger.orderById(id)).toMatchObject(patch)
  })

  it('今日开仓笔数已超限，挂单仍能减半', async () => {
    const { gateway, account, limit, set, ledger } = await setup(1)
    const id = idOf(gateway.place(limit('buy', 10, 100), 'ui'))
    set('maxTrades', 1)
    expect(gateway.risk.view(account)?.evaluation.tradeCount).toBe(2)
    expect(gateway.amend(id, { qty: '5' }, 'ui')).toMatchObject({ ok: true })
    expect(ledger.orderById(id)?.qty).toBe('5')
  })

  it('策略单笔名义上限从 2000 降到 1000，买 20 @ 90 仍能缩到 15', async () => {
    const { gateway, limit, ledger } = await setup()
    const before = { ...engine, limits: { maxOrderNotional: '2000' } }
    const id = idOf(gateway.place(limit('buy', 20, 90), 'engine', before))
    expect(gateway.amend(id, { qty: '15' }, 'engine', engine)).toMatchObject({ ok: true })
    expect(ledger.orderById(id)?.qty).toBe('15')
    expect(gateway.amend(id, { qty: '16' }, 'engine', engine)).toMatchObject({ ok: false, code: 'budget' })
  })
})

it('随机下单、成交、调限额和改单后，限额不拦降风险改单，日亏不撤可能护仓的条件单', async () => {
  const step = fc.record({
    op: fc.constantFrom('place', 'fill', 'limit', 'amend'),
    n: fc.integer({ min: 1, max: 10 }),
    price: fc.integer({ min: 80, max: 120 }),
  })
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(1, -1),
      fc.constantFrom('ui', 'engine'),
      fc.constantFrom('stop', 'stop_limit'),
      fc.integer({ min: 25, max: 45 }),
      fc.array(step, { minLength: 5, maxLength: 20 }),
      async (sign, by, type, loss, steps) => {
        const { gateway, account, limit, set, feed, live, position, spy } = await setup(sign)
        const side = sign > 0 ? 'buy' : 'sell'
        const stopPrice = String(100 - sign * 50)
        // 持仓只往同一方向增加，反向的条件单始终可能护仓。触发价在整段成交价之外。
        const stop = idOf(
          gateway.place(
            {
              account,
              instrument: A,
              side: sign > 0 ? 'sell' : 'buy',
              type,
              qty: '8',
              stopPrice,
              ...(type === 'stop_limit' ? { price: stopPrice } : {}),
            },
            'engine',
            { ...engine, limits: null },
          ),
        )
        idOf(gateway.place(limit(side, 10, 100), by, engine))
        feed(100 - sign, 1)
        expect(live().some((order) => order.state === 'partial')).toBe(true)
        for (const { op, n, price } of steps) {
          if (op === 'fill') feed(price, n)
          if (op === 'limit') {
            const kind = n % 2 ? 'grossExposure' : 'maxTrades'
            const value = n % 2 ? n * 100 : n / 2
            const current = gateway.risk.view(account)?.limits.find((item) => item.kind === kind)
            if (!current || value < Number(current.value)) set(kind, value)
          }
          if (op === 'place') {
            const result = gateway.place(limit(side, n, price), by, engine)
            if (!result.ok) expect(['risk', 'budget']).toContain(result.code)
          }
          if (op !== 'amend') continue
          const entries = live().filter((order) => order.side === side)
          if (!entries.length) continue
          const order = entries[n % entries.length]!
          const filled = Number(order.filledQty)
          const left = Number(order.qty) - filled
          const next = Math.min(n, left)
          const patch = {
            qty: String(filled + next),
            price: String(Math.min(price, Math.floor((left * Number(order.price)) / next))),
          }
          expect(gateway.amend(order.id, patch, by, engine)).toMatchObject({ ok: true })
        }
        feed(100 - sign * loss, 1)
        expect(Number(position()) * sign).toBeGreaterThan(0)
        expect(live().some((order) => order.id === stop)).toBe(true)
        set('dailyLoss', 1)
        gateway.risk.sync(account)
        expect(gateway.risk.view(account)?.lock?.mode).toBe('reduceOnly')
        expect(spy.calls.cancel).not.toContain(stop)
        expect(live().some((order) => order.id === stop)).toBe(true)
        feed(Number(stopPrice))
        expect(Number(position()) * sign).toBeGreaterThanOrEqual(0)
      },
    ),
    { seed: 3801 },
  )
})

describe('05 改单和等价新单同判', () => {
  for (const by of ['engine', 'ui'] as const) {
    it(by + ' 部分成交后改单只替换未成交量', async () => {
      const { gateway, limit, set, feed, position } = await setup()
      if (by === 'ui') set('grossExposure', 1000)
      const id = idOf(gateway.place(limit('buy', 8, 100), by, engine))
      feed(99, 2)
      expect(position()).toBe('2')
      expect(gateway.amend(id, { price: '130' }, by, engine)).toMatchObject({ ok: true })
      expect(gateway.amend(id, { price: '150' }, by, engine)).toMatchObject({ ok: by === 'engine' })
      expect(gateway.amend(id, { price: '170' }, by, engine)).toMatchObject({ ok: false })
    })
    it.each([
      { price: '130' },
      { qty: '12' },
      { price: '120', qty: '9' },
      { qty: '7', price: '150' },
      { qty: '10', price: '100' },
    ])(by + ' %j', async (patch) => {
      const { gateway, set, limit, ledger } = await setup()
      if (by === 'ui') set('grossExposure', 1000)
      const order = limit('buy', 8, 100)
      const id = idOf(gateway.place(order, by, engine))
      const amended = gateway.amend(id, patch, by, engine)
      if (!amended.ok) expect(ledger.orderById(id)).toMatchObject({ price: '100', qty: '8' })
      expect(gateway.cancel(id, by, engine).ok).toBe(true)
      const placed = gateway.place({ ...order, ...patch }, by, engine)
      expect(placed.ok).toBe(Number(patch.price ?? 100) * Number(patch.qty ?? 8) <= 1000)
      expect(amended.ok).toBe(placed.ok)
      if (!placed.ok) expect(amended).toMatchObject({ code: placed.code })
    })
  }
})

describe('06 在途挂单按最坏成交子集计入总敞口', () => {
  it('部分成交后只计剩余量，买卖各自到上限仍放行', async () => {
    const { gateway, set, limit, feed, position } = await setup()
    set('grossExposure', 1000)
    idOf(gateway.place(limit('buy', 6, 100), 'ui'))
    feed(99, 2)
    expect(position()).toBe('2')
    idOf(gateway.place(limit('buy', 4, 100), 'ui'))
    idOf(gateway.place(limit('sell', 8, 120), 'ui'))
    expect(gateway.place(limit('buy', 1, 100), 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })
  it.each([
    {
      name: '反向',
      held: 0,
      orders: [
        [A, -5, 120],
        [A, 12, 90],
      ],
    },
    {
      name: '跨品种',
      held: 0,
      orders: [
        [A, 6, 100],
        [B, 6, 100],
      ],
    },
    {
      name: '不同价格',
      held: 0,
      orders: [
        [A, 6, 100],
        [A, 5, 90],
      ],
    },
    {
      name: '已有仓位',
      held: 2,
      orders: [
        [A, -1, 120],
        [B, 4, 100],
        [A, 5, 90],
      ],
    },
  ] as const)('$name 不低于任意子集', async ({ held, orders }) => {
    const { gateway, limit, set } = await setup(held)
    set('grossExposure', 1000)
    const results = orders.map(([ref, qty, price]) =>
      gateway.place(limit(qty > 0 ? 'buy' : 'sell', Math.abs(qty), price, ref), 'ui'),
    )
    for (const result of results.slice(0, -1)) idOf(result)
    const last = results.at(-1)!
    expect(last).toMatchObject({ ok: false, code: 'risk' })
    if (last.ok) return
    const reason = last.message.values?.message
    if (typeof reason !== 'object') throw new Error(why(last))
    const estimate = Number(reason.values?.after)
    for (let mask = 0; mask < 2 ** orders.length; mask++) {
      const amounts = new Map<string, number>([[A, held * 100]])
      orders.forEach(([ref, qty, price], index) => {
        if (mask & (1 << index)) amounts.set(ref, (amounts.get(ref) ?? 0) + qty * price)
      })
      expect(estimate).toBeGreaterThanOrEqual([...amounts.values()].reduce((sum, v) => sum + Math.abs(v), 0))
    }
  })
})

describe('09 开仓笔数', () => {
  it('未计数的减仓单改成反手需要新的开仓额度', async () => {
    const { gateway, limit, set } = await setup(2)
    set('maxTrades', 1)
    const id = idOf(gateway.place(limit('sell', 1, 120), 'ui'))
    expect(gateway.amend(id, { qty: '2' }, 'ui')).toMatchObject({ ok: true })
    expect(gateway.amend(id, { qty: '3' }, 'ui')).toMatchObject({ ok: false, code: 'risk' })
  })
  it('同一委托改量、改价、部分成交再改量始终只算一笔', async () => {
    const { gateway, account, set, limit, feed, ledger } = await setup()
    set('maxTrades', 1)
    const id = idOf(gateway.place(limit('buy', 1, 90), 'ui'))
    const count = () => gateway.risk.view(account)?.evaluation.tradeCount
    expect(count()).toBe(1)
    for (const patch of [{ qty: '2' }, { price: '91' }, { qty: '3' }]) {
      expect(gateway.amend(id, patch, 'ui')).toMatchObject({ ok: true })
      expect(count()).toBe(1)
      if (patch.price) {
        feed(89, 1)
        expect(ledger.orderById(id)).toMatchObject({ state: 'partial', filledQty: '1' })
        expect(count()).toBe(1)
      }
    }
    expect(gateway.place(limit('buy', 1, 85), 'ui')).toMatchObject({ ok: false, code: 'risk' })
    expect(count()).toBe(1)
  })
})
