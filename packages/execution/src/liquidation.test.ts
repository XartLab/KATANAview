// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec, type Trade } from '@katanaview/ledger'
import { why } from '@katanaview/ledger/testing'
import { accountMargin, type AccountMarginIn, type MarginInstrumentIn } from './margin.ts'
import type { MaintenanceBracket } from './margin-rules.ts'
import { BTC, ETH, setupPaper as setup, SPOT } from './test-paper.ts'

// 强平价对不对（#3255 同一轮）：拿「把价格推到那里，权益是不是正好掉到维持保证金」来核对，不拿另一条强平公式核对。
// 另外核对：下单前的预估等于成交后仓位上的；模拟盘按品种和挂单 / 吃单收费，逐笔对到分。

/** 把一个品种的价推到 price，按那一刻的权益和维持保证金看该不该强平。 */
function breached(input: AccountMarginIn, ref: string, price: string): boolean {
  const instruments = new Map(input.instruments)
  instruments.set(ref, { ...instruments.get(ref)!, mark: price })
  const out = accountMargin({ ...input, instruments })
  const mine = out.positions.find((row) => row.ref === ref)!
  if (mine.mode === 'isolated') return dec(mine.initialMargin!).plus(mine.unrealized!).lte(mine.maintenanceMargin!)
  const cross = out.positions.filter((row) => row.mode === 'cross')
  const equity = cross.reduce((sum, row) => sum.plus(row.unrealized!), dec(out.balance!).minus(out.isolatedMargin!))
  return equity.lte(cross.reduce((sum, row) => sum.plus(row.maintenanceMargin!), dec('0')))
}

const BRACKETS: readonly MaintenanceBracket[] = [
  { upTo: '50000', rate: '0.004', cum: '0' },
  { upTo: '250000', rate: '0.005', cum: '50' },
  { upTo: null, rate: '0.01', cum: '1300' },
]

describe('强平价和真的到线的那个价对得上', () => {
  it('随机仓位、杠杆、多空、全仓多品种、逐仓、跨档：差不超过一跳', () => {
    let seed = 20261227
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    let checked = 0
    let crossed = 0
    for (let round = 0; round < 400; round += 1) {
      const refs = [BTC, ETH, 'SOLUSDT.P'].slice(0, 1 + Math.floor(random() * 3))
      const instruments = new Map<string, MarginInstrumentIn>()
      const positions = refs.map((ref) => {
        const entry = (ref === BTC ? 60000 : ref === ETH ? 2500 : 150) * (0.9 + random() * 0.2)
        const mark = entry * (0.99 + random() * 0.02)
        instruments.set(ref, {
          ref,
          contractSize: random() < 0.5 ? '1' : '0.01',
          mode: random() < 0.6 ? 'cross' : 'isolated',
          leverage: 1 + Math.floor(random() * 50),
          brackets: BRACKETS,
          mark: mark.toFixed(2),
        })
        const size = (10_000 + random() * 600_000) / entry / Number(instruments.get(ref)!.contractSize)
        return { ref, qty: `${random() < 0.5 ? '' : '-'}${size.toFixed(3)}`, entry: entry.toFixed(2) }
      })
      const input: AccountMarginIn = {
        balance: (20_000 + random() * 300_000).toFixed(2),
        instruments,
        positions,
        orders: [],
      }
      for (const row of accountMargin(input).positions) {
        const tick = 0.01
        if (row.liquidationPrice === null) {
          // 说「不会触发」的：多头跌到只剩一跳也没到线
          expect(Number(row.qty)).toBeGreaterThan(0)
          expect(breached(input, row.ref, '0.0001')).toBe(false)
          continue
        }
        const at = Number(row.liquidationPrice)
        const away = Number(row.qty) > 0 ? tick : -tick
        expect(breached(input, row.ref, (at - away).toFixed(6))).toBe(true)
        expect(breached(input, row.ref, (at + away).toFixed(6))).toBe(false)
        checked += 1
        if (Number(row.qty) < 0) crossed += 1
      }
    }
    expect(checked).toBeGreaterThan(300)
    expect(crossed).toBeGreaterThan(100)
  })

  it('全仓、权益 100 万、多 0.01 BTC：跌到 0 也不会强平，不是 4.5% 之外', async () => {
    const env = await setup()
    env.print(BTC, 64000)
    env.gateway.positions(env.account)
    env.place(BTC, 'buy', '0.01')
    env.print(BTC, 64000)
    expect(env.margin(BTC)).toMatchObject({
      mode: 'cross',
      leverage: 20,
      initialMargin: '32',
      maintenanceMargin: '2.56',
      liquidationPrice: null,
      liquidationReason: 'never',
    })
    expect((await env.estimate(BTC, 'buy', '0.01')).row).toMatchObject({
      liquidationPrice: null,
      liquidationReason: 'never',
    })
    // 空头涨得到，但要涨到天上
    expect(Number((await env.estimate(BTC, 'sell', '0.03')).row!.liquidationPrice)).toBeGreaterThan(40_000_000)
  })

  it('保证金率是权益 ÷（维持保证金 + 平仓手续费）：全仓按整个账户，逐仓按本份', async () => {
    const env = await setup('10000')
    env.gateway.setMarginMode(env.account, ETH, 'isolated', 'ui')
    env.place(BTC, 'buy', '1')
    env.print(BTC, 64000)
    env.place(ETH, 'buy', '10')
    env.print(ETH, 2500)
    const view = env.gateway.margin.account(env.account)!
    const btc = env.margin(BTC)
    const eth = env.margin(ETH)
    expect(eth).toMatchObject({ mode: 'isolated', initialMargin: '1250', crossPeers: 0 })
    expect(btc.crossPeers).toBe(0)
    expect(Number(btc.marginRatio)).toBeCloseTo((Number(view.balance) - 1250) / (256 + 32), 9)
    expect(Number(eth.marginRatio)).toBeCloseTo(1250 / (100 + 12.5), 9)
  })

  it('没有余额、没有现价：写原因，不编数', () => {
    const instruments = new Map([
      [BTC, { ref: BTC, contractSize: '1', mode: 'cross' as const, leverage: 20, brackets: BRACKETS, mark: '60000' }],
    ])
    const input = { balance: null, instruments, positions: [{ ref: BTC, qty: '1', entry: '60000' }], orders: [] }
    expect(accountMargin(input).positions[0]).toMatchObject({ liquidationPrice: null, liquidationReason: 'noFunds' })
    instruments.set(BTC, { ...instruments.get(BTC)!, mark: null as never })
    expect(accountMargin({ ...input, balance: '1000' }).positions[0]).toMatchObject({
      liquidationPrice: null,
      liquidationReason: 'noPrice',
    })
  })
})

describe('下单前的预估等于成交后仓位上的强平价（同一个成交价，差不超过一跳）', () => {
  const near = (a: string | null, b: string | null, tick: number) =>
    expect(Math.abs(Number(a) - Number(b))).toBeLessThanOrEqual(tick + 1e-9)

  it.each(['cross', 'isolated'] as const)('%s：开仓、加仓、减仓、反手', async (mode) => {
    const env = await setup('5000')
    env.gateway.setMarginMode(env.account, BTC, mode, 'ui')
    // 第一笔限价给参考价：还没有最新价时按这张单的价估
    for (const [side, qty, price] of [
      ['buy', '0.5', 64000],
      ['buy', '0.3', 63500],
      ['sell', '0.2', 64100],
      ['sell', '1.2', 64200],
      ['sell', '0.1', 64600],
    ] as const) {
      env.gateway.check(env.request(BTC, 'buy', '0.001', '1'))
      env.print(BTC, price)
      const before = (await env.estimate(BTC, side, qty)).row!
      env.place(BTC, side, qty)
      env.print(BTC, price)
      expect(before.liquidationPrice).not.toBeNull()
      near(before.liquidationPrice, env.margin(BTC).liquidationPrice, 0.1)
    }
  })

  it('全仓另有仓位时，预估也算上它，并数得出有几个', async () => {
    const env = await setup('8000')
    env.place(ETH, 'sell', '20')
    env.print(ETH, 2500)
    env.gateway.check(env.request(BTC, 'buy', '0.5', '60000'))
    env.print(BTC, 64000)
    const before = (await env.estimate(BTC, 'buy', '0.5')).row!
    env.place(BTC, 'buy', '0.5')
    env.print(BTC, 64000)
    near(before.liquidationPrice, env.margin(BTC).liquidationPrice, 0.1)
    expect(before.crossPeers).toBe(1)
    expect(env.margin(BTC).crossPeers).toBe(1)
  })

  it('票据里选了别的模式和杠杆、还没存进账户：按选的估', async () => {
    const env = await setup('100000')
    const order = {
      account: env.account,
      instrument: BTC,
      side: 'buy' as const,
      type: 'limit' as const,
      qty: '0.5',
      price: '64000',
    }
    const picked = await env.gateway.margin.estimate(order, { mode: 'isolated', leverage: 10 })
    if ('ok' in picked) throw new Error(why(picked))
    // 逐仓 10 倍：64000 × 0.9 ÷（1 − 0.4% − 吃单 0.05%）
    const row = picked.after!.positions[0]!
    near(row.liquidationPrice, String((64000 * 0.9) / 0.9955), 0.1)
    expect(row.initialMargin).toBe('3200')
    expect(env.gateway.margin.setting(env.account, BTC)).toMatchObject({ mode: 'cross', leverage: 20 })
  })
})

describe('模拟盘按品种和挂单 / 吃单收费（#3255，OKX 普通档）', () => {
  const fee = (trade: Trade) => trade.fees.reduce((sum, item) => sum + Number(item.amount), 0)

  it('新账户：现货 0.08% / 0.10%，永续 0.02% / 0.05%，逐笔对到分', async () => {
    const env = await setup()
    for (const [instrument, taker, maker] of [
      [BTC, 0.0005, 0.0002],
      [SPOT, 0.001, 0.0008],
    ] as const) {
      env.place(instrument, 'buy', '0.5')
      env.print(instrument, 64000)
      // 挂在下面等：先看到盘口在上方，再被穿过去
      env.place(instrument, 'buy', '0.25', '63000')
      env.print(instrument, 63500, { bid: 63499, ask: 63500 })
      env.print(instrument, 62900, { bid: 62900, ask: 62950 })
      const [first, second] = env.trades().filter((trade) => trade.instrument === instrument)
      expect(first!.liquidity).toBe('taker')
      expect(fee(first!)).toBeCloseTo(32000 * taker, 6)
      expect(second!.liquidity).toBe('maker')
      expect(fee(second!)).toBeCloseTo(Number(second!.price) * 0.25 * maker, 6)
    }
  })

  it('以前开的账户没有分档：照原来的单一费率收，改了才变', async () => {
    const env = await setup('1000000', { commissionRate: '0.001' })
    env.place(BTC, 'buy', '0.5')
    env.print(BTC, 64000)
    expect(fee(env.trades()[0]!)).toBeCloseTo(32, 6)
    const changed = env.gateway.updatePaperSettings(env.account, {
      fees: { spot: { maker: '0.001', taker: '0.001' }, perp: { maker: '0.0002', taker: '0.0005' } },
    })
    expect(changed.ok).toBe(true)
    env.place(BTC, 'buy', '0.5')
    env.print(BTC, 64000)
    expect(env.trades().map(fee)).toEqual([32, 16])
  })

  it('越界的费率不收', async () => {
    const env = await setup()
    const bad = env.gateway.updatePaperSettings(env.account, {
      fees: { spot: { maker: '0.001', taker: '0.001' }, perp: { maker: '0.5', taker: '0.0005' } },
    })
    expect(bad.ok).toBe(false)
  })
})
