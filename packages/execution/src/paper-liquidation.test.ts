// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec, type Account, type Cashflow, type Dec, type Order, type Trade } from '@katanaview/ledger'
import type { MaintenanceBracket } from './margin-rules.ts'
import { BTC, ETH, setupPaper } from './test-paper.ts'
import { rawPrint } from './test-port.ts'
import type { MarketNow, RawBar, Venue, VenueOrderIn } from './types.ts'

// 模拟盘、回放的永续到了强平线真的强平（#3260）。行情由测试喂；账、撮合、风险快照都是真的。

type Env = Awaited<ReturnType<typeof setupPaper>>
const T0 = Date.UTC(2026, 11, 27)
const isLive = (order: Order) => order.state === 'working' || order.state === 'partial'
const forced = (env: Env, account = env.account) =>
  env.orders().filter((order) => order.accountId === account && order.liquidation)
const tradesOf = (env: Env, order: Order) => env.trades().filter((trade) => trade.orderId === order.id)
const feeOf = (trade: Trade, kind: string) =>
  trade.fees.filter((fee) => fee.kind === kind).reduce((sum, fee) => sum.plus(fee.amount), dec('0'))
const netOf = (env: Env, ref: string, account = env.account) =>
  env.ledger
    .derive()
    .positions(account)
    .find((row) => row.instrument === ref)?.qty ?? '0'
const balanceOf = (env: Env, account = env.account) => dec(env.ledger.derive().summary(account)!.balance!)
const near = (value: { toString(): string }, other: { toString(): string }) =>
  expect(Number(value.toString())).toBeCloseTo(Number(other.toString()), 6)

/** 平台补的穿仓差额。 */
const covered = (env: Env, account = env.account) =>
  (env.ledger.queryAll({ kind: 'cashflows' }) as Cashflow[]).filter(
    (row) => row.accountId === account && row.kind !== 'deposit',
  )

/** 余额 = 本金 + 已实现 − 费用 + 平台补的，前几项都从台账的成交逐笔加出来。 */
function consistent(env: Env, cash: string, account = env.account) {
  const rows = env
    .trades()
    .filter((trade) => trade.accountId === account)
    .sort((a, b) => a.time - b.time || a.seq - b.seq)
  let realized = dec('0')
  let fees = dec('0')
  // 先进先出，跟台账的默认口径一样
  const held = new Map<string, { qty: Dec; price: string }[]>()
  for (const trade of rows) {
    fees = trade.fees.reduce((sum, fee) => sum.plus(fee.amount), fees)
    const lots = held.get(trade.instrument) ?? []
    held.set(trade.instrument, lots)
    let left: Dec = trade.side === 'buy' ? dec(trade.qty) : dec(trade.qty).negated()
    while (lots[0] && lots[0].qty.times(left).lt(0)) {
      const lot = lots[0]
      const closed: Dec = left.abs().lt(lot.qty.abs()) ? left.negated() : lot.qty
      realized = realized.plus(dec(trade.price).minus(lot.price).times(closed))
      lot.qty = lot.qty.minus(closed)
      left = left.plus(closed)
      if (lot.qty.isZero()) lots.shift()
    }
    if (!left.isZero()) lots.push({ qty: left, price: trade.price })
  }
  const platform = covered(env, account).reduce((sum, row) => sum.plus(row.amount), dec('0'))
  near(balanceOf(env, account), dec(cash).plus(realized).minus(fees).plus(platform))
}

/** 1000 USDT、20 倍全仓、多 19 个 1000 的 BTC。 */
async function long(cash = '1000', qty = '19', brackets?: readonly MaintenanceBracket[]) {
  const env = await setupPaper(cash, {}, brackets)
  env.place(BTC, 'buy', qty)
  env.print(BTC, 1000)
  return env
}

describe('全仓', () => {
  it('1000 USDT、20 倍开满多单，价格跌过强平价：先撤挂单再全平，收强平费，写明是强平', async () => {
    const env = await long()
    const shown = Number(env.margin(BTC).liquidationPrice)
    env.place(ETH, 'buy', '0.01', '50')
    expect(env.orders().filter(isLive)).toHaveLength(1)
    env.print(BTC, shown + 0.1)
    expect(forced(env)).toEqual([])
    expect(netOf(env, BTC)).toBe('19')
    const at = Number((shown - 0.1).toFixed(1))
    env.print(BTC, at, {}, { mark: at })
    expect(netOf(env, BTC)).toBe('0')
    expect(env.orders().filter(isLive)).toEqual([])
    const [order, ...more] = forced(env)
    expect(more).toEqual([])
    expect(order).toMatchObject({
      side: 'sell',
      type: 'market',
      qty: '19',
      filledQty: '19',
      state: 'filled',
      reduceOnly: true,
      liquidation: { mark: String(at), source: 'mark' },
    })
    expect(order!.liquidation).not.toHaveProperty('gap')
    expect(order!.comment).toContain('强平')
    const [fill] = tradesOf(env, order!)
    expect(fill).toMatchObject({ liquidity: 'taker', pricing: { basis: 'liquidation', slippageBps: '0' } })
    expect(feeOf(fill!, 'liquidation').gt(0)).toBe(true)
    expect(feeOf(fill!, 'commission').gt(0)).toBe(true)
    consistent(env, '1000')
    expect(balanceOf(env).gte(0)).toBe(true)
    expect(env.snapshot().reached).toBe(false)
    // 同一个价再来几笔：不再强平第二次
    env.print(BTC, shown - 0.2)
    env.print(BTC, shown - 0.3)
    expect(forced(env)).toHaveLength(1)
  })

  it('没有标记价按最新价判断，单上写明按的是最新价', async () => {
    const env = await setupPaper('1000')
    env.place(BTC, 'buy', '19')
    env.print(BTC, 1000, null)
    env.print(BTC, 940, null)
    expect(forced(env)[0]).toMatchObject({ liquidation: { mark: '940', source: 'last' } })
  })

  it('只看标记价：最新价插针越过去、标记价没到，不强平；标记价到了、最新价没到，强平', async () => {
    const env = await long()
    env.print(BTC, 900, {}, { mark: 1000 })
    expect(forced(env)).toEqual([])
    env.print(BTC, 1000, {}, { mark: 940, reference: true })
    expect(forced(env)[0]).toMatchObject({ liquidation: { mark: '940', source: 'mark' } })
  })

  it('一步跌穿破产价：亏光为止，余额是 0、不是负数，差额写在强平单上；之后开不了仓', async () => {
    const env = await long()
    env.print(BTC, 800)
    const [order] = forced(env)
    const [fill] = tradesOf(env, order!)
    expect(balanceOf(env).gte(0)).toBe(true)
    expect(balanceOf(env).lt('0.000001')).toBe(true)
    // 成交照原价记，平台补的单独记一笔，数就是强平单上写的差额
    expect(fill).toMatchObject({ price: '800', pricing: { raw: '800' } })
    const cover = covered(env)
    expect(cover).toMatchObject([{ kind: 'platform_cover', note: '穿仓由平台承担', instrument: BTC }])
    near(order!.liquidation!.shortfall!, dec(cover[0]!.amount))
    consistent(env, '1000')
    expect(env.gateway.place(env.request(BTC, 'buy', '1'), 'ui')).toMatchObject({ ok: false, code: 'margin' })
  })

  it('几份仓位一起到线：逐份平，亏得最多的先平，总的不亏成负数', async () => {
    const env = await setupPaper('1000')
    env.place(BTC, 'buy', '10')
    env.print(BTC, 1000)
    env.place(ETH, 'sell', '9')
    env.print(ETH, 1000)
    env.print(BTC, 960)
    expect(forced(env)).toEqual([])
    env.print(BTC, 890)
    expect(forced(env).map((order) => order.instrument)).toEqual([BTC, ETH])
    expect(balanceOf(env).gte(0)).toBe(true)
    consistent(env, '1000')
  })

  it('部分成交留下不足一步的零头：强平一次清光，不留尾仓', async () => {
    const env = await setupPaper('1000', {}, undefined, { minQty: '0.001' })
    env.place(BTC, 'buy', '19', '1000')
    env.print(BTC, 1000, {}, { amount: 18.9995 })
    expect(netOf(env, BTC)).toBe('18.9995')
    for (const order of env.orders().filter(isLive)) env.gateway.cancel(order.id, 'ui')
    env.print(BTC, 940)
    expect(netOf(env, BTC)).toBe('0')
    const account = (env.ledger.queryAll({ kind: 'accounts' }) as Account[]).find((row) => row.id === env.account)!
    expect(account.pendingLiquidations ?? []).toEqual([])
    consistent(env, '1000')
  })

  it('别的全仓仓位行情断着：这个账户先不强平，等那边恢复', async () => {
    const env = await setupPaper('1000')
    env.place(BTC, 'buy', '10')
    env.print(BTC, 1000)
    env.place(ETH, 'buy', '9')
    env.print(ETH, 1000)
    env.feedUp(ETH, false)
    env.print(BTC, 890)
    expect(forced(env)).toEqual([])
    env.feedUp(ETH, true)
    expect(forced(env)).toEqual([])
    env.print(ETH, 1000)
    expect(forced(env)).toHaveLength(2)
  })

  it('大仓位分档：在第 3 档以上先降两档，每降一次重算，没救回来再往下', async () => {
    const brackets: MaintenanceBracket[] = [
      { upTo: '20000', rate: '0.01', cum: '0' },
      { upTo: '40000', rate: '0.02', cum: '200' },
      { upTo: '80000', rate: '0.05', cum: '1400' },
      { upTo: null, rate: '0.1', cum: '5400' },
    ]
    const env = await long('6000', '100', brackets)
    let price = 1000
    while (forced(env).length === 0 && price > 900) env.print(BTC, (price -= 1))
    const [first] = forced(env)
    // 约 97,000 在第 4 档：降两档，减到第 2 档的上限 40,000 以内
    expect(first).toMatchObject({ liquidation: { partial: true } })
    const left = dec('100').minus(first!.qty)
    expect(left.times(price).lte('40000')).toBe(true)
    expect(left.plus('0.001').times(price).gt('40000')).toBe(true)
    consistent(env, '6000')
    expect(env.snapshot().reached).toBe(false)
  })
})

describe('逐仓', () => {
  async function isolated() {
    const env = await setupPaper('10000')
    expect(env.gateway.setMarginMode(env.account, BTC, 'isolated', 'ui')).toMatchObject({ ok: true })
    env.place(BTC, 'buy', '10')
    env.print(BTC, 1000)
    env.place(ETH, 'buy', '5')
    env.print(ETH, 1000)
    return env
  }

  it('只平这一份：别的仓位、别的品种的挂单都不动，亏损正好不超过这份的保证金', async () => {
    const env = await isolated()
    env.place(ETH, 'buy', '1', '900')
    env.place(BTC, 'buy', '1', '900')
    const before = balanceOf(env)
    const margin = dec(env.margin(BTC).initialMargin!)
    env.print(BTC, 953)
    expect(netOf(env, BTC)).toBe('0')
    expect(netOf(env, ETH)).toBe('5')
    expect(
      env
        .orders()
        .filter(isLive)
        .map((order) => order.instrument),
    ).toEqual([ETH])
    expect(before.minus(balanceOf(env)).lte(margin)).toBe(true)
    consistent(env, '10000')
  })

  it.each([800, 500, 100])('一步跌到 %s：亏损还是不超过这份的保证金', async (price) => {
    const env = await isolated()
    const before = balanceOf(env)
    const margin = dec(env.margin(BTC).initialMargin!)
    env.print(BTC, price)
    expect(before.minus(balanceOf(env)).lte(margin)).toBe(true)
    expect(Number(forced(env)[0]!.liquidation!.shortfall)).toBeGreaterThan(0)
    expect(netOf(env, ETH)).toBe('5')
    consistent(env, '10000')
  })
})

describe('止损和强平谁先到谁先', () => {
  const protect = (env: Env, stopLoss: string) =>
    expect(env.gateway.setProtection(env.account, BTC, { stopLoss }, 'ui')).toMatchObject({ ok: true })

  it('止损在强平价外侧：止损先成交，没有强平', async () => {
    const env = await long()
    protect(env, '980')
    env.print(BTC, 979)
    expect(netOf(env, BTC)).toBe('0')
    expect(forced(env)).toEqual([])
  })

  it('止损比强平价还远：强平先到，止损跟着撤掉', async () => {
    const env = await long()
    protect(env, '900')
    env.print(BTC, 949)
    expect(forced(env)).toHaveLength(1)
    expect(env.orders().filter(isLive)).toEqual([])
    expect(env.orders().find((order) => order.exit?.leg === 'stopLoss')).toMatchObject({ state: 'canceled' })
  })

  it('一笔行情同时越过两个：路上先碰到的止损先平；价已经跌穿破产价时按强平，不亏成负数', async () => {
    const env = await long()
    protect(env, '980')
    env.print(BTC, 949)
    expect(forced(env)).toEqual([])
    expect(netOf(env, BTC)).toBe('0')
    const deep = await long()
    protect(deep, '980')
    deep.print(BTC, 800)
    expect(forced(deep)).toHaveLength(1)
    expect(balanceOf(deep).gte(0)).toBe(true)
  })
})

describe('旧价、断线', () => {
  it('断线时不强平；重连后的第一笔已经越线：当场强平，写明断线期间越过', async () => {
    const env = await long()
    env.feedUp(BTC, false)
    env.print(BTC, 1000, {}, { mark: 940, reference: true, oldTrades: true, unjudged: true })
    expect(forced(env)).toEqual([])
    env.feedUp(BTC, true)
    expect(forced(env)).toEqual([])
    env.print(BTC, 940)
    expect(forced(env)[0]).toMatchObject({ liquidation: { gap: true, mark: '940' } })
    expect(forced(env)[0]!.comment).toContain('断线期间越过')
  })

  it('断线期间越过又回来了：不强平；之后再越线不写断线', async () => {
    const env = await long()
    env.feedUp(BTC, false)
    env.feedUp(BTC, true)
    env.print(BTC, 1000)
    expect(forced(env)).toEqual([])
    env.print(BTC, 940)
    expect(forced(env)[0]!.liquidation).not.toHaveProperty('gap')
  })

  it('断线时下的市价平仓：重连后第一笔已经越线，按强平处理，平仓单跟着撤', async () => {
    const env = await long()
    env.feedUp(BTC, false)
    expect(env.gateway.close(env.account, BTC, 'ui')).toMatchObject({ ok: true })
    env.feedUp(BTC, true)
    env.print(BTC, 940)
    expect(forced(env)).toHaveLength(1)
    expect(env.orders().filter(isLive)).toEqual([])
    expect(netOf(env, BTC)).toBe('0')
  })

  it('服务重启：没有挂单、只有仓位也接着看；第一笔已经越线就强平，写明断线期间越过', async () => {
    const env = await long()
    env.gateway.dispose()
    await new Promise((resolve) => setTimeout(resolve, 20))
    const again = await setupPaper('1000', {}, undefined, { kept: env.port, at: env.now() + 60_000 })
    expect(netOf(again, BTC)).toBe('19')
    again.print(BTC, 940)
    expect(netOf(again, BTC)).toBe('0')
    expect(forced(again)[0]).toMatchObject({ liquidation: { gap: true } })
  })
})

describe('不该走这条路的', () => {
  it('交易所账户：同一个品种、同样到了强平线，场所一张单都收不到，台账里也没有强平单', async () => {
    const sent: VenueOrderIn[] = []
    const canceled: string[] = []
    const listeners = new Set<(instrument: string) => void>()
    let price = '1000'
    const now = (): MarketNow => ({ last: price, bid: price, ask: price, mark: price, stoppedAt: null })
    const stub = {
      id: 'stub',
      source: 'live',
      check: () => ({ ok: true }),
      now: () => T0,
      configure: () => {},
      submit: (order: VenueOrderIn) => {
        sent.push(order)
        return { ok: true, pending: true }
      },
      amend: () => ({ ok: true }),
      cancel: (id: string) => {
        canceled.push(id)
        return { ok: true }
      },
      restore: () => ({ ok: true }),
      knows: () => false,
      lastTime: () => T0,
      watch: () => {},
      lastPrice: () => price,
      marketNow: now,
      onPrice: (listener: (instrument: string) => void) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
      dispose: () => {},
      onUpdate: () => () => {},
    } as unknown as Venue
    const env = await setupPaper('1000', {}, undefined, { venues: [() => stub] })
    env.place(BTC, 'buy', '19')
    env.print(BTC, 1000)
    env.gateway.reports.snapshot(
      { provider: 'okx', ref: 'okx:1:live', env: 'live', name: 'OKX', currency: 'USDT' },
      {
        orders: [],
        fills: [
          {
            execId: 'x1',
            exchangeOrderId: null,
            instrument: BTC,
            side: 'buy',
            qty: '19',
            price: '1000',
            time: T0,
            fee: null,
            liquidity: null,
          },
        ],
        positions: [{ instrument: BTC, qty: '19', avgPrice: '1000' }] as never,
        balances: null,
        hedge: false,
        at: T0,
      },
    )
    const real = (env.ledger.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.source === 'live')!
    expect(netOf(env, BTC, real.id)).toBe('19')
    const stop = env.gateway.margin.watch(real.id, () => {})
    for (const next of [940, 800, 500]) {
      price = String(next)
      for (const listener of listeners) listener(BTC)
      env.print(BTC, next)
      env.gateway.margin.account(real.id)
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
    stop()
    // 模拟盘那份强平了；交易所那份原样
    expect(forced(env)).toHaveLength(1)
    expect(forced(env, real.id)).toEqual([])
    expect(netOf(env, BTC, real.id)).toBe('19')
    expect(sent).toEqual([])
    expect(canceled).toEqual([])
  })

  it('下单前的预估不会真的强平', async () => {
    const env = await setupPaper('1000')
    env.place(BTC, 'buy', '1', '1')
    env.print(BTC, 1000)
    await env.estimate(BTC, 'buy', '19')
    expect(forced(env)).toEqual([])
    expect(env.trades()).toEqual([])
  })
})

describe('回放', () => {
  const start = async (bar: boolean) => {
    const env = await setupPaper()
    if (bar) env.replay.barsOnly(BTC)
    env.replay.start(1, T0)
    const opened = env.gateway.openReplayAccount({
      name: '回放',
      currency: 'USDT',
      instrument: BTC,
      initialCash: '1000',
      commissionRate: '0.0005',
    })
    if (!opened.ok) throw new Error('开不了回放账户')
    const account = opened.id!
    let time = T0
    const bars = (...rows: [number, number, number, number, number?][]) =>
      env.replay.feedBars(
        BTC,
        rows.map(([open, high, low, close, volume = 1e9]): RawBar => {
          const row = { time, end: time + 60_000, open, high, low, close, volume }
          time += 60_000
          return row
        }),
      )
    const ticks = (...prices: number[]) =>
      env.replay.feed(
        BTC,
        prices.map((price) => rawPrint((time += 1000), price, 1e9)),
      )
    const place = (request: Record<string, unknown>) =>
      expect(env.gateway.place({ account, instrument: BTC, ...request } as never, 'ui')).toMatchObject({ ok: true })
    const row = () => env.gateway.margin.account(account)!.positions[0]!
    return { env, account, bars, ticks, place, row }
  }

  it('K 线总量 4，止损和强平在每个路径点合计只能成交 1', async () => {
    const { env, account, bars, place } = await start(true)
    place({ side: 'buy', type: 'market', qty: '19' })
    bars([1000, 1000, 1000, 1000])
    place({ side: 'sell', type: 'stop', stopPrice: '980', qty: '19', reduceOnly: true })
    bars([950, 950, 950, 950, 4])
    const fills = env.trades().filter((trade) => trade.side === 'sell')
    expect(fills.map(({ time, qty }) => [time - T0, qty])).toEqual([
      [60_000, '1'],
      [80_000, '1'],
      [100_000, '1'],
      [119_999, '1'],
    ])
    expect(netOf(env, BTC, account)).toBe('15')
  })

  it('逐笔：同一批行情里开仓、跌过强平价，在那一笔强平，后面几笔不再管它', async () => {
    const { env, account, ticks, place } = await start(false)
    place({ side: 'buy', type: 'market', qty: '19' })
    ticks(1000, 990, 940, 900, 1000)
    const [order] = forced(env, account)
    expect(order).toMatchObject({ qty: '19', liquidation: { mark: '940', source: 'last' } })
    expect(order!.liquidation).not.toHaveProperty('gap')
    expect(netOf(env, BTC, account)).toBe('0')
    consistent(env, '1000', account)
  })

  it('K 线：按走法路径，价格走到强平价那一段就在强平价上平，不是最低价', async () => {
    const { env, account, bars, place, row } = await start(true)
    place({ side: 'buy', type: 'market', qty: '19' })
    bars([1000, 1001, 999, 1000])
    const shown = Number(row().liquidationPrice)
    bars([1000, 1002, 900, 990])
    const [order] = forced(env, account)
    expect(Math.abs(Number(order!.liquidation!.mark) - shown)).toBeLessThanOrEqual(0.1 + 1e-9)
    expect(netOf(env, BTC, account)).toBe('0')
    expect(balanceOf(env, account).gte(0)).toBe(true)
    consistent(env, '1000', account)
  })

  it.each([
    ['止损先到', '980', 0],
    ['强平先到', '920', 1],
  ])('K 线里%s', async (_, stopLoss, count) => {
    const { env, account, bars, place } = await start(true)
    place({ side: 'buy', type: 'market', qty: '19' })
    bars([1000, 1001, 999, 1000])
    expect(env.gateway.setProtection(account, BTC, { stopLoss }, 'ui')).toMatchObject({ ok: true })
    bars([1000, 1002, 900, 990])
    expect(forced(env, account)).toHaveLength(count)
    expect(netOf(env, BTC, account)).toBe('0')
    expect(env.orders().filter((order) => order.accountId === account && isLive(order))).toEqual([])
  })

  it.each([true, false])('逐仓止损 980，跳到 950.1：止损成交会穿破产价，按强平处理（K 线 %s）', async (byBar) => {
    const { env, account, bars, ticks, place } = await start(byBar)
    env.gateway.setMarginMode(account, BTC, 'isolated', 'ui')
    place({ side: 'buy', type: 'market', qty: '19' })
    if (byBar) bars([1000, 1001, 999, 1000])
    else ticks(1000)
    const before = balanceOf(env, account)
    env.gateway.setProtection(account, BTC, { stopLoss: '980' }, 'ui')
    if (byBar) bars([950.1, 951, 950, 950.5])
    else ticks(950.1)
    expect(forced(env, account)).toHaveLength(1)
    expect(balanceOf(env, account).gte(before.minus(950))).toBe(true)
    consistent(env, '1000', account)
  })

  it('K 线里开盘就跳过了强平价：按开盘价判断；穿仓不亏成负数', async () => {
    const { env, account, bars, place } = await start(true)
    place({ side: 'buy', type: 'market', qty: '19' })
    bars([1000, 1001, 999, 1000])
    bars([800, 810, 790, 800])
    expect(forced(env, account)[0]).toMatchObject({ liquidation: { mark: '800' } })
    expect(balanceOf(env, account).gte(0)).toBe(true)
    consistent(env, '1000', account)
  })

  it('K 线里路上先成交的加仓单把强平价抬高了：按抬高以后的强平价平', async () => {
    const { env, account, bars, place, row } = await start(true)
    place({ side: 'buy', type: 'market', qty: '10' })
    bars([1000, 1001, 999, 1000])
    const alone = Number(row().liquidationPrice)
    place({ side: 'buy', type: 'limit', qty: '5', price: '990' })
    bars([1000, 1002, alone + 5, alone + 6])
    const [order] = forced(env, account)
    expect(order).toMatchObject({ qty: '15' })
    expect(Number(order!.liquidation!.mark)).toBeGreaterThan(alone + 5)
    consistent(env, '1000', account)
  })

  it('空单同样：涨过强平价那一段平', async () => {
    const { env, account, bars, place, row } = await start(true)
    place({ side: 'sell', type: 'market', qty: '19' })
    bars([1000, 1001, 999, 1000])
    const shown = Number(row().liquidationPrice)
    bars([1000, 1100, 998, 1010])
    expect(Math.abs(Number(forced(env, account)[0]!.liquidation!.mark) - shown)).toBeLessThanOrEqual(0.1 + 1e-9)
    consistent(env, '1000', account)
  })

  it('退出再接着继续：没有挂单、只有仓位，退出那一段的行情也补着判断', async () => {
    const { env, account, ticks, place } = await start(false)
    place({ side: 'buy', type: 'market', qty: '19' })
    ticks(1000)
    env.replay.stop()
    env.replay.start(2, T0 + 600_000)
    expect(env.gateway.resumeReplayAccount(account)).toMatchObject({ ok: true })
    env.replay.feed(BTC, [rawPrint(T0 + 300_000, 940, 1e9), rawPrint(T0 + 400_000, 1000, 1e9)])
    expect(forced(env, account)[0]).toMatchObject({ createdAt: T0 + 300_000 })
  })
})

describe('随机', () => {
  it('价一跳一跳走：触发价跟仓位表上的强平价差不超过一跳；到线以后不留加仓挂单；账本对得上、不亏成负数', async () => {
    let seed = 17
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    const count = { cross: 0, isolated: 0, long: 0, short: 0, stop: 0 }
    for (let round = 0; round < 60; round += 1) {
      const cash = String(1000 + random(3000))
      const env = await setupPaper(cash)
      const mode = random(2) ? ('cross' as const) : ('isolated' as const)
      env.gateway.setMarginMode(env.account, BTC, mode, 'ui')
      const side = random(2) ? 'buy' : 'sell'
      const dir = side === 'buy' ? -1 : 1
      env.place(BTC, side, ((Number(cash) / 1000) * (12 + random(6))).toFixed(3))
      env.print(BTC, 1000)
      const withStop = random(3) === 0
      if (!withStop) env.place(BTC, side, '0.5', String(1000 + dir * (5 + random(200))))
      if (withStop)
        env.gateway.setProtection(env.account, BTC, { stopLoss: String(1000 + dir * (10 + random(90))) }, 'ui')
      let shown = env.margin(BTC).liquidationPrice
      let price = 10_000
      for (let step = 0; step < 1200 && netOf(env, BTC) !== '0'; step += 1) {
        shown = env.margin(BTC).liquidationPrice
        price += dir
        env.print(BTC, price / 10)
        const view = env.snapshot()
        expect(view.reached).toBe(false)
      }
      expect(netOf(env, BTC)).toBe('0')
      const [order] = forced(env)
      if (order) {
        count[mode] += 1
        count[side === 'buy' ? 'long' : 'short'] += 1
        expect(Math.abs(Number(order.liquidation!.mark) - Number(shown))).toBeLessThanOrEqual(0.1 + 1e-9)
        expect(env.orders().filter(isLive)).toEqual([])
      } else count.stop += 1
      expect(balanceOf(env).gte(0)).toBe(true)
      consistent(env, cash)
    }
    for (const value of Object.values(count)) expect(value).toBeGreaterThan(5)
  }, 120_000)

  it('乱跳的行情、几个品种、断线重连混着来：行情正常的账户不会停在到线状态，账本一直对得上', async () => {
    let seed = 29
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    const count = { forced: 0, gap: 0, shortfall: 0 }
    for (let round = 0; round < 150; round += 1) {
      const env = await setupPaper('3000')
      for (const ref of [BTC, ETH]) env.print(ref, 1000)
      if (random(2)) env.gateway.setMarginMode(env.account, ETH, 'isolated', 'ui')
      const up = new Map([
        [BTC, true],
        [ETH, true],
      ])
      /** 断开以后还没来过新行情的品种不在里面。 */
      const fresh = new Set([BTC, ETH])
      for (let step = 0; step < 40; step += 1) {
        const ref = [BTC, ETH][random(2)]!
        const action = random(10)
        if (action < 3) env.gateway.place(env.request(ref, random(2) ? 'buy' : 'sell', String(1 + random(25))), 'ui')
        else if (action < 5)
          env.gateway.place(
            env.request(ref, random(2) ? 'buy' : 'sell', String(1 + random(20)), String(900 + random(200))),
            'ui',
          )
        else if (action === 5) {
          up.set(ref, !up.get(ref))
          env.feedUp(ref, up.get(ref)!)
          fresh.delete(ref)
        } else if (up.get(ref)) {
          const price = 850 + random(300)
          env.print(ref, price, {}, { mark: price })
          fresh.add(ref)
        }
        const view = env.snapshot()
        // 价都是现在的：不会停在到线状态（到了当场就平），也就没有到了线还留着的加仓挂单
        if (view.positions.every((row) => fresh.has(row.ref))) expect(view.reached).toBe(false)
        if (forced(env).length === 0) continue
        // 平光以后不欠钱
        if (view.positions.length === 0) expect(balanceOf(env).toNumber()).toBeGreaterThanOrEqual(-1e-6)
      }
      consistent(env, '3000')
      for (const order of forced(env)) {
        count.forced += 1
        if (order.liquidation!.gap) count.gap += 1
        if (order.liquidation!.shortfall) count.shortfall += 1
      }
    }
    for (const value of Object.values(count)) expect(value).toBeGreaterThan(5)
  }, 120_000)
})
