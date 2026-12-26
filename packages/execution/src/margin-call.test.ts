// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dec } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { runBacktest, runSplit, type BacktestSettings } from './backtest-run.ts'
import { barEnds } from './funding.ts'
import { exitLine, type StrategyBar, type StrategyIntentInput } from './strategy-sim.ts'

// 强平（strategy-sim.ts 的 S15）。前半是审查给的原例，本金 100、价 100、拿 10 个多头；后半是两种随机对照。

const HOUR = 3_600_000
const DAY = 24 * HOUR
const settings: BacktestSettings = {
  initialCapital: 100,
  commissionPercent: 0,
  slippageTicks: 0,
  tickSize: '0.001',
  qtyStep: '0',
  qtyType: 'fixed',
  qtyValue: 10,
}
/** 每根 [开, 高, 低, 收, 量]。 */
const barsOf = (rows: [number, number, number, number, number?][], step = DAY): StrategyBar[] =>
  rows.map(([open, high, low, close, volume = 1e9], index) => ({ time: index * step, open, high, low, close, volume }))
const flat = (price = 100): [number, number, number, number] => [price, price, price, price]
const enter = (bar: number, qty: number | null = null, direction: 1 | -1 = 1): StrategyIntentInput => ({
  bar,
  kind: 'entry',
  signal: 0,
  direction,
  qty,
})
const close = (bar: number): StrategyIntentInput => ({ bar, kind: 'close', signal: 0 })
const exits = { stopLossPercent: null, takeProfitPercent: null, maxHoldDays: null }

describe('强平：审查原例', () => {
  it('同一根先到强平价、后到止盈：强平，不按止盈卖；到期也轮不到', () => {
    const bars = barsOf([flat(), flat(), [100, 120, 88, 100], flat(), flat()])
    for (const rule of [{ takeProfitPercent: 5 }, { maxHoldDays: 1 }]) {
      const result = runBacktest(bars, [enter(0), enter(3)], { ...settings, exits: { ...exits, ...rule } })
      expect(result.trades).toMatchObject([{ exitPrice: 90, exitReason: 'ruined', pnl: -100 }])
      expect(result.equity).toEqual([100, 100, 0, 0, 0])
    }
  })

  it('分笔平仓：卖掉一半以后强平价跟着变，没到就不平', () => {
    const bars = barsOf([flat(), flat(), [100, 120, 85, 100, 20], flat()])
    const result = runBacktest(bars, [enter(0), close(1)], settings)
    expect(result.fills.slice(1).map(({ qty, price }) => [qty, price])).toEqual([
      [5, 100],
      [5, 85],
    ])
    expect(result.equity).toEqual([100, 100, 25, 25])
    expect(result.ruined).toBeUndefined()
  })

  it('平仓的手续费把权益耗尽：不反手，不赚没到过的价', () => {
    const bars = barsOf([flat(), flat(), flat(90.15), flat(90.15)])
    const result = runBacktest(bars, [enter(0), enter(1, null, -1)], { ...settings, commissionPercent: 0.1 })
    expect(result.trades).toHaveLength(1)
    expect(result.fills.at(-1)).toMatchObject({ side: 'sell', price: 90.15 })
    expect(result.equity.slice(2)).toEqual([0, 0])
    expect(result.ruined?.short).toBeCloseTo(0.4015, 9)
    expect(result.trades[0]!.pnl).toBeCloseTo(-100, 9)
  })

  it('后来的资金费救不回已经亏光的账户', () => {
    const bars = barsOf([flat(), flat(), [89.95, 100, 89.95, 100], flat()])
    const rows = Array.from({ length: 13 }, (_, at) => ({ time: at * 8 * HOUR, rate: at === 7 ? -0.1 : 0 }))
    const result = runBacktest(bars, [enter(0)], { ...settings, funding: { rows, gap: 8 * HOUR } })
    expect(result.fills.at(-1)).toMatchObject({ bar: 2, price: 89.95 })
    expect(result.equity.slice(2)).toEqual([0, 0])
    expect(result.ruined?.short).toBeCloseTo(0.5, 9)
    expect(result.funding).toMatchObject({ kind: 'ok' })
    if (result.funding?.kind === 'ok') expect(result.funding.charges.filter(({ amount }) => amount !== 0)).toEqual([])
  })

  it('分笔进场：买齐以后跌穿新的强平价就平', () => {
    const bars = barsOf([flat(), [100, 105, 85, 100, 20], flat()])
    const result = runBacktest(bars, [enter(0)], settings)
    expect(result.fills.map(({ qty, price }) => [qty, price])).toEqual([
      [5, 100],
      [5, 105],
      [10, 92.5],
    ])
    expect(result.equity).toEqual([100, 0, 0])
  })

  it('全仓买入含手续费不超过权益；A 股的最低佣金和过户费也算', () => {
    const whole = { ...settings, initialCapital: 10_000, qtyType: 'percent_of_equity', qtyValue: 100 } as const
    const bars = barsOf([flat(), flat(), flat()])
    const spent = (more: Partial<BacktestSettings>) => {
      const [fill] = runBacktest(bars, [enter(0)], { ...whole, ...more }).fills
      return fill!.qty * fill!.price + fill!.commission
    }
    expect(spent({ commissionPercent: 0.05 })).toBeCloseTo(10_000, 6)
    const ashare = {
      settlement: 'T+1',
      lot: { min: 1, step: 1 },
      limits: [null, null, null],
      days: [0, 1, 2],
      fees: { commissionRate: 0.0001, commissionMin: 5, stampRate: 0.0005, transferRate: 0.00001 },
    } as const
    expect(spent({ ashare })).toBeCloseTo(9900 + 5 + 0.099, 6)
  })

  it('全仓反手：平仓那笔手续费也从权益里出', () => {
    const bars = barsOf([flat(), flat(), flat(), flat()])
    const { fills, equity } = runBacktest(bars, [enter(0), enter(1, null, -1)], {
      ...settings,
      qtyType: 'percent_of_equity',
      qtyValue: 100,
      commissionPercent: 1,
    })
    expect(fills[2]!.qty * 100).toBeLessThanOrEqual(equity.at(-1)! + 1e-9)
  })

  it('样本外那一根跌不跌穿，样本内的资金费和盈亏都不变', () => {
    const split = 168
    const rows = Array.from({ length: split / 8 + 1 }, (_, at) => ({ time: at * 8 * HOUR, rate: at === 10 ? 0.1 : 0 }))
    const inSample = [89, 100].map((low) => {
      const bars = barsOf(
        Array.from({ length: 240 }, (_, at) => (at === split ? [100, 100, low, 100] : flat())),
        HOUR,
      )
      const run = runSplit(
        bars,
        (count) => [enter(78), close(80), enter(160)].filter(({ bar }) => bar < count),
        { ...settings, funding: { rows, gap: 8 * HOUR } },
        split,
      )
      return { run: run.inSample, kind: run.whole.funding?.kind }
    })
    expect(inSample.map(({ kind }) => kind)).toEqual(['ok', 'missing'])
    expect(inSample[1]!.run).toEqual(inSample[0]!.run)
    expect(inSample[0]!.run.equity.at(-1)).toBeCloseTo(99, 9)
  })
})

describe('强平：第三轮审查原例', () => {
  it('止盈卖掉一半以后反手：旧仓全平再开新仓，止盈跟着撤，不留旧多仓', () => {
    const bars = barsOf([flat(), flat(), [100, 106, 99, 100, 10], flat(), [100, 114, 99, 100]])
    const rows = Array.from({ length: 16 }, (_, at) => ({ time: at * 8 * HOUR, rate: 0.01 }))
    const all = { ...settings, exits: { ...exits, takeProfitPercent: 5 }, funding: { rows, gap: 8 * HOUR } }
    const got = runBacktest(bars, [enter(0), enter(2, null, -1)], all)
    const held = got.fills.reduce(
      (sum, fill) => (fill.bar <= 3 ? sum + (fill.side === 'buy' ? 1 : -1) * fill.qty : sum),
      0,
    )
    expect(held).toBeCloseTo(-10, 9)
    expect(got.trades.map(({ side, exitReason }) => [side, exitReason])).toEqual([
      ['long', 'signal'],
      ['short', 'ruined'],
    ])
    expect(got.equity.at(-1)).toBe(0)
  })

  it('同向等量调仓：仓位一直在，路上跌穿强平价照样平', () => {
    const bars = barsOf([flat(), flat(), [100, 105, 85, 100, 20], flat()])
    const got = runBacktest(bars, [enter(0), close(1), enter(1)], { ...settings, netRebalance: true })
    expect(got.fills.map(({ side, qty, price }) => [side, qty, price])).toEqual([
      ['buy', 10, 100],
      ['sell', 10, 90],
    ])
    expect(got.trades).toMatchObject([{ exitReason: 'ruined', pnl: -100 }])
    expect(got.equity).toEqual([100, 100, 0, 0])
  })

  it('A 股分笔买入每笔都收最低佣金：现金不够就少买一手，不超支', () => {
    const bars = barsOf([1, 2, 3].map(() => [19.98, 19.98, 19.98, 19.98, 800]))
    const got = runBacktest(bars, [enter(0)], {
      ...settings,
      initialCapital: 10_000,
      qtyType: 'percent_of_equity',
      qtyValue: 100,
      ashare: {
        settlement: 'T+1',
        lot: { min: 100, step: 100 },
        limits: [null, null, null],
        days: [0, 1, 2],
        fees: { commissionRate: 0.00025, commissionMin: 5, stampRate: 0.0005, transferRate: 0.00001 },
      },
    })
    expect(got.fills.map(({ qty }) => qty)).toEqual([200, 200])
    expect(got.skipped).toEqual([{ bar: 1, reason: 'no-cash' }])
  })
})

describe('强平：边界', () => {
  it('钱在强平之前的资金费里先收付：先跌到强平价的不等后面的钱，先收到钱的按新的强平价', () => {
    // 日线路径：开 0 点，高 8 点，低 16 点，收 24 点。低点前从 100 跌到 85，资金费在 12 点（价 92.5）收 10 × 100 × 0.3% = 3。
    const bars = barsOf([flat(), flat(), [100, 100, 85, 100], flat()])
    const at = (hour: number) =>
      runBacktest(bars, [enter(0)], {
        ...settings,
        funding: {
          rows: [
            { time: 0, rate: 0 },
            { time: DAY * 2 + hour * HOUR, rate: -0.3 },
          ],
          gap: 10 * DAY,
        },
      }).fills.at(-1)
    expect(at(2)?.price).toBeCloseTo(89.7, 9)
    expect(at(15)?.price).toBeCloseTo(90, 9)
  })

  it('同向调仓抵掉的费用不算亏：账上按差额收的还有钱，就不强平', () => {
    const bars = barsOf([flat(), flat(), flat(), flat()])
    const base = { ...settings, commissionPercent: 4 }
    const intents = [enter(0), close(1), enter(1)]
    expect(runBacktest(bars, intents, base).ruined).toBeDefined()
    const net = runBacktest(bars, intents, { ...base, netRebalance: true })
    expect(net.ruined).toBeUndefined()
    expect(net.equity.at(-1)).toBeCloseTo(60, 9)
  })

  it('做空跳空越过强平价：按开盘价平，亏过头的不记到账户', () => {
    const bars = barsOf([flat(), flat(), flat(115), flat()])
    const result = runBacktest(bars, [enter(0, null, -1)], settings)
    expect(result.fills.at(-1)).toMatchObject({ price: 115 })
    expect(result.ruined).toEqual({ bar: 2, short: 50 })
    expect(result.trades[0]!.pnl).toBe(-100)
    expect(result.equity).toEqual([100, 100, 0, 0])
  })
})

const randomOf = (seed: number) => {
  let state = (seed * 2_654_435_761) >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** 随机一份行情、意图和设置。wild 是仓位大、跳空多，经常亏光。 */
function scenario(seed: number, wild: boolean) {
  const random = randomOf(seed + (wild ? 1e6 : 0))
  const pick = <T>(...items: T[]): T => items[Math.floor(random() * items.length)]!
  const cents = (value: number) => Math.round(value * 100) / 100
  const thin = random() < 0.5
  const count = 40
  let last = 100
  const bars: StrategyBar[] = Array.from({ length: count }, (_, index) => {
    const open = cents(random() < 0.3 ? last * (1 + (random() - 0.5) * 0.06) : last)
    const close = cents(open * (1 + (random() - 0.5) * 0.06))
    const high = cents(Math.max(open, close) * (1 + random() * 0.03))
    const low = cents(Math.min(open, close) * (1 - random() * 0.03))
    last = close
    return { time: index * DAY, open, high, low, close, volume: thin ? Math.floor(random() * 40) : 1e6 }
  })
  const size = () => 1 + Math.floor(random() * (wild ? 200 : 8))
  const intents: StrategyIntentInput[] = bars.flatMap((_, bar): StrategyIntentInput[] => {
    const dice = random()
    if (dice < 0.2) return [enter(bar, size(), pick(1, -1))]
    if (dice < 0.27) return [close(bar)]
    if (dice < 0.32) return [close(bar), enter(bar, size(), pick(1, -1))]
    return []
  })
  const all: BacktestSettings = {
    ...settings,
    initialCapital: 1000,
    commissionPercent: pick(0, 0.1, 0.5),
    slippageTicks: pick(0, 30),
    qtyStep: pick('0', '1'),
    ...(random() < 0.5
      ? {
          funding: {
            rows: Array.from({ length: count * 3 + 1 }, (_, at) => ({
              time: at * 8 * HOUR,
              rate: (random() - 0.5) * 0.4,
            })),
            gap: 8 * HOUR,
          },
        }
      : {}),
  }
  return { bars, intents, settings: all, random, pick, thin }
}

/**
 * 最笨的写法：一根四个价，一段一段走。每段反复找「最先发生的下一件事」：强平、收付资金费、止损、止盈、成交。强平价用二分找，不用公式。
 * 账不累计：每次都从头把成交和资金费重走一遍（ledger），调仓抵掉的那些成交当没有过。委托只有四样：
 * exit 一定要平的量、tail 止盈剩下的、guard 挂着的止损止盈、entry 进场的。全用普通的数。
 */
type Walked = { bar: number; time: number; qty: number; price: number; group: number; role: 'entry' | 'exit' }
/** 一次调仓：下单时要平多少、要补多少。 */
type Group = { exit: number; entry: number }
function walkEveryStep(bars: readonly StrategyBar[], intents: readonly StrategyIntentInput[], all: BacktestSettings) {
  const rate = all.commissionPercent / 100
  const slip = Number(all.tickSize) * all.slippageTicks
  const whole = (qty: number) => (all.qtyStep === '1' ? Math.floor(qty + 1e-9) : qty)
  const rows = [...(all.funding?.rows ?? [])]
  const ends = barEnds(bars)
  const rule = all.exits
  const fills: Walked[] = []
  const groups: Group[] = []
  const paid: { bar: number; time: number; percent: number; open: number }[] = []
  /** 抵掉重叠的量以后留下的成交：平仓留最先的几笔，补进场的超出重叠的也算最先的几笔。 */
  const kept = (): Walked[] => {
    const room = groups.map(({ exit, entry }) => {
      const both = Math.min(exit, entry)
      return { exit: exit - both, entry: entry - both, both }
    })
    const filled = groups.map((_, id) =>
      fills.reduce((sum, fill) => (fill.group === id && fill.role === 'entry' ? sum + Math.abs(fill.qty) : sum), 0),
    )
    filled.forEach((qty, id) => (room[id]!.entry = Math.max(0, qty - room[id]!.both)))
    return fills.flatMap((fill) => {
      const spare = room[fill.group]
      if (!spare) return [fill]
      const qty = Math.min(spare[fill.role], Math.abs(fill.qty))
      spare[fill.role] -= qty
      return qty > 1e-9 ? [{ ...fill, qty: Math.sign(fill.qty) * qty }] : []
    })
  }
  const amounts = (list: readonly Walked[]) =>
    paid.map(({ time, percent, open }) => {
      const had = list.reduce((sum, fill) => (fill.time < time ? sum + fill.qty : sum), 0)
      return (-had * open * percent) / 100
    })
  const ledger = () => {
    const list = kept()
    const owned = list.reduce((sum, { qty }) => sum + qty, 0)
    const spent = list.reduce((sum, { qty, price }) => sum + qty * price + Math.abs(qty * price) * rate, 0)
    const funding = amounts(list).reduce((sum, amount) => sum + amount, 0)
    return { cash: all.initialCapital - spent + funding, held: Math.abs(owned) < 1e-9 ? 0 : owned }
  }
  /** 盘面上真有的仓位（调仓两腿都算），和这一笔的进场均价。 */
  let held = 0
  let bought = { qty: 0, cost: 0, bar: 0 }
  let dead = false
  /** 是在调仓的两腿之间亏光的。 */
  let cut = false
  let exit = { left: 0, group: -1, closing: false }
  let tail: { left: number; line: number } | null = null
  let guard: { left: number; stop: number | null; take: number | null } | null = null
  let entry: { left: number; side: 1 | -1; group: number } | null = null
  /** 撤掉没成交完的进场单。 */
  const cancel = () => {
    if (entry && groups[entry.group]) groups[entry.group]!.entry -= entry.left
    entry = null
  }
  const books: { cash: number; held: number; equity: number; midway: boolean }[] = []
  bars.forEach((bar, index) => {
    const highFirst = Math.round((bar.high + bar.low - 2 * bar.open) * 100) < 0
    const path = [bar.open, highFirst ? bar.high : bar.low, highFirst ? bar.low : bar.high, bar.close]
    const span = ends[index]! - bar.time
    const clock = [0, Math.floor(span / 3), Math.floor((2 * span) / 3), span - 1].map((shift) => bar.time + shift)
    const hang = () => {
      if (!rule || held === 0 || exit.left > 0 || tail) return null
      const line = (percent: number | null, sign: number) =>
        percent === null
          ? null
          : exitLine(bought.cost / bought.qty, sign * Math.sign(held) * percent, dec(all.tickSize))
      const [stop, take] = [line(rule.stopLossPercent, -1), line(rule.takeProfitPercent, 1)]
      return stop === null && take === null ? null : { left: Math.abs(held), stop, take }
    }
    const record = (qty: number, price: number, time: number, role: 'entry' | 'exit', group: number) => {
      if (role === 'entry') {
        if (held === 0) bought = { qty: 0, cost: 0, bar: index }
        bought = { ...bought, qty: bought.qty + Math.abs(qty), cost: bought.cost + Math.abs(qty) * price }
      }
      held += qty
      if (Math.abs(held) < 1e-9) held = 0
      fills.push({ bar: index, time, qty, price, group, role })
    }
    const perish = (price: number) => {
      const { held: owned } = ledger()
      cut = Math.abs(owned - held) > 1e-9
      const list = kept()
      groups.length = 0
      fills.splice(0, fills.length, ...list.map((fill) => ({ ...fill, group: -1 })))
      if (owned !== 0) fills.push({ bar: index, time: Infinity, qty: -owned, price, group: -1, role: 'exit' })
      dead = true
    }
    guard = hang()
    let rehung = false
    const volumes = path.map(() => bar.volume / 4)
    /** 这一根最后一次买进在第几个点。 */
    let joined = -1
    for (let k = 0; k < 4 && !dead; k++) {
      const a = path[Math.max(0, k - 1)]!
      const b = path[k]!
      const start = k === 0 ? Number.NEGATIVE_INFINITY : clock[k - 1]!
      const end = clock[k]!
      let done = 0
      let market = true
      const priceAt = (f: number) => (f === 1 ? b : a + (b - a) * f)
      const worth = (price: number) => {
        const { cash, held: owned } = ledger()
        return cash + owned * price - Math.abs(owned * price) * rate
      }
      const pay = () => {
        const { time, rate: percent } = rows.shift()!
        paid.push({ bar: index, time, percent, open: bar.open })
      }
      const payAll = () => {
        while (rows.length > 0 && rows[0]!.time <= end) pay()
      }
      const judge = () => {
        if (worth(priceAt(done)) <= 1e-6) perish(priceAt(done))
      }
      /** 按 price 成交，返回成交了多少。 */
      const deal = (want: number, sign: number, price: number, role: 'entry' | 'exit', group: number, from = k) => {
        const qty = whole(Math.min(want, volumes[from]!))
        if (qty <= 0) return 0
        payAll()
        volumes[from]! -= qty
        if (role === 'entry') joined = k
        record(sign * qty, price, end, role, group)
        judge()
        return qty
      }
      if (k === 0) {
        payAll()
        judge()
      }
      /** 价格走到 line 是这一段的哪里（已经越过了就是现在），走不到是 null。 */
      const reach = (line: number, up: boolean, strict: boolean) => {
        const past = (price: number) =>
          strict ? (up ? price > line : price < line) : up ? price >= line : price <= line
        if (past(priceAt(done))) return done
        return past(b) ? (line - a) / (b - a) : null
      }
      while (!dead) {
        // 下一件事：资金费、止损、止盈、走到头。
        const due = rows[0] && rows[0].time <= end ? (k === 0 ? 0 : (rows[0].time - start) / (end - start)) : null
        const long = held > 0
        const hit = guard?.stop != null && held !== 0 ? reach(guard.stop, !long, false) : null
        // B6：止损也在这一根里，止盈这一根不成交。
        const crowded = guard?.stop != null && guard.stop >= bar.low && guard.stop <= bar.high
        const line = tail?.line ?? (crowded ? null : (guard?.take ?? null))
        const wants = tail?.left ?? guard?.left ?? 0
        const wins =
          line !== null && held !== 0 && whole(Math.min(wants, volumes[k]!)) > 0 && !entry
            ? reach(line, long, true)
            : null
        const goal = Math.min(due ?? 1, hit ?? 1, wins ?? 1, 1)
        if (worth(priceAt(goal)) <= 1e-6) {
          let [alive, broke] = [done, goal]
          for (let half = 0; half < 60; half++) {
            const middle = (alive + broke) / 2
            if (worth(priceAt(middle)) > 0) alive = middle
            else broke = middle
          }
          perish(priceAt(broke))
          break
        }
        done = goal
        if (due !== null && due <= goal) {
          pay()
          judge()
          continue
        }
        const take = () => {
          const from = guard
          const sold = deal(wants, long ? -1 : 1, line!, 'exit', -1)
          if (sold === 0) return
          cancel()
          guard = null
          if (dead) return
          tail = wants - sold > 1e-9 ? { left: wants - sold, line: line! } : null
          if (from) exit.closing = false
        }
        if (hit !== null && hit <= goal) {
          const price = guard!.stop!
          const gapped = long ? priceAt(hit) < price : priceAt(hit) > price
          exit = { left: guard!.left, group: -1, closing: false }
          guard = null
          market = false
          const sold = deal(
            exit.left,
            long ? -1 : 1,
            (gapped ? priceAt(hit) : price) + (long ? -slip : slip),
            'exit',
            -1,
          )
          exit.left -= sold
          cancel()
          continue
        }
        if (wins !== null && wins <= goal) {
          take()
          continue
        }
        // 走到头：先平后进，都是市价；进场的还没买齐时止盈排在它后面。
        if (exit.left > 0 && market)
          exit.left -= deal(exit.left, held > 0 ? -1 : 1, b + (held > 0 ? -slip : slip), 'exit', exit.group)
        if (entry && !dead) {
          const { side, group } = entry as { side: 1 | -1; group: number }
          const got = deal(entry.left, side, Number((b + side * slip).toFixed(6)), 'entry', group)
          if (entry) (entry as { left: number }).left -= got
          if (!dead && line !== null && wants > 0 && (long ? Math.max(a, b) > line : Math.min(a, b) < line)) take()
        }
        break
      }
      if (exit.left <= 1e-9) exit.left = 0
      if (entry && (entry as { left: number }).left <= 1e-9) entry = null
      // 手上有仓、没有出场单、进场的也买齐了：当场挂上止损止盈，后面的点就管用；一根里只补挂一次。
      if (dead || rehung || guard || entry || !(guard = hang())) continue
      rehung = true
      // 早就在手上的那部分，本来就该一直挂着：最后一次买进以后的点补判一遍，用那几个点剩下的量。
      for (let past = joined + 1; past <= k && !dead && held !== 0; past++) {
        const [from, to] = [path[Math.max(0, past - 1)]!, path[past]!]
        const sign = held > 0 ? -1 : 1
        const sell = (want: number, price: number) => deal(want, sign, price, 'exit', -1, past)
        if (exit.left > 0) exit.left -= sell(exit.left, to + sign * slip)
        else if (tail) {
          if (Math.max(from * -sign, to * -sign) > tail.line * -sign) tail.left -= sell(tail.left, tail.line)
          if (tail.left <= 1e-9) tail = null
        } else if (guard) {
          const { stop, take, left }: NonNullable<ReturnType<typeof hang>> = guard
          if (stop !== null && Math.min(from * -sign, to * -sign) <= stop * -sign) {
            guard = null
            exit = { left, group: -1, closing: false }
            const gapped = from * -sign <= stop * -sign
            exit.left -= sell(left, (gapped ? from : stop) + sign * slip)
          } else if (
            take !== null &&
            !(stop !== null && stop >= bar.low && stop <= bar.high) &&
            Math.max(from * -sign, to * -sign) > take * -sign
          ) {
            const sold = sell(left, take)
            if (sold > 0) {
              guard = null
              tail = left - sold > 1e-9 ? { left: left - sold, line: take } : null
            }
          }
        }
      }
      if (exit.left <= 1e-9) exit.left = 0
    }
    const since = held !== 0 && rule?.maxHoldDays ? index - bought.bar : -1
    if (!dead && rule?.maxHoldDays && since >= rule.maxHoldDays && exit.left === 0) {
      record(-held, bar.close - Math.sign(held) * slip, clock[3]!, 'exit', -1)
      cancel()
      tail = null
      const { cash } = ledger()
      if (cash <= 1e-6) perish(bar.close)
    }
    if (dead) {
      books.push({ cash: 0, held: 0, equity: 0, midway: false })
      exit.left = 0
      entry = null
      tail = null
      held = 0
      return
    }
    const { cash, held: owned } = ledger()
    books.push({ cash, held: owned, equity: cash + owned * bar.close, midway: Math.abs(owned - held) > 1e-9 })
    if (index === bars.length - 1) return
    /** 撤掉没成交完的进场单，手上的全平。 */
    const leave = (closing: boolean) => {
      cancel()
      tail = null
      if (exit.left >= Math.abs(held) - 1e-9) return
      exit = { left: Math.abs(held), group: -1, closing }
    }
    for (const intent of intents.filter((item) => item.bar === index)) {
      const left = held - Math.sign(held) * exit.left + (entry ? entry.side * entry.left : 0)
      if (intent.kind === 'entry') {
        if (Math.abs(left) > 1e-9 && Math.sign(left) === intent.direction) continue
        if (Math.abs(left) > 1e-9) leave(false)
        let group = -1
        if (all.netRebalance && exit.left > 0 && exit.closing && Math.sign(held) === intent.direction) {
          group = groups.push({ exit: exit.left, entry: intent.qty! }) - 1
          exit.group = group
        }
        entry = { left: intent.qty!, side: intent.direction, group }
      } else if (Math.abs(left) > 1e-9) leave(true)
    }
  })
  // 到最后补进场的还没买齐：只抵掉真买到的那些。
  groups.forEach((group, id) => {
    group.entry = fills.reduce(
      (sum, { group: of, role, qty }) => (of === id && role === 'entry' ? sum + Math.abs(qty) : sum),
      0,
    )
  })
  const list = kept()
  const charges = amounts(list)
  return { fills: list, paid: paid.map(({ bar }, at) => ({ bar, amount: charges[at]! })), books, dead, cut }
}

describe('强平：随机对照', () => {
  it('跟最笨的逐段走法比：每次成交、每期资金费、每根的现金仓位权益都一样，权益不为负', () => {
    let died = 0
    const seen = { tail: 0, stop: 0, held: 0, join: 0, midway: 0, cut: 0 }
    // 后两份是跑到 9000 份时才撞上的：旧仓刚好平完、补进场的还差一点就亏光。
    for (const seed of [...Array.from({ length: 600 }).keys(), 1874, 4984]) {
      const { bars, intents: any, settings: base, random, pick, thin } = scenario(seed, seed % 2 === 0)
      const all: BacktestSettings = { ...base, netRebalance: random() < 0.5 }
      // 四分之一专做调仓：本金少，一直拿着一个方向，隔三根换一次大小。
      const side = pick(1, -1)
      const size = () => 5 + Math.floor(random() * 25)
      const juggle = all.netRebalance && random() < 0.5
      const intents = juggle ? bars.flatMap((_, at) => (at % 3 === 0 ? [close(at), enter(at, size(), side)] : [])) : any
      if (juggle) all.initialCapital = 300
      if (random() < 0.7)
        all.exits = {
          stopLossPercent: pick(null, 1, 3, 6),
          takeProfitPercent: pick(null, 1, 3, 6),
          maxHoldDays: pick(null, null, 1, 4),
        }
      const want = walkEveryStep(bars, intents, all)
      const got = runBacktest(bars, intents, all)
      const label = `第 ${seed} 组`
      const list = got.fills.map(({ bar, side, qty, price }) => ({ bar, qty: side === 'buy' ? qty : -qty, price }))
      expect(list.length, label).toBe(want.fills.length)
      list.forEach(({ bar, qty, price }, at) => {
        const same = want.fills[at]!
        expect(bar, label).toBe(same.bar)
        expect(qty, label).toBeCloseTo(same.qty, 6)
        expect(price, label).toBeCloseTo(same.price, 6)
        // 止盈是限价单：开盘跳过了也按限价成交（matching.ts 的 B3），价可以在这根之外。
        if (got.fills[at]!.maker) return
        expect(price - Number(all.tickSize) * all.slippageTicks, label).toBeLessThanOrEqual(bars[bar]!.high + 1e-9)
      })
      const charged = (charges: readonly { bar: number; amount: number }[]) =>
        bars.map((_, at) => charges.reduce((sum, { bar, amount }) => (bar === at ? sum + amount : sum), 0))
      const theirs = charged(want.paid)
      charged(got.funding?.kind === 'ok' ? got.funding.charges : []).forEach((amount, at) =>
        expect(amount, label).toBeCloseTo(theirs[at]!, 6),
      )
      let held = 0
      bars.forEach((bar, index) => {
        held = list.reduce((sum, fill) => (fill.bar <= index ? sum + fill.qty : sum), 0)
        const book = want.books[index]!
        expect(got.equity[index], label).toBeGreaterThanOrEqual(-1e-9)
        // 调仓平掉了、补进场的还没成交齐的那几根，权益按手上真有的算（net-rebalance.ts 的 N7）。
        if (book.midway) {
          seen.midway++
          return
        }
        expect(got.equity[index], label).toBeCloseTo(book.equity, 5)
        expect(got.equity[index]! - book.held * bar.close, label).toBeCloseTo(book.cash, 5)
      })
      if (!want.books.at(-1)!.midway) expect(held, label).toBeCloseTo(want.books.at(-1)!.held, 6)
      expect(got.ruined !== undefined, label).toBe(want.dead)
      const reasons = new Set(got.trades.map(({ exitReason }) => exitReason))
      if (thin && reasons.has('take-profit')) seen.tail++
      if (reasons.has('stop-loss')) seen.stop++
      if (reasons.has('max-hold')) seen.held++
      if (all.netRebalance && intents.some(({ bar, kind }, at) => kind === 'close' && intents[at + 1]?.bar === bar))
        seen.join++
      if (!want.dead) continue
      died++
      if (want.cut) seen.cut++
      const total = got.trades.reduce((sum, trade) => sum + trade.pnl, 0)
      expect(total, label).toBeCloseTo(-all.initialCapital, 5)
    }
    expect(died).toBeGreaterThan(80)
    expect(died).toBeLessThan(450)
    for (const [kind, count] of Object.entries(seen)) expect(count, kind).toBeGreaterThan(kind === 'cut' ? 2 : 50)
  })

  it('A 股：分笔、调仓、止盈、到期混着来，现金一直不为负，仓位不为负，各笔盈亏加起来是权益的变化', () => {
    let short = 0
    for (let seed = 0; seed < 600; seed++) {
      const { bars, intents, settings: all } = ashareScenario(seed)
      const got = runBacktest(bars, intents, all)
      const label = `第 ${seed} 组`
      let [cash, held] = [all.initialCapital, 0]
      for (const { side, qty, price, commission } of got.fills) {
        const sign = side === 'buy' ? 1 : -1
        cash -= sign * qty * price + commission
        held += sign * qty
        expect(qty % 100, label).toBe(0)
        expect(cash, label).toBeGreaterThanOrEqual(-1e-6)
        expect(held, label).toBeGreaterThanOrEqual(0)
      }
      expect(got.equity.at(-1), label).toBeCloseTo(cash + held * bars.at(-1)!.close, 6)
      const total = got.trades.reduce((sum, trade) => sum + trade.pnl, 0)
      expect(total, label).toBeCloseTo(got.equity.at(-1)! - all.initialCapital, 6)
      if (got.skipped.some(({ reason }) => reason === 'no-cash')) short++
    }
    expect(short).toBeGreaterThan(100)
  })

  // 指纹是在加强平以前的提交 084406482 上算的（simulateStrategy 再 netRebalance，资金费缺了去掉重来）。
  // null 是那时算错的，不比：量很薄、前一笔的尾巴还挂着又开了新的一笔，资金费没按时间记账；止盈卖掉一部分以后反手、平仓或到期，旧仓留着；
  // A 股分笔买入超支。
  it('没亏光的，跟加强平以前逐字段一样：分笔成交、反手、调仓、资金费、止损止盈、A 股', () => {
    const golden: (string | null)[] = JSON.parse(
      readFileSync(new URL('./margin-call.golden.json', import.meta.url), 'utf8'),
    )
    let same = 0
    golden.forEach((want, seed) => {
      const { bars, intents, settings: all } = calm(seed)
      const got = runBacktest(bars, intents, all)
      if (got.ruined || want === null) return
      same++
      expect(fingerprint(got), `第 ${seed} 组`).toBe(want)
    })
    expect(same).toBeGreaterThan(golden.length * 0.8)
  })
})

/** A 股：本金一万，全仓或指定数量，量薄时一根要分好几笔买。 */
function ashareScenario(seed: number) {
  const { bars, intents, settings: base, random, pick } = scenario(seed, false)
  const scaled = bars.map((bar) => {
    const cents = (value: number) => Math.round(value * 20) / 100
    const [open, high, low, close] = [bar.open, bar.high, bar.low, bar.close].map(cents) as [
      number,
      number,
      number,
      number,
    ]
    return { ...bar, open, high, low, close, volume: pick(400, 800, 2000, 1e6) }
  })
  const list = intents.map((intent) =>
    intent.kind === 'entry' ? { ...intent, direction: 1 as const, qty: random() < 0.7 ? null : 600 } : intent,
  )
  const { funding: _funding, ...rest } = base
  const all: BacktestSettings = {
    ...rest,
    initialCapital: 10_000,
    qtyType: 'percent_of_equity',
    qtyValue: pick(50, 100),
    netRebalance: random() < 0.5,
    exits: { stopLossPercent: pick(null, 3), takeProfitPercent: pick(null, 2, 5), maxHoldDays: pick(null, 4) },
    ashare: {
      settlement: pick('T+0', 'T+1'),
      lot: { min: 100, step: 100 },
      limits: scaled.map(() => null),
      days: scaled.map((_, at) => Math.floor(at / 2)),
      fees: { commissionRate: 0.00025, commissionMin: 5, stampRate: 0.0005, transferRate: 0.00001 },
    },
  }
  return { bars: scaled, intents: list, settings: all }
}

function calm(seed: number) {
  const { bars, intents, settings: base, random, pick } = scenario(seed, false)
  const all: BacktestSettings = { ...base, netRebalance: random() < 0.5 }
  if (random() < 0.6)
    all.exits = {
      stopLossPercent: pick(null, 2, 5),
      takeProfitPercent: pick(null, 2, 5),
      maxHoldDays: pick(null, 1, 4),
    }
  // 按权益定数量的：手续费算法改过，只比不收手续费的。
  if (all.commissionPercent === 0 && random() < 0.5) {
    Object.assign(all, { qtyType: pick('percent_of_equity', 'cash'), qtyValue: pick(50, 90) })
    for (const intent of intents) if (intent.kind === 'entry') intent.qty = null
  }
  if (random() < 0.25) {
    delete all.funding
    all.ashare = {
      settlement: 'T+1',
      lot: { min: 1, step: 1 },
      limits: bars.map((bar) =>
        random() < 0.2
          ? { up: bar.open, down: bar.open * 0.8 }
          : random() < 0.2
            ? { up: bar.open * 1.2, down: bar.open }
            : null,
      ),
      days: bars.map((_, at) => Math.floor(at / 2)),
      fees: { commissionRate: 0.0003, commissionMin: 1, stampRate: 0.0005, transferRate: 0.00001 },
    }
    if (all.qtyType === 'percent_of_equity') all.qtyType = 'cash'
  }
  return { bars, intents, settings: all }
}
const fingerprint = (result: unknown) => createHash('sha256').update(JSON.stringify(result)).digest('hex').slice(0, 16)
