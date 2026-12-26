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
        [enter(78), close(80), enter(160)],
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
 * 最笨的写法：一根四个价，一段一段走。每段反复找「最先发生的下一件事」：强平、收付资金费、止损、成交。强平价用二分找，不用公式。
 * 只做市价进出和止损，全用普通的数。
 */
function walkEveryStep(bars: readonly StrategyBar[], intents: readonly StrategyIntentInput[], all: BacktestSettings) {
  const rate = all.commissionPercent / 100
  const slip = Number(all.tickSize) * all.slippageTicks
  const whole = (qty: number) => (all.qtyStep === '1' ? Math.floor(qty + 1e-9) : qty)
  const rows = [...(all.funding?.rows ?? [])]
  const ends = barEnds(bars)
  let cash = all.initialCapital
  let held = 0
  let cost = 0
  let dead = false
  let exit = 0
  let entry: { left: number; side: 1 | -1; began: number | null } | null = null
  const fills: { bar: number; qty: number; price: number }[] = []
  const paid: number[] = []
  const books: { cash: number; held: number; equity: number }[] = []
  const worth = (price: number) => cash + held * price - Math.abs(held * price) * rate
  bars.forEach((bar, index) => {
    const highFirst = Math.round((bar.high + bar.low - 2 * bar.open) * 100) < 0
    const path = [bar.open, highFirst ? bar.high : bar.low, highFirst ? bar.low : bar.high, bar.close]
    const span = ends[index]! - bar.time
    const clock = [0, Math.floor(span / 3), Math.floor((2 * span) / 3), span - 1].map((shift) => bar.time + shift)
    const lineOf = () => {
      const percent = all.exits?.stopLossPercent
      if (!percent || held === 0 || exit > 0) return null
      return exitLine(cost / Math.abs(held), -Math.sign(held) * percent, dec(all.tickSize))
    }
    const trade = (qty: number, price: number) => {
      const closing = Math.sign(qty) === -Math.sign(held)
      cost = closing ? cost * (1 - Math.abs(qty) / Math.abs(held)) : cost + Math.abs(qty) * price
      held += qty
      if (Math.abs(held) < 1e-9) [held, cost] = [0, 0]
      cash -= qty * price + Math.abs(qty * price) * rate
      fills.push({ bar: index, qty, price })
    }
    const perish = (price: number) => {
      if (held !== 0) trade(-held, price)
      dead = true
      cash = 0
    }
    let stop = lineOf()
    for (let k = 0; k < 4 && !dead; k++) {
      const a = path[Math.max(0, k - 1)]!
      const b = path[k]!
      const start = k === 0 ? Number.NEGATIVE_INFINITY : clock[k - 1]!
      const end = clock[k]!
      let volume = bar.volume / 4
      let done = 0
      let market = true
      const priceAt = (f: number) => (f === 1 ? b : a + (b - a) * f)
      const pay = () => {
        const { rate: percent } = rows.shift()!
        if (held === 0) return
        const amount = (-held * bar.open * percent) / 100
        cash += amount
        paid.push(amount)
      }
      const judge = () => {
        if (worth(priceAt(done)) <= 1e-6) perish(priceAt(done))
      }
      if (k === 0) {
        while (rows.length > 0 && rows[0]!.time <= end) pay()
        judge()
      }
      while (!dead) {
        // 下一件事：资金费、止损、走到头。
        const due = rows[0] && rows[0].time <= end ? (k === 0 ? 0 : (rows[0].time - start) / (end - start)) : null
        let hit: number | null = null
        if (stop !== null && held !== 0) {
          const down = held > 0
          if (down ? priceAt(done) <= stop : priceAt(done) >= stop) hit = done
          else if (down ? b <= stop : b >= stop) hit = (stop - a) / (b - a)
        }
        const goal = Math.min(due ?? 1, hit ?? 1, 1)
        if (worth(priceAt(goal)) <= 1e-6) {
          let [alive, broke] = [done, goal]
          for (let half = 0; half < 200; half++) {
            const middle = (alive + broke) / 2
            if (worth(priceAt(middle)) > 0) alive = middle
            else broke = middle
          }
          perish(priceAt(broke))
          break
        }
        done = goal
        if (due !== null && due <= goal && (hit === null || due <= hit)) {
          pay()
          judge()
          continue
        }
        if (hit !== null && hit <= goal) {
          exit = Math.abs(held)
          entry = null
          const price = stop!
          stop = null
          const gapped = held > 0 ? priceAt(hit) < price : priceAt(hit) > price
          const qty = whole(Math.min(exit, volume))
          if (qty > 0) {
            while (rows.length > 0 && rows[0]!.time <= end) pay()
            volume -= qty
            exit -= qty
            trade(-Math.sign(held) * qty, (gapped ? priceAt(hit) : price) - Math.sign(held) * slip)
            judge()
          }
          market = false
          continue
        }
        // 走到头：先平后进。
        if (exit > 0 && market) {
          const qty = whole(Math.min(exit, volume))
          if (qty > 0) {
            volume -= qty
            exit -= qty
            trade(-Math.sign(held) * qty, b - Math.sign(held) * slip)
            judge()
          }
        }
        if (entry && !dead) {
          const qty = whole(Math.min(entry.left, volume))
          if (qty > 0) {
            entry.began ??= index
            entry.left -= qty
            trade(entry.side * qty, b + entry.side * slip)
            judge()
          }
        }
        break
      }
      // 这一根才进的，买齐了（后面的点没有量了）才挂止损。
      if (
        !dead &&
        entry?.began === index &&
        stop === null &&
        (entry.left === 0 || k === 3 || whole(bar.volume / 4) <= 0)
      )
        stop = lineOf()
      if (entry?.left === 0) entry = null
    }
    if (dead) {
      exit = 0
      entry = null
    }
    books.push({ cash, held, equity: dead ? 0 : cash + held * bar.close })
    if (dead || index === bars.length - 1) return
    for (const intent of intents.filter((item) => item.bar === index)) {
      const left = held - Math.sign(held) * exit + (entry ? entry.side * entry.left : 0)
      if (intent.kind === 'entry') {
        if (Math.sign(left) === intent.direction) continue
        entry = null
        exit = Math.abs(held)
        entry = { left: intent.qty!, side: intent.direction, began: null }
      } else {
        entry = null
        exit = Math.abs(held)
      }
    }
  })
  return { fills, paid, books, dead }
}

describe('强平：随机对照', () => {
  it('跟最笨的逐段走法比：每次成交、每期资金费、每根的现金仓位权益都一样，权益不为负', () => {
    let died = 0
    for (let seed = 0; seed < 600; seed++) {
      const { bars, intents, settings: base, random, thin } = scenario(seed, true)
      const all =
        !thin && random() < 0.6 ? { ...base, exits: { ...exits, stopLossPercent: 1 + Math.floor(random() * 6) } } : base
      const want = walkEveryStep(bars, intents, all)
      const got = runBacktest(bars, intents, all)
      const label = `第 ${seed} 组`
      expect(got.fills.length, label).toBe(want.fills.length)
      let held = 0
      got.fills.forEach((fill, at) => {
        const same = want.fills[at]!
        expect(fill.bar, label).toBe(same.bar)
        expect((fill.side === 'buy' ? 1 : -1) * fill.qty, label).toBeCloseTo(same.qty, 6)
        expect(fill.price, label).toBeCloseTo(same.price, 6)
        expect(fill.price - Number(all.tickSize) * all.slippageTicks, label).toBeLessThanOrEqual(
          bars[fill.bar]!.high + 1e-9,
        )
      })
      const charges = got.funding?.kind === 'ok' ? got.funding.charges : []
      expect(charges.length, label).toBe(want.paid.length)
      charges.forEach(({ amount }, at) => expect(amount, label).toBeCloseTo(want.paid[at]!, 6))
      let next = 0
      bars.forEach((bar, index) => {
        for (; got.fills[next]?.bar === index; next++)
          held += (got.fills[next]!.side === 'buy' ? 1 : -1) * got.fills[next]!.qty
        const book = want.books[index]!
        expect(got.equity[index], label).toBeGreaterThanOrEqual(0)
        expect(got.equity[index], label).toBeCloseTo(book.equity, 5)
        expect(held, label).toBeCloseTo(book.held, 6)
        expect(got.equity[index]! - held * bar.close, label).toBeCloseTo(book.cash, 5)
      })
      expect(got.ruined !== undefined, label).toBe(want.dead)
      if (want.dead) {
        died++
        expect(
          got.trades.reduce((sum, trade) => sum + trade.pnl, 0),
          label,
        ).toBeCloseTo(-1000, 5)
      }
    }
    expect(died).toBeGreaterThan(150)
    expect(died).toBeLessThan(500)
  })

  // 指纹是在加强平以前的提交 084406482 上算的（simulateStrategy 再 netRebalance，资金费缺了去掉重来）。
  // null 是那时一根里的成交没按时间记账、资金费因此算错的（量很薄、前一笔的尾巴还挂着又开了新的一笔），不比。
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
