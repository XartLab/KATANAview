// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { liquidationDistance } from '@katanaview/ledger'
import { BTC, ETH, setupPaper, SPOT } from './test-paper.ts'

// 风险快照（强平价、距离、等级、可用）只有一份，按账户里全部仓位现在的价算；下单前的预估是在账户副本上真撮合一遍，
// 所以每一项都等于真下单以后的快照。前半是审查给的八个例子，后半是随机走法。

type Env = Awaited<ReturnType<typeof setupPaper>>
const feesOf = (env: Env) =>
  env
    .trades()
    .flatMap((trade) => trade.fees)
    .reduce((sum, fee) => sum + Number(fee.amount), 0)
/** 先让场所订上这个品种，再走出一个价。 */
const open = (env: Env, ref: string, price: number) => {
  env.gateway.check(env.request(ref, 'buy', '0.001', String(price / 2)))
  env.print(ref, price)
}

describe('一份快照、一个价', () => {
  it('OKX 报的强平价配它自己的标记价：100 对 99 是差 1%，警示', () => {
    expect(liquidationDistance({ long: true, mark: '100', liquidationPrice: '99' })).toEqual({
      distancePercent: '1',
      distanceGap: '1',
      level: 'danger',
    })
  })

  it('别的品种亏了，这个品种的强平价、预估一起变，并且通知到', async () => {
    const env = await setupPaper('1000')
    open(env, BTC, 1000)
    open(env, ETH, 100)
    env.place(BTC, 'sell', '1')
    env.print(BTC, 1000)
    env.place(ETH, 'buy', '100')
    env.print(ETH, 100)
    const seen: (string | null)[] = []
    const stop = env.gateway.margin.watch(env.account, (view) => {
      seen.push(view!.positions.find((row) => row.ref === BTC)!.liquidationPrice)
    })
    const early = Number(env.margin(BTC).liquidationPrice)
    env.print(ETH, 90.6)
    await vi.waitFor(() => expect(seen).toHaveLength(2))
    stop()
    expect(seen).toEqual([String(early), env.margin(BTC).liquidationPrice])
    expect(early).toBeCloseTo(1940.8, 0)
    expect(Number(env.margin(BTC).liquidationPrice)).toBeCloseTo(1009.2, 0)
    const after = await env.estimate(BTC, 'buy', '0.5')
    expect(Number(after.row!.liquidationPrice)).toBeCloseTo(1022.3, 0)
  })

  it('全仓权益已经不够维持保证金：每个全仓仓位都写已到强平线，不写不会触发', async () => {
    const env = await setupPaper('1000')
    open(env, BTC, 1000)
    open(env, ETH, 100)
    env.place(BTC, 'sell', '0.1')
    env.print(BTC, 1000)
    env.place(ETH, 'buy', '160')
    env.print(ETH, 100)
    // 旧价：照样估值、照样写已到，只是不真的强平（强平在 paper-liquidation.test.ts）
    env.print(ETH, 93, {}, { reference: true, oldTrades: true, unjudged: true })
    expect(Number(env.snapshot().equity)).toBeCloseTo(-128.05, 6)
    for (const row of env.snapshot().positions)
      expect(row).toMatchObject({ level: 'reached', liquidationReason: 'reached', distancePercent: '0' })
  })

  it('挂着的永续买单只冻结保证金，不按全额占住买现货的钱', async () => {
    const env = await setupPaper('1000')
    open(env, BTC, 100)
    open(env, SPOT, 100)
    env.place(BTC, 'buy', '20', '90')
    expect(env.gateway.check(env.request(SPOT, 'buy', '5', '100'))).toMatchObject({ ok: true })
    // 冻结的是 1,800 ÷ 20 = 90，再多就真的不够了；快照里写的能花多少，就是下单时核的那个数
    expect(env.snapshot().spotAvailable).toBe('910')
    expect(env.gateway.check(env.request(SPOT, 'buy', '9.5', '100'))).toMatchObject({ ok: false })
  })

  it('现货浮亏进权益，花在现货上的钱不当保证金，两个数分开', async () => {
    const env = await setupPaper('10000')
    open(env, SPOT, 1000)
    open(env, BTC, 1000)
    env.place(SPOT, 'buy', '9')
    env.print(SPOT, 1000)
    env.place(BTC, 'buy', '15')
    env.print(BTC, 1000)
    env.print(SPOT, 500)
    env.print(BTC, 990)
    const view = env.snapshot()
    const fees = feesOf(env)
    expect(Number(view.equity)).toBeCloseTo(10000 - fees - 4500 - 150, 6)
    expect(Number(view.marginFunds)).toBeCloseTo(1000 - fees, 6)
    expect(Number(view.available)).toBeCloseTo(1000 - fees - 150 - 750, 6)
    // 现货涨回去，权益涨，保证金那边一分不变
    env.print(SPOT, 2000)
    expect(Number(env.snapshot().equity)).toBeCloseTo(10000 - fees + 9000 - 150, 6)
    expect(env.snapshot().available).toBe(view.available)
  })

  it('有标记价按标记价算，没有按最新价算，并写明是哪种', async () => {
    const env = await setupPaper('1000')
    open(env, BTC, 1000)
    env.place(BTC, 'buy', '10')
    env.print(BTC, 1000)
    expect(env.margin(BTC)).toMatchObject({ mark: '1000', markSource: 'last' })
    env.print(BTC, 1000, { mark: 990 })
    expect(env.margin(BTC)).toMatchObject({ mark: '990', markSource: 'mark' })
    expect(Number(env.snapshot().unrealized)).toBe(-100)
  })

  it('标记价单独变了、没有新成交：重算并推，已到强平线马上写出来', async () => {
    const env = await setupPaper('1000')
    open(env, BTC, 1000)
    env.place(BTC, 'buy', '10')
    env.print(BTC, 1000, { mark: 1000 })
    const seen: (string | null)[] = []
    const stop = env.gateway.margin.watch(env.account, (view) => seen.push(view!.equity))
    env.print(BTC, 1000, {}, { mark: 900, reference: true, unjudged: true })
    await vi.waitFor(() => expect(seen).toEqual(['995', '-5']))
    stop()
    expect(env.margin(BTC)).toMatchObject({ mark: '900', markSource: 'mark', level: 'reached' })
    // 持仓读数、风险管理页的今日盈亏跟快照同一个浮动盈亏，不按最新价写 0
    expect(env.snapshot().unrealized).toBe('-1000')
    expect(env.gateway.positions(env.account)[0]!.unrealized?.amount).toBe('-1000')
    const { evaluation } = env.gateway.risk.view(env.account)!
    expect(evaluation.pnl.floating.toFixed()).toBe('-1000')
    // 权益少了 1005（浮亏 1000 + 开仓手续费 5），今日盈亏和日亏限额也是这个数（#3642）
    expect(evaluation.pnl.total.toFixed()).toBe('-1005')
  })

  it('行情断开：写明价格停在哪一刻并推出去，恢复以后不再写', async () => {
    const env = await setupPaper('1000')
    open(env, BTC, 1000)
    env.place(BTC, 'buy', '10')
    env.print(BTC, 1000)
    expect(env.snapshot()).toMatchObject({ priceStoppedAt: null, positions: [{ priceStoppedAt: null }] })
    const seen: (number | null)[] = []
    const stop = env.gateway.margin.watch(env.account, (view) => seen.push(view!.priceStoppedAt))
    const at = env.feedUp(BTC, false)
    await vi.waitFor(() => expect(seen).toEqual([null, at]))
    expect(env.margin(BTC)).toMatchObject({ priceStoppedAt: at })
    env.feedUp(BTC, true)
    await vi.waitFor(() => expect(seen).toEqual([null, at, null]))
    stop()
  })

  it('行情断开：数留着；预估写明价停了（没有仓位的品种也算）；平仓照收，行情回来就成交', async () => {
    const env = await setupPaper('100000')
    open(env, BTC, 1000)
    open(env, ETH, 1000)
    expect((await env.estimate(BTC, 'buy', '1')).after.priceStoppedAt).toBeNull()
    env.place(BTC, 'buy', '1')
    env.print(BTC, 1100)
    const live = env.snapshot()
    const at = env.feedUp(BTC, false)
    expect(env.snapshot()).toMatchObject({ equity: live.equity, unrealized: live.unrealized })
    expect((await env.estimate(BTC, 'buy', '1')).after.priceStoppedAt).toBe(at)
    // 别的品种还在走，但全仓的强平价要按 BTC 的旧价算
    expect((await env.estimate(ETH, 'buy', '1')).after.priceStoppedAt).toBe(at)
    expect(env.gateway.close(env.account, BTC, 'ui')).toMatchObject({ ok: true })
    env.feedUp(BTC, true)
    env.print(BTC, 1100)
    expect(env.snapshot().holdings).toEqual([])
    const again = env.feedUp(BTC, false)
    expect((await env.estimate(BTC, 'buy', '1')).after.priceStoppedAt).toBe(again)
  })

  it('到没到强平线用没取整的权益比：保证金率 100.7% 不是已到，强平价取整只为显示', async () => {
    const env = await setupPaper('1000')
    open(env, BTC, 1000)
    env.place(BTC, 'buy', '10')
    env.print(BTC, 1000)
    env.print(BTC, 904.6)
    expect(Number(env.snapshot().equity)).toBeCloseTo(41, 6)
    const row = env.margin(BTC)
    expect(Number(row.marginRatio)).toBeCloseTo(1.007, 3)
    expect(row).toMatchObject({ level: 'danger', liquidationReason: null, liquidationPrice: '904.6' })
    expect(Number(row.distanceGap)).toBeGreaterThan(0)
  })
})

describe('挂单还是吃单在提交和改价那一刻定', () => {
  const last = (env: Env) => env.trades().at(-1)!

  it('没有盘口：限价高过最新价就是吃单，按市场价成交，不按限价', async () => {
    const env = await setupPaper()
    open(env, BTC, 1000)
    env.place(BTC, 'buy', '1', '1010')
    env.print(BTC, 1000, null)
    expect(last(env)).toMatchObject({ price: '1000', liquidity: 'taker' })
    expect(feesOf(env)).toBeCloseTo(0.5, 9)
  })

  it('改价越过卖一：改挂单为吃单；没越过还是挂单，按自己的限价成交', async () => {
    for (const [price, liquidity, fee] of [
      ['1010', 'taker', 0.505],
      ['1005', 'maker', 0.201],
    ] as const) {
      const env = await setupPaper()
      open(env, BTC, 1010)
      env.place(BTC, 'buy', '1', '1000')
      env.print(BTC, 1010, { bid: 1009, ask: 1010 })
      const order = (env.ledger.queryAll({ kind: 'orders' }) as { id: string }[])[0]!
      expect(env.gateway.amend(order.id, { price }, 'ui').ok).toBe(true)
      env.print(BTC, liquidity === 'taker' ? 1010 : 1001)
      expect(last(env)).toMatchObject({ price, liquidity })
      expect(feesOf(env)).toBeCloseTo(fee, 9)
    }
  })

  it('挂着的单价格穿过来：还是挂单，按限价成交，不按更好的价', async () => {
    const env = await setupPaper()
    open(env, BTC, 1000)
    env.place(BTC, 'buy', '1', '990')
    env.print(BTC, 980)
    expect(last(env)).toMatchObject({ price: '990', liquidity: 'maker' })
  })

  it('提交时越过了、下一笔已经跑到限价外面：从此是挂单', async () => {
    const env = await setupPaper()
    open(env, BTC, 1000)
    env.place(BTC, 'buy', '1', '1005')
    env.print(BTC, 1020)
    expect(env.trades()).toHaveLength(0)
    env.print(BTC, 1004)
    expect(last(env)).toMatchObject({ price: '1005', liquidity: 'maker' })
  })
})

describe('预估就是在账户副本上撮合一遍', () => {
  /** 真下单、走到成交，逐项和预估比。 */
  const compare = async (
    env: Env,
    args: Parameters<Env['request']>,
    at: number,
    book: Parameters<Env['print']>[2] = {},
    more: Parameters<Env['print']>[3] = {},
  ) => {
    const before = feesOf(env)
    const guess = await env.estimate(...args)
    const placed = env.gateway.place(env.request(...args), 'ui')
    if (!placed.ok) return false
    env.print(args[0], at, book, more)
    expect(guess.after).toEqual(env.snapshot())
    expect(guess.fees.reduce((sum, fee) => sum + Number(fee.amount), 0)).toBeCloseTo(feesOf(env) - before, 9)
    return true
  }

  it('滑点算进成交价：买 19 个，100 基点', async () => {
    const env = await setupPaper('1000', { slippageBps: '100' })
    open(env, BTC, 1000)
    const guess = await env.estimate(BTC, 'buy', '19')
    expect(Number(guess.row!.liquidationPrice)).toBeCloseTo(962.2, 0)
    expect(Number(guess.after.available)).toBeCloseTo(-159.095, 3)
  })

  it('全平：释放保证金、扣平仓费', async () => {
    const env = await setupPaper('1000')
    open(env, BTC, 1000)
    env.place(BTC, 'buy', '10')
    env.print(BTC, 1000)
    const guess = await env.estimate(BTC, 'sell', '10')
    expect(guess.after).toMatchObject({ available: '990', positions: [] })
    expect(await compare(env, [BTC, 'sell', '10'], 1000)).toBe(true)
  })

  it('账户里别的挂单原样冻结：预估只成交新单，同真实的下一笔', async () => {
    const env = await setupPaper('1000')
    env.gateway.check(env.request(BTC, 'buy', '0.001', '500'))
    env.print(BTC, 1005, null)
    env.place(BTC, 'buy', '9', '1000')
    // 刚好在限价上、没有盘口：不算成交
    env.print(BTC, 1000, null)
    expect(env.trades()).toEqual([])
    const guess = await env.estimate(BTC, 'buy', '1')
    expect(guess.row).toMatchObject({ qty: '1' })
    env.place(BTC, 'buy', '1')
    env.print(BTC, 1000, null)
    expect(env.trades()).toHaveLength(1)
    expect(guess.after).toEqual(env.snapshot())
  })

  it('平仓的新单带走护着旧仓位的止损、放出冻结：这些跟着预估一起变', async () => {
    const env = await setupPaper('1000')
    open(env, BTC, 1000)
    env.place(BTC, 'buy', '5')
    env.print(BTC, 1000)
    const stop = env.gateway.place(
      { ...env.request(BTC, 'sell', '5'), type: 'stop', stopPrice: '950', reduceOnly: true },
      'ui',
    )
    expect(stop.ok).toBe(true)
    expect(await compare(env, [BTC, 'sell', '5'], 1000)).toBe(true)
    expect(env.snapshot()).toMatchObject({ positions: [], reserved: '0' })
  })

  it('预估不动真账户：不下单、不写台账', async () => {
    const env = await setupPaper('1000')
    open(env, BTC, 1000)
    await env.estimate(BTC, 'buy', '1')
    expect(env.ledger.queryAll({ kind: 'orders' })).toEqual([])
    expect(env.trades()).toEqual([])
  })

  /** 权益、浮动盈亏在快照里只有一套数：余额 + 每一样的浮动盈亏。 */
  const consistent = (env: Env) => {
    const view = env.snapshot()
    const sum = view.holdings.reduce((all, row) => all + Number(row.unrealized!.amount), 0)
    expect(sum).toBeCloseTo(Number(view.unrealized), 6)
    expect(Number(view.balance) + sum).toBeCloseTo(Number(view.equity), 6)
    const perps = view.holdings.filter((row) => row.ref !== SPOT)
    expect(perps.map((row) => [row.ref, row.mark])).toEqual(view.positions.map((row) => [row.ref, row.mark]))
  }

  it('随机：多品种多空、现货混合、滑点、改价、反手、标记价跟最新价不同、已有别的挂单、量不够分，逐项等于真下单后的快照；写不会触发的推到极端也不触发', async () => {
    let seed = 20261227
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
    const count = {
      compared: 0,
      never: 0,
      resting: 0,
      crossing: 0,
      amended: 0,
      flipped: 0,
      spot: 0,
      marked: 0,
      parked: 0,
      scarce: 0,
    }
    for (let round = 0; round < 40; round += 1) {
      const env = await setupPaper(pick(['20000', '60000', '3000000']), { slippageBps: pick(['0', '10', '100']) })
      if (random() < 0.4) env.gateway.setMarginMode(env.account, ETH, 'isolated', 'ui')
      const price: Record<string, number> = { [BTC]: 60000, [ETH]: 2500, [SPOT]: 60000 }
      for (const ref of [BTC, ETH, SPOT]) open(env, ref, price[ref]!)
      /** 有的品种有标记价，跟最新价差 1% 以内。 */
      const skew: Record<string, number> = {}
      for (const ref of [BTC, ETH]) if (random() < 0.5) skew[ref] = 0.99 + random() * 0.02
      const markOf = (ref: string) =>
        skew[ref] === undefined ? {} : { mark: Number((price[ref]! * skew[ref]!).toFixed(1)) }
      const show = (ref: string) => env.print(ref, price[ref]!, {}, markOf(ref))
      show(BTC)
      show(ETH)
      const move = (ref: string, by: number) => {
        price[ref] = Number((price[ref]! * by).toFixed(1))
        show(ref)
      }
      for (let step = 0; step < 10; step += 1) {
        move(pick([BTC, ETH, SPOT]), 0.985 + random() * 0.03)
        consistent(env)
        if (random() < 0.2) {
          const bought = env.gateway.place(env.request(SPOT, 'buy', (0.01 + random() * 0.1).toFixed(3)), 'ui')
          env.print(SPOT, price[SPOT]!)
          if (bought.ok) count.spot += 1
          continue
        }
        const ref = pick([BTC, ETH])
        const side = pick(['buy', 'sell'] as const)
        const held = Number(env.margin(ref)?.qty ?? 0)
        const qty = (
          ((ref === BTC ? 0.02 : 0.5) + random() * (ref === BTC ? 0.6 : 15)) *
          (random() < 0.3 ? 2 : 1)
        ).toFixed(3)
        const away = side === 'buy' ? -1 : 1
        const kind = pick(['market', 'crossing', 'resting', 'amend'] as const)
        const limit = Number((price[ref]! * (1 + away * (kind === 'crossing' ? -0.002 : 0.004))).toFixed(1))
        if (kind === 'amend') {
          // 先挂远处，再改到越过现价：成交跟直接下一张越过的限价单一样
          const far = env.request(ref, side, qty, String(Number((price[ref]! * (1 + away * 0.01)).toFixed(1))))
          const cross = String(Number((price[ref]! * (1 - away * 0.002)).toFixed(1)))
          const guess = await env.estimate(ref, side, qty, cross)
          const placed = env.gateway.place(far, 'ui')
          if (!placed.ok) continue
          show(ref)
          if (!env.gateway.amend(placed.id!, { price: cross }, 'ui').ok) {
            env.gateway.cancel(placed.id!, 'ui')
            continue
          }
          show(ref)
          expect(env.trades().at(-1)!.liquidity).toBe('taker')
          expect(guess.after).toEqual(env.snapshot())
          count.amended += 1
          continue
        }
        const args = [ref, side, qty, ...(kind === 'market' ? [] : [String(limit)])] as Parameters<Env['request']>
        // 别的单刚好挂在现价上（没有盘口，碰到不算成交）：真实的下一笔同价轮不到它，预估也不能把它一起成交
        let parked: string | undefined
        if (kind === 'market' && random() < 0.5) {
          env.print(ref, price[ref]!, null, markOf(ref))
          const other = env.gateway.place(env.request(ref, side, '0.01', String(price[ref]!)), 'ui')
          if (other.ok) parked = other.id
        }
        if (kind === 'market' && !parked && random() < 0.3) {
          // 一笔的量只够三分之一：分几笔成交完，跟一次成交完一样
          const guess = await env.estimate(ref, side, qty)
          if (!env.gateway.place(env.request(ref, side, qty), 'ui').ok) continue
          const amount = Number((Number(qty) / 3).toFixed(3))
          for (let i = 0; i < 5; i += 1) env.print(ref, price[ref]!, {}, { ...markOf(ref), amount })
          expect(guess.after).toEqual(env.snapshot())
          count.scarce += 1
          continue
        }
        if (kind === 'resting') price[ref] = limit
        // 走到限价时标记价当它一起走到
        const more = kind === 'resting' && skew[ref] !== undefined ? { mark: price[ref]! } : markOf(ref)
        const done = await compare(env, args, price[ref]!, parked ? null : {}, more)
        if (parked && done) count.parked += 1
        if (parked) env.gateway.cancel(parked, 'ui')
        show(ref)
        if (!done) continue
        if (skew[ref] !== undefined) count.marked += 1
        count.compared += 1
        if (kind !== 'market') count[kind] += 1
        if (held !== 0 && Math.sign(Number(env.margin(ref)?.qty ?? 0)) === -Math.sign(held)) count.flipped += 1
      }
      env.gateway.cancelAll(env.account, undefined, 'ui')
      for (const row of env.snapshot().positions) {
        if (row.liquidationReason !== 'never') continue
        env.print(row.ref, Number(row.qty) > 0 ? 0.1 : 1e9)
        expect(env.margin(row.ref).level).not.toBe('reached')
        env.print(row.ref, price[row.ref]!)
        count.never += 1
      }
    }
    expect(count.compared).toBeGreaterThan(80)
    for (const value of Object.values(count)) expect(value).toBeGreaterThan(5)
  }, 120_000)
})
