// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { BTC, ETH, SPOT, setupPaper } from './test-paper.ts'

/** 断开前的旧价：照样估值、照样写已到强平线，只是不真的强平（强平在 paper-liquidation.test.ts）。 */
const STALE = { reference: true, oldTrades: true } as const
type Env = Awaited<ReturnType<typeof setupPaper>>
const open = (env: Env, ref: string, price: number) => {
  env.gateway.margin.estimate(env.request(ref, 'buy', '1')).catch(() => {})
  env.place(ref, 'buy', '0.001', '1')
  env.print(ref, price)
  env.gateway.cancelAll(env.account, undefined, 'ui')
}
const limitLoss = (env: Env, value: string) =>
  env.gateway.risk.action({
    type: 'limit.set',
    limit: { accountId: env.account, kind: 'dailyLoss', value, action: 'reduceOnly' },
    confirmed: true,
  } as never)

describe('风控拦单用的价', () => {
  it.each([
    ['多头，最新价更亏', 'buy', 990, 1000],
    ['多头，标记价更亏', 'buy', 1000, 990],
    ['空头，最新价更亏', 'sell', 1010, 1000],
    ['空头，标记价更亏', 'sell', 1000, 1010],
  ] as const)('%s：取亏得多的那个，日亏限额拦得住；平仓照收', async (_, side, last, mark) => {
    const env = await setupPaper('10000')
    open(env, BTC, 1000)
    env.place(BTC, side, '10')
    env.print(BTC, 1000)
    expect(limitLoss(env, '50')).toMatchObject({ ok: true })
    env.print(BTC, last, {}, { mark })
    expect(env.gateway.place(env.request(BTC, side, '1'), 'ui')).toMatchObject({ ok: false })
    expect(env.gateway.close(env.account, BTC, 'ui')).toMatchObject({ ok: true })
  })

  it('标记价作废（场所不再给）：估值和拦单都用最新成交价，不再用旧标记价', async () => {
    const env = await setupPaper('10000')
    open(env, BTC, 1000)
    env.place(BTC, 'buy', '10')
    env.print(BTC, 1000, {}, { mark: 1000 })
    limitLoss(env, '50')
    env.print(BTC, 990, {}, { reference: true })
    expect(env.margin(BTC)).toMatchObject({ mark: '990', markSource: 'last' })
    expect(env.gateway.place(env.request(BTC, 'buy', '1'), 'ui')).toMatchObject({ ok: false })
  })
})

describe('开仓能用多少钱', () => {
  it.each([true, false])(
    '标记价 1000、最新价 990，行情在走 %s：多 10 仓的可用按 990 算，超出的开仓单拒，平仓照收',
    async (up) => {
      const env = await setupPaper('1000')
      open(env, BTC, 1000)
      open(env, ETH, 1000)
      env.place(BTC, 'buy', '10')
      env.print(BTC, 1000, {}, { mark: 1000 })
      env.print(BTC, 990, {}, { mark: 1000 })
      env.feedUp(BTC, up)
      expect(Number(env.snapshot().available)).toBeCloseTo(395, 6)
      expect(env.gateway.place(env.request(ETH, 'buy', '9', '1000'), 'ui')).toMatchObject({ ok: false, code: 'margin' })
      expect(env.gateway.close(env.account, BTC, 'ui')).toMatchObject({ ok: true })
    },
  )

  it('断线期间可用不比断开那一刻多：随机仓位、随机价，标记价停了、成交还在走也一样', async () => {
    let seed = 23
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    let moved = 0
    for (let round = 0; round < 40; round += 1) {
      const env = await setupPaper('100000')
      open(env, BTC, 1000)
      env.place(BTC, random(2) ? 'buy' : 'sell', String(1 + random(30)))
      env.print(BTC, 1000, {}, { mark: 1000 })
      const last = 900 + random(200)
      const mark = 900 + random(200)
      env.print(BTC, last, {}, { mark })
      const before = Number(env.snapshot().available)
      env.feedUp(BTC, false)
      expect(Number(env.snapshot().available)).toBe(before)
      // 标记价先断：断开前那条作废、不再用来估值，算可用时还要看它
      env.print(BTC, last, {}, { oldMark: mark })
      expect(env.margin(BTC)).toMatchObject({ mark: String(last), markSource: 'last' })
      expect(Number(env.snapshot().available)).toBeLessThanOrEqual(before)
      if (Number(env.snapshot().equity) > before) moved += 1
    }
    expect(moved).toBeGreaterThan(5)
  })
})

describe('总敞口按标记价算', () => {
  const limitExposure = (env: Env, value: string) =>
    env.gateway.risk.action({
      type: 'limit.set',
      limit: { accountId: env.account, kind: 'grossExposure', value, action: 'reduceOnly' },
      confirmed: true,
    } as never)
  const held = async (side: 'buy' | 'sell', qty: string, last: number, mark: number) => {
    const env = await setupPaper('100000')
    open(env, BTC, 1000)
    open(env, ETH, 1000)
    env.place(BTC, side, qty)
    env.print(BTC, 1000, {}, { mark: 1000 })
    env.print(BTC, last, {}, { mark })
    env.print(ETH, 1000, {}, { mark: 1000 })
    return env
  }

  it.each([
    ['多头，最新价低：不漏拦', 'buy', 990, '10950', false],
    ['空头，最新价高：不误拦', 'sell', 1010, '11050', true],
  ] as const)('%s', async (_, side, last, limit, ok) => {
    const env = await held(side, '10', last, 1000)
    expect(limitExposure(env, limit)).toMatchObject({ ok: true })
    expect(env.gateway.place(env.request(ETH, 'buy', '1', '1000'), 'ui')).toMatchObject({ ok })
  })

  it('随机：收不收 = 按标记价直接算的总敞口超没超', async () => {
    let seed = 31
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    const count = { pass: 0, block: 0 }
    for (let round = 0; round < 50; round += 1) {
      const qty = 1 + random(20)
      const mark = 900 + random(200)
      const env = await held(random(2) ? 'buy' : 'sell', String(qty), 900 + random(200), mark)
      const total = qty * mark + 1000
      const limit = total + random(401) - 200
      expect(limitExposure(env, String(limit))).toMatchObject({ ok: true })
      const ok = total <= limit
      expect(env.gateway.place(env.request(ETH, 'buy', '1', '1000'), 'ui')).toMatchObject({ ok })
      count[ok ? 'pass' : 'block'] += 1
    }
    for (const value of Object.values(count)) expect(value).toBeGreaterThan(10)
  })
})

describe('提交、改价那一刻没有现在的价：是挂单', () => {
  const filled = (env: Env) => env.trades().at(-1)
  it('还没有任何价：第一笔 99，限价买 100 按 100 成交、收挂单费', async () => {
    const env = await setupPaper('10000')
    expect(env.gateway.place(env.request(BTC, 'buy', '1', '100'), 'ui')).toMatchObject({ ok: true })
    env.print(BTC, 99)
    expect(filled(env)).toMatchObject({ price: '100', liquidity: 'maker' })
  })

  it('断线时提交、断线时改价：重连后的第一笔不当吃单；断线前已经挂着的也一样，市价单照旧按第一笔成交', async () => {
    const env = await setupPaper('10000')
    open(env, BTC, 110)
    env.gateway.place(env.request(BTC, 'buy', '1', '100'), 'ui')
    const amended = env.gateway.place(env.request(BTC, 'buy', '1', '90'), 'ui')
    env.feedUp(BTC, false)
    env.gateway.place(env.request(BTC, 'buy', '1', '120'), 'ui')
    expect(env.gateway.amend(amended.ok ? amended.id! : '', { price: '115' }, 'ui')).toMatchObject({ ok: true })
    env.gateway.place(env.request(BTC, 'buy', '1'), 'ui')
    env.feedUp(BTC, true)
    env.print(BTC, 95)
    const fills = env.trades().filter((trade) => trade.instrument === BTC)
    const limits = fills.filter((trade) => trade.liquidity === 'maker').map((trade) => trade.price)
    expect(limits.sort()).toEqual(['100', '115', '120'])
    expect(fills.filter((trade) => trade.liquidity === 'taker').map((trade) => trade.price)).toEqual(['95'])
  })
})

describe('成交改了仓位', () => {
  it('快照马上推，不等下一个 100 毫秒', async () => {
    const env = await setupPaper('10000')
    open(env, BTC, 1000)
    env.place(BTC, 'buy', '10')
    env.print(BTC, 1000)
    const seen: string[] = []
    const stop = env.gateway.margin.watch(env.account, (view) => seen.push(view!.holdings[0]?.qty ?? '0'))
    env.place(BTC, 'sell', '20')
    env.print(BTC, 1000)
    await Promise.resolve()
    expect(seen.at(-1)).toBe('-10')
    stop()
  })
})

describe('保证金余量由快照给', () => {
  it('现货浮盈算进总权益，不算合约可抵押权益；已到强平线时余量不会是正的', async () => {
    const env = await setupPaper('10000', { rates: undefined })
    open(env, SPOT, 1000)
    open(env, BTC, 1000)
    env.place(SPOT, 'buy', '9')
    env.print(SPOT, 1000)
    env.place(BTC, 'buy', '15')
    env.print(BTC, 1000)
    env.print(SPOT, 1100)
    env.print(BTC, 938, {}, STALE)
    const view = env.snapshot()
    expect(view.reached).toBe(true)
    expect(Number(view.collateral)).toBeLessThan(100)
    expect(Number(view.equity)).toBeGreaterThan(9000)
    expect(Number(view.buffer)).toBeLessThan(0)
  })

  it('没有合约仓位是 100%；一份逐仓到线，账户别处再有钱也写已到', async () => {
    const env = await setupPaper('100000')
    open(env, BTC, 1000)
    expect(env.snapshot()).toMatchObject({ reached: false, buffer: '1' })
    env.gateway.setMarginMode(env.account, BTC, 'isolated', 'ui')
    env.place(BTC, 'buy', '10')
    env.print(BTC, 1000)
    env.print(BTC, 953, {}, STALE)
    expect(env.snapshot().reached).toBe(true)
    expect(Number(env.snapshot().buffer)).toBeLessThanOrEqual(0)
  })
})

describe('随机行情、随机仓位', () => {
  it('余量不大于 0 或亏光 ⇔ 已到强平线 ⇔ 有仓位到线；总权益 − 可抵押权益只差现货那部分', async () => {
    let seed = 11
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    const count = { reached: 0, safe: 0, spot: 0, isolated: 0 }
    for (let round = 0; round < 40; round += 1) {
      const env = await setupPaper('10000')
      for (const ref of [SPOT, BTC, ETH]) open(env, ref, 1000)
      if (random(2)) env.gateway.setMarginMode(env.account, ETH, 'isolated', 'ui')
      if (random(2)) env.place(SPOT, 'buy', String(1 + random(4)))
      env.place(BTC, random(2) ? 'buy' : 'sell', String(1 + random(60)))
      env.place(ETH, random(2) ? 'buy' : 'sell', String(1 + random(40)))
      for (const ref of [SPOT, BTC, ETH]) env.print(ref, 1000)
      for (let step = 0; step < 12; step += 1) {
        const ref = [SPOT, BTC, ETH][random(3)]!
        env.print(
          ref,
          850 + random(300),
          {},
          ref === SPOT ? {} : { ...STALE, mark: 850 + random(300), markStopped: true },
        )
        const view = env.snapshot()
        if (view.positions.length === 0) continue
        const rows = view.positions.filter((row) => row.liquidationReason === 'reached' || row.level === 'reached')
        expect(view.reached).toBe(rows.length > 0)
        expect(view.buffer === null || Number(view.buffer) <= 0).toBe(view.reached)
        const perp = view.holdings.filter((row) => row.ref !== SPOT)
        const pnl = perp.reduce((sum, row) => sum + Number(row.unrealized!.amount), 0)
        expect(Number(view.collateral)).toBeCloseTo(Number(view.marginFunds) + pnl, 6)
        count[view.reached ? 'reached' : 'safe'] += 1
        if (view.holdings.some((row) => row.ref === SPOT)) count.spot += 1
        if (view.positions.some((row) => row.mode === 'isolated')) count.isolated += 1
      }
    }
    for (const value of Object.values(count)) expect(value).toBeGreaterThan(20)
  }, 60_000)
})

describe('预估 = 同一行情下真下这一单', () => {
  const sameAsReal = async (env: Env, side: 'buy' | 'sell', qty: string, limit: number, next: number, book: object) => {
    const guess = await env.estimate(BTC, side, qty, String(limit))
    env.place(BTC, side, qty, String(limit))
    env.print(BTC, next, book)
    const real = env.snapshot()
    expect(guess.after.positions).toEqual(real.positions)
    const fees = env
      .trades()
      .at(-1)!
      .fees.map((fee) => Number(fee.amount))
    expect(guess.fees.map((fee) => Number(fee.amount))).toEqual(fees)
    return guess
  }

  it('限价买在卖一上、最新价在限价上面：吃单，手续费 5，强平价跟实单一样', async () => {
    const env = await setupPaper('1000')
    open(env, BTC, 1000)
    const book = { bid: 999, ask: 1000, mark: 1000 }
    env.print(BTC, 1001, book)
    const guess = await sameAsReal(env, 'buy', '10', 1000, 1000, book)
    expect(Number(guess.fees[0]!.amount)).toBe(5)
  })

  it('随机的买一卖一、最新价、限价', async () => {
    let seed = 5
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    const count = { inside: 0, quote: 0, rest: 0 }
    for (let round = 0; round < 60; round += 1) {
      const env = await setupPaper('100000')
      open(env, BTC, 1000)
      const bid = 990 + random(10)
      const ask = bid + 1 + random(5)
      const last = 988 + random(18)
      const limit = 988 + random(18)
      const side = random(2) === 0 ? 'buy' : 'sell'
      const book = { bid, ask, mark: 1000 }
      env.print(BTC, last, book)
      const fits = (price: number) => (side === 'buy' ? price <= limit : price >= limit)
      const quote = side === 'buy' ? ask : bid
      const kind = !fits(quote) ? 'rest' : fits(last) ? 'inside' : 'quote'
      count[kind] += 1
      const next = kind === 'inside' ? last : quote
      // 挂着的单等价走穿限价才成交（成交在限价上、收挂单费），那一刻标记价跟着到
      const through = side === 'buy' ? limit - 1 : limit + 1
      if (kind === 'rest') await sameAsReal(env, side, '2', limit, through, { mark: limit })
      else await sameAsReal(env, side, String(1 + random(5)), limit, next, book)
    }
    for (const value of Object.values(count)) expect(value).toBeGreaterThan(5)
  })
})
