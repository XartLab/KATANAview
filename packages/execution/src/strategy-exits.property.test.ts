// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { dec } from '@katanaview/ledger'
import { barPath } from './matching.ts'
import { simulateStrategy, type StrategyBar, type StrategyIntentInput, type StrategySettings } from './strategy-sim.ts'

// 离场规则的性质测试（#3039，fast-check）：随机走出一段守涨跌停的 K 线（价都在前收 ±10% 之内，有一字跌停、有跳空），
// 随机的进出场意图、止损止盈与最长持有、滑点跳数、日内分几根，查三条不管什么行情都该成立的事：
//  1. 没被推迟的止损，成交价不优于触发价（多头：不高于止损线）。推迟的（T+1、跌停）是下一根开盘价，可能更好，不在此列。
//  2. 不在跌停封死的地方卖出：卖价不低于当天跌停价；一字跌停（最高价也在跌停价上）的那根没有卖出；开盘就在跌停价上的那根，只有收盘已离开跌停价的到期卖出。
//  3. T+1：同一个交易日里买进的，当天不卖（每天卖出的量不超过那天开盘前的持仓）。

const MINUTE = 60_000
const cents = (value: number) => Math.round(value * 100) / 100

type Day = { bars: number; seal: 'none' | 'down' | 'up'; drift: number[] }

const dayArb: fc.Arbitrary<Day> = fc.record({
  bars: fc.integer({ min: 1, max: 3 }),
  seal: fc.constantFrom<'none' | 'down' | 'up'>('none', 'none', 'none', 'down', 'up'),
  // 每根相对前收的涨跌（‰），夹到 ±10% 以内。
  drift: fc.array(fc.integer({ min: -120, max: 120 }), { minLength: 4, maxLength: 12 }),
})

/** 一段守涨跌停的 K 线与它的涨跌停价、日序号。 */
function market(days: Day[]) {
  const bars: StrategyBar[] = []
  const limits: ({ up: number; down: number } | null)[] = []
  const dayIndex: number[] = []
  let previous = 10
  days.forEach((day, d) => {
    const up = cents(previous * 1.1)
    const down = cents(previous * 0.9)
    const clamp = (value: number) => Math.min(up, Math.max(down, cents(value)))
    let last = previous
    for (let k = 0; k < day.bars; k++) {
      const pick = (at: number) => clamp(previous * (1 + (day.drift[(k * 4 + at) % day.drift.length] ?? 0) / 1000))
      let open = pick(0)
      let close = pick(1)
      let high = Math.max(open, close, pick(2))
      let low = Math.min(open, close, pick(3))
      if (day.seal === 'down') open = high = low = close = down
      if (day.seal === 'up') open = high = low = close = up
      bars.push({ time: bars.length * MINUTE + d * 86_400_000, open, high, low, close, volume: 1_000_000 })
      // 第一天没有前收：不拦（同服务一侧的 ashareBarLimits）。
      limits.push(d === 0 ? null : { up, down })
      dayIndex.push(d)
      last = close
    }
    previous = last
  })
  return { bars, limits, days: dayIndex }
}

const intentArb = (count: number): fc.Arbitrary<StrategyIntentInput[]> =>
  fc
    .array(
      fc.oneof(
        fc.record({ bar: fc.nat(count - 1), kind: fc.constant('entry' as const), signal: fc.constant(0) }),
        fc.record({ bar: fc.nat(count - 1), kind: fc.constant('closeAll' as const) }),
      ),
      { maxLength: 8 },
    )
    .map((list) =>
      list.map((item) =>
        item.kind === 'entry' ? { ...item, direction: 1 as const, qty: 100 } : { bar: item.bar, kind: item.kind },
      ),
    )

const settingsArb = fc.record({
  stopLoss: fc.option(fc.integer({ min: 1, max: 15 }), { nil: null }),
  takeProfit: fc.option(fc.integer({ min: 1, max: 20 }), { nil: null }),
  maxHold: fc.option(fc.integer({ min: 1, max: 5 }), { nil: null }),
  slippage: fc.integer({ min: 0, max: 5 }),
  settlement: fc.constantFrom<'T+0' | 'T+1'>('T+1', 'T+1', 'T+0'),
})

const scenario = fc
  .array(dayArb, { minLength: 3, maxLength: 12 })
  .map(market)
  .chain((m) => fc.record({ market: fc.constant(m), intents: intentArb(m.bars.length), options: settingsArb }))

type Scenario = {
  market: ReturnType<typeof market>
  intents: StrategyIntentInput[]
  options: {
    stopLoss: number | null
    takeProfit: number | null
    maxHold: number | null
    slippage: number
    settlement: 'T+0' | 'T+1'
  }
}

function run({ market: m, intents, options }: Scenario) {
  const settings: StrategySettings = {
    initialCapital: 1_000_000,
    commissionPercent: 0,
    slippageTicks: options.slippage,
    tickSize: '0.01',
    qtyStep: '0',
    qtyType: 'fixed',
    qtyValue: 100,
    ashare: {
      settlement: options.settlement,
      lot: { min: 100, step: 100 },
      limits: m.limits,
      days: m.days,
      fees: { commissionRate: 0.00025, commissionMin: 5, stampRate: 0.0005, transferRate: 0.00001 },
    },
    exits: { stopLossPercent: options.stopLoss, takeProfitPercent: options.takeProfit, maxHoldDays: options.maxHold },
  }
  return simulateStrategy(m.bars, intents, settings)
}

const RUNS = { numRuns: 400 }

describe('离场规则的性质（fast-check）', () => {
  it('没被推迟的止损，成交价不优于触发价', () => {
    fc.assert(
      fc.property(scenario, (input) => {
        for (const trade of run(input).trades) {
          if (trade.exitReason !== 'stop-loss' || trade.exitDeferred !== null) continue
          expect(trade.exitTrigger).not.toBeNull()
          expect(trade.exitPrice!).toBeLessThanOrEqual(trade.exitTrigger! + 1e-9)
        }
      }),
      RUNS,
    )
  })

  it('不在跌停封死的地方卖出', () => {
    fc.assert(
      fc.property(scenario, (input) => {
        const { bars, limits } = input.market
        const result = run(input)
        for (const fill of result.fills) {
          if (fill.side !== 'sell') continue
          const limit = limits[fill.bar]
          const bar = bars[fill.bar]!
          if (!limit) continue
          expect(fill.price).toBeGreaterThanOrEqual(limit.down - 1e-9)
          expect(bar.high <= limit.down, `第 ${fill.bar} 根一字跌停却卖出了`).toBe(false)
          // 开盘就在跌停价上的那根，开盘卖不出；只有到期在收盘（收盘已不在跌停价上）能卖。
          if (bar.open <= limit.down) {
            expect(result.trades[fill.trade]?.exitReason, `第 ${fill.bar} 根开盘跌停却卖出了`).toBe('max-hold')
            expect(bar.close).toBeGreaterThan(limit.down)
          }
        }
      }),
      RUNS,
    )
  })

  it('T+1：当天买进的当天不卖（每天卖出的量不超过当天开盘前的持仓）', () => {
    fc.assert(
      fc.property(scenario, (input) => {
        if (input.options.settlement !== 'T+1') return
        const { days } = input.market
        let position = 0
        let day = -1
        let opening = 0
        let sold = 0
        for (const fill of run(input).fills) {
          const today = days[fill.bar]!
          if (today !== day) {
            day = today
            opening = position
            sold = 0
          }
          if (fill.side === 'buy') position += fill.qty
          else {
            sold += fill.qty
            position -= fill.qty
            expect(sold, `第 ${fill.bar} 根卖出，当天开盘前只有 ${opening}`).toBeLessThanOrEqual(opening)
          }
        }
      }),
      RUNS,
    )
  })
})

// #3041 审阅的两条：量不够、T+0（不带 A 股约束）时，进场那一根的成交与止损。
// 进场单只有一张、从这一根的开盘起按路径点吃量（B2），所以从这根买进的总量能算出进场最后一次成交在第几个路径点。
describe('进场那根的量与路径（fast-check）', () => {
  const MIN = 60_000
  const oneBar = fc.record({
    open: fc.integer({ min: 900, max: 1100 }),
    up: fc.integer({ min: 0, max: 150 }),
    down: fc.integer({ min: 0, max: 150 }),
    close: fc.integer({ min: 0, max: 100 }),
    volume: fc.integer({ min: 40, max: 1200 }),
    qty: fc.integer({ min: 1, max: 12 }).map((lots) => lots * 100),
    stop: fc.integer({ min: 1, max: 15 }),
  })
  function make(item: {
    open: number
    up: number
    down: number
    close: number
    volume: number
    qty: number
    stop: number
  }) {
    const open = item.open / 100
    const high = (item.open + item.up) / 100
    const low = (item.open - item.down) / 100
    const close = low + ((high - low) * item.close) / 100
    const bars: StrategyBar[] = [
      { time: 0, open, high: open, low: open, close: open, volume: 1_000_000 },
      { time: MIN, open, high, low, close, volume: item.volume },
      { time: 2 * MIN, open: close, high: close, low: close, close, volume: 1_000_000 },
    ]
    const result = simulateStrategy(bars, [{ bar: 0, kind: 'entry', signal: 0, direction: 1, qty: item.qty }], {
      initialCapital: 1_000_000,
      commissionPercent: 0,
      slippageTicks: 0,
      tickSize: '0.01',
      qtyStep: '0',
      qtyType: 'fixed',
      qtyValue: item.qty,
      exits: { stopLossPercent: item.stop, takeProfitPercent: null, maxHoldDays: null },
    })
    return { bars, result }
  }

  it('同一根累计成交（买加卖）不超过这根的成交量', () => {
    fc.assert(
      fc.property(oneBar, (item) => {
        const { bars, result } = make(item)
        bars.forEach((bar, index) => {
          const traded = result.fills.filter((fill) => fill.bar === index).reduce((sum, fill) => sum + fill.qty, 0)
          expect(traded).toBeLessThanOrEqual(bar.volume + 1e-9)
        })
      }),
      RUNS,
    )
  })

  it('保护单只用进场之后的路径点：进场那根若止损卖出，从进场最后一次成交那个路径点走到收盘的路上有价到了止损线', () => {
    fc.assert(
      fc.property(oneBar, (item) => {
        const { bars, result } = make(item)
        const sold = result.fills.filter((fill) => fill.bar === 1 && fill.side === 'sell')
        if (sold.length === 0) return
        const bought = result.fills
          .filter((fill) => fill.bar === 1 && fill.side === 'buy')
          .reduce((s, f) => s + f.qty, 0)
        const bar = bars[1]!
        const legs = barPath({
          time: bar.time,
          end: bars[2]!.time,
          open: dec(String(bar.open)),
          high: dec(String(bar.high)),
          low: dec(String(bar.low)),
          close: dec(String(bar.close)),
          volume: dec(String(bar.volume)),
        })
        // 进场最后一次成交的路径点：累计每个路径点的量，第一次够得上买进总量的那个。
        let sum = 0
        const last = legs.findIndex((leg) => (sum += leg.amount.toNumber()) >= bought - 1e-9)
        // 保护单从下一个路径点起撮合，那一段从进场的那个价走过去（B4 的段起点），所以进场那个路径点的价也算；进场吃到了收盘点就没有下一段。
        const after = last < legs.length - 1 ? legs.slice(last).map((leg) => leg.price.toNumber()) : []
        const trigger = result.trades[0]!.exitTrigger!
        expect(after.length, '进场吃满了这一根，却还在这一根止损').toBeGreaterThan(0)
        expect(Math.min(...after)).toBeLessThanOrEqual(trigger + 1e-9)
      }),
      RUNS,
    )
  })
})
