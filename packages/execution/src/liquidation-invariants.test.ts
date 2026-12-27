// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec, type Dec, type Order } from '@katanaview/ledger'
import type { MaintenanceBracket } from './margin-rules.ts'
import { BTC, ETH, setupPaper } from './test-paper.ts'

// 平仓从余额里最多拿走多少（#3260）：不管是止损、手动还是强平平的，一份逐仓合计不超过它的保证金，全仓平光不欠钱。

type Env = Awaited<ReturnType<typeof setupPaper>>
const LEVERAGE = 20
const isLive = (order: Order) => order.state === 'working' || order.state === 'partial'
const forced = (env: Env) => env.orders().filter((order) => order.liquidation)
const balanceOf = (env: Env) => dec(env.ledger.derive().summary(env.account)!.balance!)
const netOf = (env: Env, ref: string) =>
  env.ledger
    .derive()
    .positions(env.account)
    .find((row) => row.instrument === ref)?.qty ?? '0'

/** 从成交逐笔重算（先进先出）：账目守恒；这个品种平掉的每一段拿走的钱累计不超过放出来的保证金。返回最多拿走了保证金的几成。 */
function audit(env: Env, cash: string, isolated: readonly string[]) {
  let realized = dec('0')
  let fees = dec('0')
  let worst = 0
  for (const ref of [BTC, ETH]) {
    let taken = dec('0')
    let released = dec('0')
    const lots: { qty: Dec; price: Dec }[] = []
    const rows = env.trades().filter((trade) => trade.instrument === ref)
    for (const trade of rows.sort((a, b) => a.time - b.time || a.seq - b.seq)) {
      const paid = trade.fees.reduce((sum, fee) => sum.plus(fee.amount), dec('0'))
      fees = fees.plus(paid)
      const size = dec(trade.qty)
      let left: Dec = trade.side === 'buy' ? size : size.negated()
      while (lots[0] && lots[0].qty.times(left).lt(0)) {
        const lot = lots[0]
        const closed: Dec = left.abs().lt(lot.qty.abs()) ? left.negated() : lot.qty
        const pnl = dec(trade.price).minus(lot.price).times(closed)
        realized = realized.plus(pnl)
        taken = taken.minus(pnl).plus(paid.times(closed.abs()).div(size))
        released = released.plus(lot.price.times(closed.abs()).div(LEVERAGE))
        lot.qty = lot.qty.minus(closed)
        left = left.plus(closed)
        if (lot.qty.isZero()) lots.shift()
      }
      if (isolated.includes(ref)) {
        expect(taken.minus(released).toNumber()).toBeLessThanOrEqual(1e-6)
        if (released.gt(0)) worst = Math.max(worst, taken.div(released).toNumber())
      }
      if (!left.isZero()) lots.push({ qty: left, price: dec(trade.price) })
    }
  }
  expect(balanceOf(env).toNumber()).toBeCloseTo(dec(cash).plus(realized).minus(fees).toNumber(), 5)
  return worst
}

async function open(
  side: 'buy' | 'sell',
  options: { cash?: string; qty?: string; mode?: 'cross' | 'isolated'; brackets?: readonly MaintenanceBracket[] } = {},
) {
  const env = await setupPaper(options.cash ?? '1000', {}, options.brackets)
  env.gateway.setMarginMode(env.account, BTC, options.mode ?? 'isolated', 'ui')
  env.place(BTC, side, options.qty ?? '19')
  env.print(BTC, 1000)
  return env
}
/** 四档：第 1 档到 2 万，第 2 档到 4 万，第 3 档到 8 万，再往上不封顶；速算额让分界处连续。 */
const TIERS: MaintenanceBracket[] = [
  { upTo: '20000', rate: '0.004', cum: '0' },
  { upTo: '40000', rate: '0.005', cum: '20' },
  { upTo: '80000', rate: '0.006', cum: '60' },
  { upTo: null, rate: '0.01', cum: '380' },
]

describe('一份逐仓拿走的钱不超过它的保证金', () => {
  it.each([
    ['标记价、成交价一起跳到 950.1', 950.1, undefined],
    ['标记价 951、成交价 945', 945, 951],
    ['跳到 800', 800, undefined],
  ])('止损 980，%s：止损成交就会穿破产价，按强平处理', async (_, price, mark) => {
    const env = await open('buy')
    env.gateway.setProtection(env.account, BTC, { stopLoss: '980' }, 'ui')
    env.print(BTC, price, {}, mark ? { mark } : {})
    expect(netOf(env, BTC)).toBe('0')
    expect(forced(env)).toHaveLength(1)
    expect(env.orders().filter(isLive)).toEqual([])
    expect(balanceOf(env).toNumber()).toBeGreaterThanOrEqual(40.5)
    audit(env, '1000', [BTC])
  })

  it('止损正常先到：照常按止损成交，不改成强平', async () => {
    const env = await open('buy')
    env.gateway.setProtection(env.account, BTC, { stopLoss: '980' }, 'ui')
    env.print(BTC, 970)
    expect([netOf(env, BTC), forced(env)]).toEqual(['0', []])
    expect(balanceOf(env).toNumber()).toBeCloseTo(990.5 - 19 * 30 - 19 * 970 * 0.0005, 6)
  })

  it('标记价没到线、最新价穿了破产价：手动平仓记在破产价，成交写明是强平价', async () => {
    const env = await open('buy')
    env.place(BTC, 'sell', '19')
    env.print(BTC, 930, {}, { mark: 1000 })
    expect(netOf(env, BTC)).toBe('0')
    expect(forced(env)).toEqual([])
    const trade = env.trades().at(-1)!
    expect(trade).toMatchObject({ pricing: { basis: 'liquidation', raw: '930' } })
    expect(env.orders().find((order) => order.id === trade.orderId)).toMatchObject({ avgPrice: trade.price })
    expect(balanceOf(env).toNumber()).toBeGreaterThanOrEqual(40.5)
    audit(env, '1000', [BTC])
  })

  it('几批不同价开的仓分几次平，累计也不超过', async () => {
    const env = await open('buy', { qty: '10', cash: '5000' })
    env.place(BTC, 'buy', '10')
    env.print(BTC, 960, {}, { mark: 1000 })
    for (const [qty, price] of [
      ['5', 940],
      ['5', 900],
      ['7', 905],
      ['3', 850],
    ] as const) {
      env.place(BTC, 'sell', qty)
      env.print(BTC, price, {}, { mark: 1000 })
    }
    expect(netOf(env, BTC)).toBe('0')
    expect(audit(env, '5000', [BTC])).toBeGreaterThan(0.99)
  })

  it('反手：平掉的那一段记在破产价，反向新开的那一段按真实成交价', async () => {
    const env = await open('buy', { cash: '5000', qty: '10' })
    env.place(BTC, 'sell', '15')
    env.print(BTC, 948, {}, { mark: 960 })
    expect(netOf(env, BTC)).toBe('-5')
    expect(env.trades().at(-1)).toMatchObject({ qty: '5', price: '948' })
    audit(env, '5000', [BTC])
  })

  it.each([
    ['buy', 954],
    ['sell', 1046],
  ] as const)('四档 %s，走到 %s：分档连着平也不重复扣', async (side, price) => {
    const env = await open(side, { cash: '6000', qty: '100', brackets: TIERS })
    env.print(BTC, price)
    env.print(BTC, 1000 + (price - 1000) * 1.5)
    expect(netOf(env, BTC)).toBe('0')
    expect(forced(env).length).toBeGreaterThan(1)
    expect(balanceOf(env).toNumber()).toBeGreaterThanOrEqual(950)
    audit(env, '6000', [BTC])
  })
})

describe('强平线把平仓手续费算进去（OKX）', () => {
  it.each([
    ['cross', (19000 - 990.5) / (19 * (1 - 0.0045))],
    ['isolated', 950 / (1 - 0.0045)],
  ] as const)('%s：显示和触发是同一个价', async (mode, line) => {
    const env = await open('buy', { mode })
    // 显示往现价那一侧取整到一跳
    expect(Number(env.margin(BTC).liquidationPrice)).toBeCloseTo(Math.ceil(line * 10) / 10, 6)
    env.print(BTC, Math.ceil(line * 10) / 10)
    expect(forced(env)).toEqual([])
    env.print(BTC, Math.floor(line * 10) / 10)
    expect(forced(env)).toHaveLength(1)
  })
})

describe('全仓', () => {
  it('别的仓位行情断着，市价平掉的亏得比账户多；最后一份平掉时补到不欠钱', async () => {
    const env = await setupPaper('3000')
    for (const ref of [BTC, ETH]) {
      env.place(ref, 'buy', '20')
      env.print(ref, 1000)
    }
    env.feedUp(ETH, false)
    env.place(BTC, 'sell', '20')
    env.print(BTC, 800)
    expect(balanceOf(env).toNumber()).toBeLessThan(0)
    expect(env.gateway.place(env.request(BTC, 'buy', '1'), 'ui')).toMatchObject({ ok: false })
    env.feedUp(ETH, true)
    env.print(ETH, 1000)
    expect([netOf(env, BTC), netOf(env, ETH)]).toEqual(['0', '0'])
    expect(balanceOf(env).toNumber()).toBeGreaterThanOrEqual(0)
    audit(env, '3000', [])
  })
})

describe('随机', () => {
  it('多空、逐仓全仓、分档、止损、跳空、旧价混着来', async () => {
    let seed = 41
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    const count = { cross: 0, isolated: 0, partial: 0, capped: 0, stop: 0, stale: 0, full: 0 }
    for (let round = 0; round < 400; round += 1) {
      const cash = String(4000 + random(8000))
      const env = await setupPaper(cash, {}, round % 2 ? TIERS : undefined)
      const isolated = [BTC, ETH].filter((ref) => {
        const mode = random(2) ? ('isolated' as const) : ('cross' as const)
        env.gateway.setMarginMode(env.account, ref, mode, 'ui')
        return mode === 'isolated'
      })
      const price = { [BTC]: 1000, [ETH]: 1000 } as Record<string, number>
      env.gateway.place(env.request(BTC, random(2) ? 'buy' : 'sell', String(45 + random(40))), 'ui')
      for (const ref of [BTC, ETH]) env.print(ref, 1000)
      for (let step = 0; step < 40; step += 1) {
        const ref = [BTC, ETH][random(2)]!
        const side = random(2) ? ('buy' as const) : ('sell' as const)
        const held = Number(netOf(env, ref))
        const action = random(13)
        if (action < 2) env.gateway.place(env.request(ref, side, String(1 + random(120))), 'ui')
        else if (action === 2)
          env.gateway.place(env.request(ref, side, String(1 + random(30)), String(900 + random(200))), 'ui')
        else if (action === 3 && held !== 0) {
          const stopLoss = String(Math.round(price[ref]! * (1 - Math.sign(held) * (0.005 + random(60) / 1000))))
          env.gateway.setProtection(env.account, ref, { stopLoss }, 'ui')
        } else if (action === 4 && held !== 0)
          env.gateway.place(
            env.request(ref, held > 0 ? 'sell' : 'buy', String(Math.max(1, Math.floor(Math.abs(held) / 2)))),
            'ui',
          )
        else if (action === 5) {
          // 补发的旧价，跳得再远也不触发
          const before = forced(env).length
          env.print(ref, 700 + random(600), {}, { at: env.now() - 45_000 - random(1000) })
          expect(forced(env)).toHaveLength(before)
          count.stale += 1
        } else if (action === 6) {
          // 最新价插一根针，标记价没动
          env.print(ref, price[ref]! + random(240) - 120, {}, { mark: price[ref]! })
        } else {
          price[ref] = random(8) === 0 ? 850 + random(300) : price[ref]! + random(41) - 20
          env.print(ref, price[ref]!, {}, { mark: price[ref]! + random(7) - 3 })
        }
        if ([BTC, ETH].every((item) => isolated.includes(item) || netOf(env, item) === '0'))
          expect(balanceOf(env).toNumber()).toBeGreaterThanOrEqual(-1e-6)
      }
      if (audit(env, cash, isolated) > 0.99) count.full += 1
      for (const order of forced(env)) {
        count[isolated.includes(order.instrument) ? 'isolated' : 'cross'] += 1
        if (order.liquidation!.partial) count.partial += 1
      }
      for (const trade of env.trades()) {
        const order = env.orders().find((item) => item.id === trade.orderId)
        if (trade.pricing?.basis === 'liquidation' && !order?.liquidation) count.capped += 1
        if (order?.type === 'stop') count.stop += 1
      }
    }
    expect(Object.entries(count).filter(([, value]) => value <= 5)).toEqual([])
  }, 120_000)
})
