// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec, type Cashflow, type Dec, type Order } from '@katanaview/ledger'
import type { MaintenanceBracket } from './margin-rules.ts'
import { BTC, ETH, SPOT, setupPaper } from './test-paper.ts'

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
  const platform = (env.ledger.queryAll({ kind: 'cashflows' }) as Cashflow[])
    .filter((row) => row.kind !== 'deposit')
    .reduce((sum, row) => sum.plus(row.amount), dec('0'))
  expect(balanceOf(env).toNumber()).toBeCloseTo(dec(cash).plus(realized).minus(fees).plus(platform).toNumber(), 5)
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

  it('标记价没到线、最新价穿了破产价：手动平仓记在破产价，保留原成交来源', async () => {
    const env = await open('buy')
    env.place(BTC, 'sell', '19')
    env.print(BTC, 930, {}, { mark: 1000 })
    expect(netOf(env, BTC)).toBe('0')
    expect(forced(env)).toEqual([])
    const trade = env.trades().at(-1)!
    expect(trade).toMatchObject({ price: '950.5', pricing: { basis: 'last', raw: '930' } })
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

describe('全仓平光还欠钱：平台补到 0，单独记一笔', () => {
  const covered = (env: Env) =>
    (env.ledger.queryAll({ kind: 'cashflows' }) as Cashflow[]).filter((row) => row.note === '穿仓由平台承担')
  it('现货成本影响判线，补款只看台账余额扣除逐仓锁额后的缺口', async () => {
    const env = await setupPaper('1000')
    env.place(SPOT, 'buy', '1')
    env.print(SPOT, 200)
    env.place(BTC, 'buy', '15')
    env.print(BTC, 1000)
    env.print(BTC, 940)
    expect(forced(env)).toHaveLength(1)
    expect(forced(env)[0]!.liquidation!.shortfall).toBeUndefined()
    expect(covered(env)).toEqual([])
    expect(balanceOf(env).toNumber()).toBeCloseTo(85.25, 8)
  })

  it('逐仓开仓扣费后锁不住保证金就不成交', async () => {
    const env = await setupPaper('1000')
    env.gateway.setMarginMode(env.account, BTC, 'isolated', 'ui')
    env.place(BTC, 'buy', '20')
    env.print(BTC, 1000)
    expect(netOf(env, BTC)).toBe('0')
    expect(balanceOf(env).toNumber()).toBe(1000)
    expect(covered(env)).toEqual([])
  })

  it('无报价市价单还没有冻结额度，反向限价单不能借它跳过资金校验', async () => {
    const env = await setupPaper('100')
    env.gateway.setMarginMode(env.account, ETH, 'isolated', 'ui')
    env.place(ETH, 'sell', '7')
    expect(env.gateway.place(env.request(ETH, 'buy', '2', '1042'), 'ui')).toMatchObject({ ok: false, code: 'margin' })
    env.print(ETH, 990)
    expect(env.trades()).toEqual([])
    expect(balanceOf(env).toNumber()).toBe(100)
  })

  it.each([
    [
      ['sell', '30'],
      ['buy', '1'],
    ],
    [
      ['buy', '1'],
      ['sell', '30'],
    ],
  ] as const)('无报价时一买一卖两张市价单，钱不够的撤，够的照常成交：%j %j', async (first, second) => {
    const env = await setupPaper('1000')
    env.place(BTC, first[0], first[1])
    env.place(BTC, second[0], second[1])
    env.print(BTC, 1000)
    expect(netOf(env, BTC)).toBe('1')
    expect(balanceOf(env).toNumber()).toBe(999.5)
  })

  it('无报价时两张同向市价单各自够、合起来不够：只成交先下的', async () => {
    const env = await setupPaper('1000')
    env.place(BTC, 'buy', '15')
    env.place(BTC, 'buy', '15')
    env.print(BTC, 1000)
    expect(netOf(env, BTC)).toBe('15')
  })

  it('逐仓反手：平仓亏掉以后锁不住新仓的保证金，只平旧仓', async () => {
    // 多 30@1000 反手卖 75@960：平仓亏 1200 加手续费 14.4，剩约 1770；新开 45 份要锁 2160
    const env = await setupPaper('3000')
    env.gateway.setMarginMode(env.account, BTC, 'isolated', 'ui')
    env.place(BTC, 'buy', '30')
    env.print(BTC, 1000)
    env.place(BTC, 'sell', '75')
    env.print(BTC, 960)
    expect(netOf(env, BTC)).toBe('0')
    expect(env.orders().at(-1)).toMatchObject({ state: 'canceled', filledQty: '30' })
    expect(balanceOf(env).toNumber()).toBeCloseTo(3000 - 15 - 1200 - 14.4, 8)
  })

  it('反手平空后只剩 0.1098，付不起反开一份的手续费，只平旧仓', async () => {
    const env = await setupPaper('1000')
    env.place(BTC, 'sell', '19')
    env.print(BTC, 1000)
    env.place(BTC, 'buy', '20')
    env.print(BTC, 1051.6, {}, { mark: 1000 })
    expect([netOf(env, BTC), balanceOf(env).toNumber()]).toEqual(['0', 0.1098])
    expect(env.orders().at(-1)).toMatchObject({ state: 'canceled', filledQty: '19' })
  })

  /** BTC 多 19、ETH 空 0.01，都开在 1000；BTC 标记价 955、成交价 940。 */
  const setup = async () => {
    const env = await setupPaper('1000')
    env.place(ETH, 'sell', '0.01')
    env.print(ETH, 1000)
    env.place(BTC, 'buy', '19')
    env.print(BTC, 1000)
    return env
  }
  const jump = (env: Env) => env.print(BTC, 940, {}, { mark: 955 })
  const cases: Record<string, (env: Env) => void> = {
    手动全平: (env) => {
      env.place(BTC, 'sell', '19')
      jump(env)
    },
    '止损 980': (env) => {
      env.gateway.setProtection(env.account, BTC, { stopLoss: '980' }, 'ui')
      jump(env)
    },
    '手动平 18 份': (env) => {
      env.place(BTC, 'sell', '18')
      jump(env)
    },
  }
  it.each(Object.entries(cases))('%s', async (_, act) => {
    const env = await setup()
    act(env)
    expect([netOf(env, BTC), netOf(env, ETH)]).toEqual(['0', '0'])
    expect(balanceOf(env).toNumber()).toBeCloseTo(0, 9)
    expect(covered(env)).toHaveLength(1)
    expect(Number(covered(env)[0]!.amount)).toBeGreaterThan(0)
    audit(env, '1000', [])
  })
})

describe('平仓、成交以后撤挂单：只有真押不起才撤', () => {
  it('BTC 两边各挂 12 张，只占大的那一边：ETH 成交一笔不撤', async () => {
    const env = await setupPaper('1000')
    env.gateway.margin.setting(env.account, BTC)
    env.place(BTC, 'buy', '12', '900')
    env.print(BTC, 1000)
    env.place(BTC, 'sell', '12', '1100')
    env.place(ETH, 'buy', '1')
    env.print(ETH, 1000)
    expect(netOf(env, ETH)).toBe('1')
    expect(env.orders().filter(isLive)).toHaveLength(2)
  })

  it('挂单按挂单费算：19.9 张挂着，押得起就不撤，后来照挂单费成交', async () => {
    const env = await setupPaper('1000')
    env.place(BTC, 'buy', '0.001', '1')
    env.print(BTC, 1010)
    env.place(BTC, 'buy', '19.9', '1000')
    env.place(ETH, 'buy', '0.01')
    env.print(ETH, 1000)
    env.print(BTC, 1000)
    expect(netOf(env, BTC)).toBe('19.9')
    expect(env.trades().at(-1)).toMatchObject({ liquidity: 'maker', fees: [{ amount: '3.98' }] })
  })

  it('真押不起：先撤最后下的，够了就停', async () => {
    const env = await setupPaper('3000')
    env.place(BTC, 'buy', '20')
    env.print(BTC, 1000)
    env.place(ETH, 'buy', '10', '900')
    env.place(ETH, 'buy', '10', '890')
    env.place(BTC, 'sell', '20')
    env.print(BTC, 880, {}, { mark: 960 })
    const [first, second] = env.orders().filter((order) => order.instrument === ETH)
    expect([first!.state, second!.state]).toEqual(['working', 'canceled'])
  })
})

describe('随机', () => {
  it.each([43, 99, 7, 1234, 123])(
    '多空、逐仓全仓、分档、止损、跳空、旧价混着来（种子 %i）',
    async (start) => {
      let seed = start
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
            // 不算数的价，跳得再远也不触发
            const before = forced(env).length
            env.print(ref, 700 + random(600), {}, { reference: true, oldTrades: true, unjudged: true })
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
          expect(trade.pricing?.basis === 'liquidation').toBe(!!order?.liquidation)
          if (trade.pricing?.basis === 'last' && trade.price !== trade.pricing.raw) count.capped += 1
          if (order?.type === 'stop') count.stop += 1
        }
      }
      expect(Object.entries(count).filter(([key, value]) => value <= (key === 'partial' ? 0 : 5))).toEqual([])
    },
    120_000,
  )
  it('两个品种两边都挂着单，成交、平仓、跳空混着来：撤掉的都是真押不起的，留着的都押得起，平光不欠钱', async () => {
    let seed = 97
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    const WHY = '账户里剩下的钱不够这张单的保证金和手续费'
    /** 另算一遍：这些挂单占多少（限价按挂单费，市价按吃单费），买卖两边取大的一边，减仓的部分不占。 */
    const reserve = (env: Env, orders: Order[], price: Record<string, number>) =>
      [BTC, ETH].reduce((sum, ref) => {
        const held = Number(netOf(env, ref))
        const side = (name: 'buy' | 'sell') => {
          const mine = orders.filter((order) => order.instrument === ref && order.side === name)
          const total = mine.reduce((all, order) => all + Number(order.qty) - Number(order.filledQty), 0)
          const after = held + (name === 'buy' ? total : -total)
          const added = Math.abs(after) - Math.abs(held)
          if (!total || (added <= 0 && after * held >= 0)) return 0
          let cost = 0
          let fees = 0
          for (const order of mine) {
            const value = (Number(order.qty) - Number(order.filledQty)) * Number(order.price ?? price[ref])
            cost += value
            fees += value * (order.price === null ? 0.0005 : 0.0002)
          }
          return Math.max(0, (cost * added) / total / LEVERAGE + fees)
        }
        return sum + Math.max(side('buy'), side('sell'))
      }, 0)
    const count = { canceled: 0, kept: 0, covered: 0 }
    for (let round = 0; round < 250; round += 1) {
      const cash = String(1500 + random(3000))
      const env = await setupPaper(cash)
      const price = { [BTC]: 1000, [ETH]: 1000 } as Record<string, number>
      for (const ref of [BTC, ETH]) env.place(ref, random(2) ? 'buy' : 'sell', String(8 + random(10)))
      for (const ref of [BTC, ETH]) env.print(ref, 1000)
      for (let step = 0; step < 40; step += 1) {
        const ref = [BTC, ETH][random(2)]!
        const action = random(8)
        if (action < 3) {
          const buy = random(2) === 1
          const limit = String(price[ref]! + (buy ? -1 : 1) * (5 + random(90)))
          env.gateway.place(env.request(ref, buy ? 'buy' : 'sell', String(1 + random(25)), limit), 'ui')
          continue
        }
        if (action === 3) {
          env.gateway.place(env.request(ref, random(2) ? 'buy' : 'sell', String(1 + random(25))), 'ui')
          continue
        }
        const [trades, before] = [
          env.trades().length,
          new Set(
            env
              .orders()
              .filter(isLive)
              .map((order) => order.id),
          ),
        ]
        price[ref] = random(8) === 0 ? 850 + random(300) : Math.max(500, price[ref]! + random(41) - 20)
        env.print(ref, price[ref]!)
        const view = env.snapshot()
        if (view.positions.length === 0) expect(balanceOf(env).toNumber()).toBeGreaterThanOrEqual(-1e-6)
        if (env.trades().length !== trades + 1) continue
        // 这一笔行情只成交了一次：撤单那一刻的账就是现在的账
        const live = env.orders().filter(isLive)
        const margin = view.positions.reduce((sum, row) => sum + Number(row.initialMargin), 0)
        const money = Number(view.balance) - margin + Math.max(Number(view.unrealized), 0)
        const dropped = env.orders().filter((order) => before.has(order.id) && order.comment.includes(WHY))
        for (const order of dropped) {
          // 早下的都留着时再加上它就押不起
          const older = live.filter((item) => item.createdAt <= order.createdAt)
          expect(reserve(env, [...older, order], price)).toBeGreaterThan(money)
          count.canceled += 1
        }
        const used = reserve(env, live, price)
        if (used > 0) expect(used).toBeLessThanOrEqual(money + 1e-6)
        if (dropped.length > 0 && live.length > 0) count.kept += 1
      }
      count.covered += (env.ledger.queryAll({ kind: 'cashflows' }) as Cashflow[]).filter(
        (row) => row.kind !== 'deposit',
      ).length
      audit(env, cash, [])
    }
    expect(Object.entries(count).filter(([, value]) => value <= 5)).toEqual([])
  }, 120_000)
})

describe('逐仓触发即平（#3260、#843）', () => {
  it.each([940, 1011])('超量平仓不冻结开仓保证金，后续价格 %i', async (price) => {
    const env = await open('buy')
    const available = env.snapshot().available
    const placed = env.gateway.place({ ...env.request(BTC, 'sell', '100', '1010'), closeOnTrigger: true }, 'ui')
    expect(placed).toMatchObject({ ok: true })
    expect(env.snapshot().available).toBe(available)
    if (!placed.ok || !placed.id) throw new Error('没有接到平仓单')
    expect(env.gateway.amend(placed.id, { qty: '110' }, 'ui')).toMatchObject({ ok: true })
    env.print(BTC, price)
    expect(netOf(env, BTC)).toBe('0')
    expect(env.orders().find((o) => o.id === placed.id)).toMatchObject(
      price === 940 ? { state: 'canceled', filledQty: '0' } : { state: 'filled', filledQty: '19' },
    )
    expect(forced(env)).toHaveLength(price === 940 ? 1 : 0)
    audit(env, '1000', [BTC])
  })
})
