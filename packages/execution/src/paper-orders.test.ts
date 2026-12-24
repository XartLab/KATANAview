// SPDX-License-Identifier: AGPL-3.0-only
// 模拟盘订单口径（#3044）：金样例逐位对上 TSP，性质测试守住不管什么行情都该成立的事。
// paper-orders.golden.json 由 scripts/tsp/paper-orders-golden.py 直接调用 tick-stock-panel（MIT，提交 e86be45）paper.py 的原函数跑出
// （create_order、settle_day、buy_fee、sell_fee、qty_from_amount、tick_price；行情读取换成场景里给的数，见脚本头）。
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  buyCashNeed,
  checkPaperRates,
  D,
  dec,
  qtyFromAmount,
  slipPrice,
  type Dec,
  type PaperRates,
} from '@katanaview/ledger'
import golden from './paper-orders.golden.json'
import { auctionOutcome, PAPER_MAX_DEFERRALS } from './paper-orders.ts'

const RATES = golden._rates as Omit<PaperRates, 'slippageBps'>
const at = (bps: string): PaperRates => ({ ...RATES, slippageBps: bps })
// TSP 把费用舍入到分（round(…, 2)）；我们记不舍入的值，比对时舍到分
const cents = (value: Dec) => value.toFixed(2, D.ROUND_HALF_UP)
const LOT = dec('100')

describe('金样例：TSP paper.py', () => {
  it('费用：佣金含每笔最低 5 元，卖出加印花税（buy_fee / sell_fee）', () => {
    for (const row of golden.fees) {
      const notional = dec(row.qty).times(dec(row.price))
      const buy = buyCashNeed(dec(row.qty), dec(row.price), at('0'))
      expect(cents(buy.fees), `${row.qty} × ${row.price} 买`).toBe(row.buy)
      const sell = auctionOutcome(
        { side: 'sell', qty: dec(row.qty), deferrals: 0 },
        { raw: dec(row.price), limits: null, tick: dec('0') },
        { rates: at('0'), cash: null },
      )
      expect(sell.kind).toBe('fill')
      if (sell.kind === 'fill')
        expect(cents(sell.fees), `${row.qty} × ${row.price} 卖，成交额 ${notional.toFixed()}`).toBe(row.sell)
    }
  })

  it('按金额折股数：金额 ÷ 参考价，向下取整到 100 股（qty_from_amount）', () => {
    for (const row of golden.amounts)
      expect(qtyFromAmount(dec(row.amount), dec(row.ref), LOT).toFixed(), `${row.amount} / ${row.ref}`).toBe(row.qty)
  })

  it('买入资金预检：数量 × 参考价 ×（1 + 滑点）+ 佣金 ≤ 现金（create_order）', () => {
    for (const row of golden.prechecks) {
      const { need } = buyCashNeed(dec(row.qty), dec(row.ref), at(row.bps))
      expect(need.lte(dec(row.cash)), `${row.qty} × ${row.ref}、${row.bps} bps、现金 ${row.cash}`).toBe(row.ok)
    }
  })

  it('滑点按最小价位 ROUND_HALF_UP 取整（ETF 是 TSP 的 tick_price，股票同一公式取 0.01）', () => {
    for (const row of golden.slippage) {
      const { price } = slipPrice({
        raw: dec(row.raw),
        side: row.side as 'buy' | 'sell',
        bps: dec(row.bps),
        tick: dec(row.tick),
        limits: null,
      })
      expect(price.toFixed(row.tick === '0.01' ? 2 : 3), `${row.side} ${row.raw} ${row.bps} bps`).toBe(row.price)
    }
  })

  // 逐日回放 settle_day 的场景：每张单每天的状态（成交 / 挂着 / 过期）、顺延次数、成交价与费用都要对上。
  // 滑点 0（TSP 股票滑点不按价位取整，跟我们的口径不同，滑点另由上一条比对）。
  for (const scenario of golden.scenarios)
    it(`集合竞价单：${scenario.name}`, () => {
      type Live = { side: 'buy' | 'sell'; qty: Dec; deferrals: number; kind: 'open' | 'close'; done: boolean }
      const live = new Map<string, Live>()
      for (const day of scenario.days) {
        type State = { status: string; postponed: number; price?: string; fee?: string }
        for (const [key, state] of Object.entries(day.orders as Record<string, State>)) {
          const spec = (scenario.orders as Record<string, { side: string; qty: string; type: string }>)[key]!
          if (!live.has(key))
            live.set(key, {
              side: spec.side as 'buy' | 'sell',
              qty: dec(spec.qty),
              deferrals: 0,
              kind: spec.type === 'close' ? 'close' : 'open',
              done: false,
            })
          const order = live.get(key)!
          if (order.done) {
            expect(state.status).not.toBe('pending')
            continue
          }
          const raw = dec(order.kind === 'open' ? day.open : day.close)
          const outcome = auctionOutcome(
            { side: order.side, qty: order.qty, deferrals: order.deferrals },
            { raw, limits: { up: dec(day.limits.up), down: dec(day.limits.down) }, tick: dec('0.01') },
            { rates: at('0'), cash: dec(day.cashBefore) },
          )
          const where = `${day.day} ${key}`
          if (outcome.kind === 'fill') {
            expect(state.status, where).toBe('filled')
            expect(outcome.price.toFixed(2), where).toBe(state.price)
            expect(cents(outcome.fees), where).toBe(state.fee)
            order.done = true
          } else if (outcome.kind === 'defer') {
            expect(state.status, where).toBe('pending')
            expect(outcome.deferrals, where).toBe(state.postponed)
            order.deferrals = outcome.deferrals
            // TSP 的 _queue_or_expire：收盘单顺延以后转成次日开盘单
            order.kind = 'open'
          } else {
            expect(state.status, where).toBe('expired')
            order.done = true
          }
        }
      }
    })
})

describe('费率上下限（TSP update_settings）', () => {
  it('在范围里的通过并规范化，越界的点名哪一项', () => {
    expect(checkPaperRates({ commissionRate: '0.00030', slippageBps: '5' })).toEqual({
      ok: true,
      rates: { commissionRate: '0.0003', slippageBps: '5' },
    })
    const over = checkPaperRates({ slippageBps: '201' })
    expect(over.ok).toBe(false)
    if (!over.ok) expect(over.field).toBe('slippageBps')
    expect(checkPaperRates({ stampRate: '0.051' }).ok).toBe(false)
    expect(checkPaperRates({ commissionRate: '-0.0001' }).ok).toBe(false)
    expect(checkPaperRates({ transferRate: 'abc' }).ok).toBe(false)
    expect(checkPaperRates({ commissionRate: '0.01', stampRate: '0.05', slippageBps: '200' }).ok).toBe(true)
  })
})

describe('滑点封顶', () => {
  it('买价不越过涨停价、卖价不低于跌停价；封掉的部分不算滑点', () => {
    const limits = { up: dec('11'), down: dec('9') }
    expect(slipPrice({ raw: dec('10.99'), side: 'buy', bps: dec('50'), tick: dec('0.01'), limits })).toEqual({
      price: dec('11'),
      slippage: dec('0.01'),
    })
    const sell = slipPrice({ raw: dec('9.01'), side: 'sell', bps: dec('200'), tick: dec('0.01'), limits })
    expect(sell.price.toFixed()).toBe('9')
  })
})

// ---- 性质测试 ----

/** 一只 A 股的一天：前收、涨跌幅（主板 10%、创业板科创板 20%），开盘与收盘都在涨跌停价之内（含一字板）。 */
const day = fc
  .record({
    prevCents: fc.integer({ min: 100, max: 50_000 }),
    percent: fc.constantFrom(10, 20),
    // 一半落在涨跌停价附近（滑点最容易越界的地方）
    at: fc.oneof(
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: 0.97, max: 1, noNaN: true }),
      fc.double({ min: 0, max: 0.03, noNaN: true }),
    ),
    seal: fc.constantFrom('none', 'none', 'none', 'up', 'down'),
  })
  .map(({ prevCents, percent, at: where, seal }) => {
    const prev = prevCents
    const up = Math.round((prev * (100 + percent)) / 100)
    const down = Math.round((prev * (100 - percent)) / 100)
    const cents = seal === 'up' ? up : seal === 'down' ? down : Math.round(down + (up - down) * where)
    const toDec = (value: number) => dec((value / 100).toFixed(2))
    return { raw: toDec(cents), limits: { up: toDec(up), down: toDec(down) } }
  })

const order = fc.record({
  side: fc.constantFrom<'buy' | 'sell'>('buy', 'sell'),
  lots: fc.integer({ min: 1, max: 500 }),
  deferrals: fc.integer({ min: 0, max: PAPER_MAX_DEFERRALS }),
})

const rates = fc
  .record({
    commission: fc.integer({ min: 0, max: 100 }),
    min: fc.integer({ min: 0, max: 20 }),
    bps: fc.integer({ min: 0, max: 200 }),
  })
  .map(({ commission, min, bps }) => ({
    commissionRate: (commission / 10_000).toFixed(4),
    commissionMin: String(min),
    stampRate: '0.0005',
    transferRate: '0.00001',
    slippageBps: String(bps),
  }))

describe('性质：集合竞价单', () => {
  it('成交价永远在涨跌停价之内，是价位的整数倍，滑点不为负', () => {
    fc.assert(
      fc.property(day, order, rates, (market, input, account) => {
        const outcome = auctionOutcome(
          { side: input.side, qty: dec(String(input.lots * 100)), deferrals: input.deferrals },
          { ...market, tick: dec('0.01') },
          { rates: account, cash: null },
        )
        if (outcome.kind !== 'fill') return
        expect(outcome.price.gte(market.limits.down) && outcome.price.lte(market.limits.up)).toBe(true)
        expect(outcome.price.mod(dec('0.01')).isZero()).toBe(true)
        expect(outcome.slippage.gte(0)).toBe(true)
        // 滑点只往不利方向
        expect(input.side === 'buy' ? outcome.price.gte(outcome.raw) : outcome.price.lte(outcome.raw)).toBe(true)
      }),
    )
  })

  it('一字板的单不成交：买单遇涨停、卖单遇跌停只顺延或过期，顺延次数不超过上限', () => {
    fc.assert(
      fc.property(day, order, rates, (market, input, account) => {
        const outcome = auctionOutcome(
          { side: input.side, qty: dec(String(input.lots * 100)), deferrals: input.deferrals },
          { ...market, tick: dec('0.01') },
          { rates: account, cash: null },
        )
        const sealed = input.side === 'buy' ? market.raw.gte(market.limits.up) : market.raw.lte(market.limits.down)
        expect(outcome.kind === 'fill').toBe(!sealed)
        if (outcome.kind === 'defer') expect(outcome.deferrals).toBeLessThanOrEqual(PAPER_MAX_DEFERRALS)
      }),
    )
  })

  it('现金不为负：一串买单逐张撮合，成交的每一张都付得起，剩下的现金不小于 0', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(day, fc.integer({ min: 1, max: 300 })), { minLength: 1, maxLength: 20 }),
        rates,
        fc.integer({ min: 1_000, max: 2_000_000 }),
        (days, account, start) => {
          let cash = dec(String(start))
          for (const [market, lots] of days) {
            const outcome = auctionOutcome(
              { side: 'buy', qty: dec(String(lots * 100)), deferrals: 0 },
              { ...market, tick: dec('0.01') },
              { rates: account, cash },
            )
            if (outcome.kind === 'fill') cash = cash.minus(outcome.price.times(lots * 100)).minus(outcome.fees)
            expect(cash.gte(0)).toBe(true)
          }
        },
      ),
    )
  })

  it('按金额折的股数是 100 的整数倍，按参考价不超过金额', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000 }), fc.integer({ min: 1, max: 500_000 }), (yuan, refCents) => {
        const ref = dec((refCents / 100).toFixed(2))
        const qty = qtyFromAmount(dec(String(yuan)), ref, LOT)
        expect(qty.mod(LOT).isZero()).toBe(true)
        expect(qty.times(ref).lte(yuan)).toBe(true)
        // 再多一手就超
        expect(qty.plus(LOT).times(ref).gt(yuan)).toBe(true)
      }),
    )
  })
})
