// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { netRebalance } from './net-rebalance.ts'
import { simulateStrategy, type StrategyBar, type StrategyIntentInput, type StrategySettings } from './strategy-sim.ts'

const SETTINGS: StrategySettings = {
  initialCapital: 10_000,
  commissionPercent: 1,
  slippageTicks: 2,
  tickSize: '0.5',
  qtyStep: '0',
  qtyType: 'fixed',
  qtyValue: 1,
}
const barsOf = (opens: number[]): StrategyBar[] =>
  opens.map((open, at) => ({ time: at * 60_000, open, high: open + 3, low: open - 3, close: open, volume: 1e6 }))

/** 脚本的写法：目标仓位变了就全平再全开（tsmom.ts）。 */
const intentsOf = (targets: number[], signal = 0): StrategyIntentInput[] =>
  targets.flatMap((qty, bar) => {
    const held = targets[bar - 1] ?? 0
    if (qty === held) return []
    return [
      ...(held > 0 ? [{ bar, kind: 'close' as const, signal }] : []),
      ...(qty > 0 ? [{ bar, kind: 'entry' as const, signal, direction: 1 as const, qty }] : []),
    ]
  })
const run = (opens: number[], targets: number[], settings = SETTINGS) => {
  const bars = barsOf(opens)
  const raw = simulateStrategy(bars, intentsOf(targets), settings)
  return { raw, net: netRebalance(bars, raw, settings, intentsOf(targets)) }
}

/** 引擎的口径，另写一份：下一根开盘按「目标 − 现有」下一张单，手续费和滑点只按这个差收；从空到空算一笔。 */
function engine(opens: number[], targets: number[], settings = SETTINGS) {
  const slip = Number(settings.tickSize) * settings.slippageTicks
  let [cash, held, fees, closed, worse] = [settings.initialCapital, 0, 0, 0, 0]
  const equity = opens.map((open, at) => {
    const delta = (targets[at - 1] ?? 0) - held
    if (delta !== 0) {
      const price = open + Math.sign(delta) * slip
      const fee = (Math.abs(delta) * price * settings.commissionPercent) / 100
      cash -= delta * price + fee
      fees += fee
      worse += Math.abs(delta) * slip
      held += delta
      if (held === 0) closed++
    }
    return cash + held * open
  })
  return { equity, fees, closed, worse }
}

describe('同向调仓按净变化量算', () => {
  it('手算：10 手加到 12 手只买 2 手，减到 5 手只卖 7 手，清空才算一笔平仓', () => {
    const { raw, net } = run([100, 100, 110, 120, 130, 130], [10, 12, 5, 0, 0, 0])
    expect(raw.trades).toHaveLength(3)
    // 每跳 0.5、2 跳：买贵 1，卖便宜 1。
    expect(net.fills.map(({ bar, side, qty, price, role }) => [bar, side, qty, price, role])).toEqual([
      [1, 'buy', 10, 101, 'entry'],
      [2, 'buy', 2, 111, 'entry'],
      [3, 'sell', 7, 119, 'exit'],
      [4, 'sell', 5, 129, 'exit'],
    ])
    const fees = [10 * 101, 2 * 111, 7 * 119, 5 * 129].map((value) => value / 100)
    expect(net.fills.map((fill) => fill.commission)).toEqual(fees)
    const fee = 10.1 + 2.22 + 8.33 + 6.45
    const gross = 7 * 119 + 5 * 129 - 10 * 101 - 2 * 111
    expect(net.trades).toHaveLength(1)
    const trade = net.trades[0]!
    expect(trade).toMatchObject({ id: 0, entryBar: 1, exitBar: 4, quantity: 12, open: false, exitReason: 'signal' })
    expect(trade.commission).toBeCloseTo(fee, 9)
    expect(trade.pnl).toBeCloseTo(gross - fee, 9)
    expect(trade.entryPrice).toBeCloseTo((10 * 101 + 2 * 111) / 12, 9)
    expect(trade.exitPrice).toBeCloseTo((7 * 119 + 5 * 129) / 12, 9)
    expect(net.equity.at(-1)).toBeCloseTo(10_000 + gross - fee, 9)
    expect(net.costs.commission).toBeCloseTo(fee, 9)
    expect(net.costs.slippage).toBeCloseTo(10 + 2 + 7 + 5, 9)
    // 第 2 根最高 113：12 手的浮盈 1356 − 花掉的 1232；第 3 根最高 123：5 手 615 + 卖得 833 − 1232 = 216。
    expect(trade.maxRunup).toBeCloseTo(216, 9)
  })

  it('随机的目标仓位：权益、手续费、滑点、平仓笔数都跟按仓位差下单一样', () => {
    let seed = 11
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
    for (let round = 0; round < 20; round++) {
      const opens = Array.from({ length: 300 }, () => 100 + Math.floor(next() * 40))
      const targets = opens.map(() => (next() < 0.25 ? 0 : 1 + Math.floor(next() * 9)))
      const { net, raw } = run(opens, targets)
      const want = engine(opens, targets)
      net.equity.forEach((value, at) => expect(value).toBeCloseTo(want.equity[at]!, 6))
      expect(net.costs.commission).toBeCloseTo(want.fees, 6)
      expect(net.costs.slippage).toBeCloseTo(want.worse, 6)
      expect(net.trades.filter((trade) => !trade.open)).toHaveLength(want.closed)
      expect(net.trades.length).toBeLessThan(raw.trades.length)
      expect(net.trades.reduce((sum, trade) => sum + trade.pnl, 0)).toBeCloseTo(want.equity.at(-1)! - 10_000, 6)
      expect(net.fills.every((fill) => net.trades[fill.trade] !== undefined)).toBe(true)
    }
  })

  it('一张单分几次、跨几根成交：重叠的量全抵掉，只按差额收费', () => {
    // 每根的量分四份成交。费率 0.1%，价格都是 100。
    const settings = { ...SETTINGS, commissionPercent: 0.1, slippageTicks: 0 }
    for (const [from, to, volume] of [
      [10, 11, 1e6],
      [10, 11, 20],
      [10, 11, 8], // 平仓跨两根
      [20, 21, 20], // 平仓刚好用完一根，进场从下一根开始
      [11, 10, 8],
      [10, 3, 8],
    ] as const) {
      const targets = [from, from, from, from, to, to, to, to, to, 0, 0, 0, 0, 0]
      const bars = targets.map((_, i) => ({ time: i * 60_000, open: 100, high: 100, low: 100, close: 100, volume }))
      const intents = intentsOf(targets)
      const net = netRebalance(bars, simulateStrategy(bars, intents, settings), settings, intents)
      // 手算：建仓、差额、清空各收 0.1%。10→11 是 1.0 + 0.1 + 1.1 = 2.2，跟量够不够无关。
      const fee = (from + Math.abs(to - from) + to) * 0.1
      const label = `${from}→${to}，每根量 ${volume}`
      expect(net.costs.commission, label).toBeCloseTo(fee, 9)
      expect(net.equity.at(-1), label).toBeCloseTo(10_000 - fee, 9)
      expect(net.trades, label).toHaveLength(1)
      expect(net.trades[0], label).toMatchObject({ quantity: Math.max(from, to), open: false })
      const middle = net.fills.filter((fill) => fill.bar >= 5 && fill.bar < 10)
      const signed = middle.reduce((sum, fill) => sum + (fill.side === 'buy' ? fill.qty : -fill.qty), 0)
      expect(signed, label).toBeCloseTo(to - from, 9)
      expect(new Set(middle.map((fill) => fill.side)).size, label).toBe(1)
    }
  })

  it('减仓分几次成交、价格各不相同：跟直接下差额那张单拿到的价一样', () => {
    const settings = { ...SETTINGS, slippageTicks: 0 }
    const bars = barsOf([100, 100, 100, 100, 110, 110, 110]).map((bar) => ({ ...bar, volume: 20 }))
    for (const [from, to] of [
      [13, 10],
      [19, 4],
    ] as const) {
      const intents = intentsOf(bars.map((_, at) => (at < 3 ? from : to)))
      const net = netRebalance(bars, simulateStrategy(bars, intents, settings), settings, intents)
      const direct = simulateStrategy(
        bars,
        [{ bar: 3, kind: 'entry', signal: 0, direction: -1, qty: from - to }],
        settings,
      )
      const pick = (fills: typeof net.fills) => fills.map(({ bar, side, qty, price }) => ({ bar, side, qty, price }))
      expect(pick(net.fills.filter((fill) => fill.bar >= 4)), `${from}→${to}`).toEqual(pick(direct.fills))
    }
  })

  it('平仓信号之后隔一根才进场：进场单下之前已经成交的平仓照收', () => {
    // 每根最多成交 8 手。第 3 根收盘平 10 手，第 4 根成交 8；第 4 根收盘又要 10 手，这时还剩 2 手没平。
    const settings = { ...SETTINGS, commissionPercent: 0.1, slippageTicks: 0 }
    const targets = [10, 10, 10, 0, 10, 10, 10, 10]
    const bars = targets.map((_, i) => ({ time: i * 60_000, open: 100, high: 100, low: 100, close: 100, volume: 8 }))
    const intents = intentsOf(targets)
    const net = netRebalance(bars, simulateStrategy(bars, intents, settings), settings, intents)
    // 建仓 10 + 平掉 8 + 买回 8；没平的 2 手不动。
    expect(net.costs.commission).toBeCloseTo((10 + 8 + 8) * 0.1, 9)
  })

  it('量小，前一个进场信号没成交就撤了：按后来真正成交的那个进场信号算', () => {
    // 每根最多成交 4 手，手上 12 手。第 5 根收盘要调到 13 手，第 6 根改成清空（13 手那张还没成交），第 7 根又要 12 手。
    // 第 6、7 根各卖掉 4 手是真卖；第 7 根下单时还剩 4 手没平，这 4 手不动。
    const settings = { ...SETTINGS, commissionPercent: 0.1, slippageTicks: 0 }
    const targets = [12, 12, 12, 12, 12, 13, 0, 12, 12, 12, 12, 12, 12]
    const bars = targets.map((_, i) => ({ time: i * 60_000, open: 100, high: 100, low: 100, close: 100, volume: 4 }))
    const intents = intentsOf(targets)
    const net = netRebalance(bars, simulateStrategy(bars, intents, settings), settings, intents)
    // 建仓 12 + 卖 8 + 买回 8。
    expect(net.costs.commission).toBeCloseTo((12 + 8 + 8) * 0.1, 9)
    expect(net.trades).toHaveLength(1)
  })

  it('最后还拿着的算未平，中途减的那部分盈亏也在里面', () => {
    const { net } = run([100, 100, 120, 130], [10, 4, 4, 4])
    const fee = (10 * 101 + 6 * 119) / 100
    expect(net.trades).toHaveLength(1)
    expect(net.trades[0]).toMatchObject({ open: true, exitBar: null, exitReason: null })
    expect(net.trades[0]!.pnl).toBeCloseTo(6 * 119 + 4 * 130 - 10 * 101 - fee, 9)
  })

  it('反手、换了信号、隔了一根、没有同向调仓、A 股：照原样', () => {
    const bars = barsOf([100, 100, 110, 120, 130, 130])
    const same = (intents: StrategyIntentInput[], settings = SETTINGS) => {
      const raw = simulateStrategy(bars, intents, settings)
      expect(raw.trades.length).toBeGreaterThan(1)
      expect(netRebalance(bars, raw, settings, intents)).toBe(raw)
    }
    const enter = (bar: number, direction: 1 | -1, signal = 0) =>
      ({ bar, kind: 'entry', signal, direction, qty: 200 }) as const
    const leave = (bar: number, signal = 0) => ({ bar, kind: 'close', signal }) as const
    same([enter(0, 1), enter(1, -1)])
    same([enter(0, 1), leave(1), enter(1, 1, 1)])
    same([enter(0, 1), leave(1), enter(2, 1)])
    const ashare = {
      settlement: 'T+0' as const,
      lot: { min: 100, step: 100 },
      fees: { commissionRate: 0.0003, commissionMin: 5, stampRate: 0, transferRate: 0 },
      limits: [],
      days: [0, 1, 2, 3, 4, 5],
    }
    same([enter(0, 1), leave(1), enter(1, 1)], { ...SETTINGS, ashare })
  })
})
