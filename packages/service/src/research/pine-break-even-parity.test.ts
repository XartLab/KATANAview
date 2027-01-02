// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { findBreakEven, runBacktest, type BacktestSettings, type BreakEven } from '@katanaview/execution/backtest'
import type { StrategyBar, StrategyIntentInput } from '@katanaview/execution/strategy'
import { loadPine, type PineBar, type PineEngine, type PineStrategy } from '@katanaview/pine-wasm'
import { beforeAll, describe, expect, it } from 'vite-plus/test'

// 回本费率迁给 Pine（#3987 第 2 项）的逐笔与回本点对账：同一段行情，分别跑 Pine 引擎与旧脚本回测（findBreakEven）：
//  1. 固定手数（strategy.fixed）：逐笔进出场价与成交额完全一致，回本费率（commission）与毛利（net）逐位一致，
//     且带回本费率重跑 Pine 净盈亏归零。
//  2. 按权益定仓（strategy.percent_of_equity）：两者均属非线性（fixed=false、exact=true），重跑各自引擎均精确归零；
//     已知差异说明：旧引擎（strategy-sim.ts S4）按 equity * pct / (price * (1 + r)) 预留开仓手续费，
//     Pine（broker.rs）按 TradingView 语义直接取 equity * pct / price，因此高费率下两者回本点存在 ~0.2% 相对差异。
//  3. 零成本已亏损或无成交、大本金小仓位：两边结果一致。

const DAY = 86_400_000
const START = Date.UTC(2026, 0, 1)
const MAX_STEPS = 40

const round2 = (value: number) => Math.round(value * 100) / 100

function makeBars(count: number): StrategyBar[] {
  const bars: StrategyBar[] = []
  let prev = 100
  for (let index = 0; index < count; index++) {
    // 带温和上行趋势的正弦波，保证零成本净盈利且全部交易在样本末平仓。
    const close = round2(100 + index * 0.15 + 7 * Math.sin(index * 0.42))
    const open = index === 0 ? close : prev
    prev = close
    bars.push({
      time: START + index * DAY,
      open,
      high: round2(Math.max(open, close) + 0.5),
      low: round2(Math.min(open, close) - 0.5),
      close,
      volume: 1e9,
    })
  }
  return bars
}

function sma(closes: readonly number[], period: number): (number | null)[] {
  const out: (number | null)[] = []
  let sum = 0
  for (let index = 0; index < closes.length; index++) {
    sum += closes[index]!
    if (index >= period) sum -= closes[index - period]!
    out.push(index >= period - 1 ? sum / period : null)
  }
  return out
}

function maCrossIntents(bars: readonly StrategyBar[], fast: number, slow: number): StrategyIntentInput[] {
  const closes = bars.map((bar) => bar.close)
  const f = sma(closes, fast)
  const s = sma(closes, slow)
  const intents: StrategyIntentInput[] = []
  for (let bar = 1; bar < bars.length; bar++) {
    const [fNow, sNow, fPrev, sPrev] = [f[bar], s[bar], f[bar - 1], s[bar - 1]]
    if (fNow === null || sNow === null || fPrev === null || sPrev === null) continue
    if (fNow > sNow && fPrev <= sPrev) intents.push({ bar, kind: 'entry', signal: 0, direction: 1, qty: 1 })
    if (fNow < sNow && fPrev >= sPrev) intents.push({ bar, kind: 'close', signal: 0 })
  }
  return intents
}

const toPineBars = (bars: readonly StrategyBar[]): PineBar[] =>
  bars.map((bar) => [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume])

function pineLastEquity(strategy: PineStrategy): number {
  let last = strategy.initial_capital
  for (const value of strategy.equity) if (value !== null) last = value
  return last
}

function pineTurnover(strategy: PineStrategy): number {
  let turnover = 0
  for (const trade of strategy.trades) {
    turnover += trade.quantity * trade.entry_price
    if (trade.exit_bar !== null && trade.exit_price !== null) turnover += trade.quantity * trade.exit_price
  }
  return turnover
}

function solvePineBreakEven(runAt: (commissionPercent: number) => PineStrategy): BreakEven {
  const free = runAt(0)
  const capital = free.initial_capital
  const net = pineLastEquity(free) - capital
  const turnover = pineTurnover(free)
  const noise = Math.max(capital, turnover) * 1e-12
  const zero = Math.max(net * 1e-6, noise)
  if (net <= noise || turnover <= 0) return { net, funding: null, commission: null, exact: true, fixed: true }
  const at = (rate: number) => pineLastEquity(runAt(rate)) - capital
  let low = 0
  let lowNet = net
  let guess = (net / turnover) * 100
  let value = at(guess)
  if (Math.abs(value) <= zero) return { net, funding: null, commission: guess, exact: true, fixed: true }
  while (value > zero && guess < 100) {
    low = guess
    lowNet = value
    guess *= 2
    value = at(guess)
  }
  const done = (): BreakEven => {
    const exact = Math.abs(value) <= zero
    return { net, funding: null, commission: exact ? guess : low, exact, fixed: false }
  }
  if (value > zero) return done()
  let high = guess
  let highNet = value
  for (let step = 0; step < MAX_STEPS && Math.abs(value) > zero && high - low > high * 1e-9; step++) {
    const chord = low + ((high - low) * lowNet) / (lowNet - highNet)
    guess = step % 3 === 2 ? (low + high) / 2 : chord
    value = at(guess)
    if (value > 0) [low, lowNet] = [guess, value]
    else [high, highNet] = [guess, value]
  }
  return done()
}

describe('Pine 与旧脚本回本费率逐笔对账（#3987 第 2 项）', () => {
  let pine: PineEngine

  beforeAll(async () => {
    const wasmPath = createRequire(import.meta.url).resolve('@katanaview/pine-wasm/pine.wasm')
    pine = await loadPine(await readFile(wasmPath))
  })

  it('固定手数均线交叉：逐笔交易、零成本毛利与回本费率与旧 findBreakEven 完全一致', () => {
    const bars = makeBars(110)
    // 截断到最后一笔已平仓之后，避免未平仓单边手续费差异（待 #4015 合并后未平仓也对齐）。
    const rawIntents = maCrossIntents(bars, 3, 7)
    const lastClose = rawIntents.findLast((item) => item.kind === 'close')!
    const trimmed = bars.slice(0, lastClose.bar + 3)
    const intents = maCrossIntents(trimmed, 3, 7)
    const pineBars = toPineBars(trimmed)
    const settings: BacktestSettings = {
      initialCapital: 10_000,
      commissionPercent: 0,
      slippageTicks: 0,
      tickSize: '0.01',
      qtyStep: '0',
      qtyType: 'fixed',
      qtyValue: 1,
    }
    const sourceAt = (commission: number) => `//@version=6
strategy("MA Parity", overlay = true, initial_capital = 10000, default_qty_type = strategy.fixed, default_qty_value = 1, commission_type = strategy.commission.percent, commission_value = ${commission})
f = ta.sma(close, 3)
s = ta.sma(close, 7)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.close("L")
`
    const runPineAt = (commission: number) => {
      const res = pine.run({ source: sourceAt(commission), bars: pineBars, intervalMs: DAY, ticker: '', tick: 0.01 })
      if (!res.ok || !res.strategy) throw new Error('Pine run failed')
      return res.strategy
    }

    const legacyFree = runBacktest(trimmed, intents, settings)
    const pineFree = runPineAt(0)
    expect(pineFree.trades.length).toBeGreaterThan(3)
    expect(pineFree.trades).toHaveLength(legacyFree.trades.length)
    for (let i = 0; i < legacyFree.trades.length; i++) {
      const p = pineFree.trades[i]!
      const l = legacyFree.trades[i]!
      expect(p.entry_bar).toBe(l.entryBar)
      expect(p.exit_bar).toBe(l.exitBar)
      expect(p.entry_price).toBeCloseTo(l.entryPrice, 6)
      expect(p.exit_price!).toBeCloseTo(l.exitPrice!, 6)
      expect(p.profit).toBeCloseTo(l.pnl, 6)
    }

    const legacyBe = findBreakEven(trimmed, intents, settings)
    const pineBe = solvePineBreakEven(runPineAt)
    expect(legacyBe.commission).not.toBeNull()
    expect(pineBe.exact).toBe(legacyBe.exact)
    expect(pineBe.fixed).toBe(legacyBe.fixed)
    expect(pineBe.net).toBeCloseTo(legacyBe.net, 6)
    expect(pineBe.commission!).toBeCloseTo(legacyBe.commission!, 6)
    const checkZero = runPineAt(pineBe.commission!)
    expect(pineLastEquity(checkZero) - checkZero.initial_capital).toBeCloseTo(0, 4)
  })

  it('按权益定仓（100% 权益两笔）：两者均为非线性回本且重跑归零，差异仅来自开仓手续费预留公式', () => {
    const prices: [number, number][] = [
      [100, 100],
      [100, 100],
      [100, 100],
      [100, 100],
      [200, 100],
      [100, 100],
      [50.5, 50.5],
      [50.5, 50.5],
    ]
    const bars: StrategyBar[] = prices.map(([open, close], index) => ({
      time: START + index * DAY,
      open,
      high: Math.max(open, close),
      low: Math.min(open, close),
      close,
      volume: 1e9,
    }))
    const pineBars = toPineBars(bars)
    const intents: StrategyIntentInput[] = [
      { bar: 0, kind: 'entry', signal: 0, direction: 1, qty: null },
      { bar: 3, kind: 'close', signal: 0 },
      { bar: 4, kind: 'entry', signal: 0, direction: 1, qty: null },
      { bar: 5, kind: 'close', signal: 0 },
    ]
    const wholeEquity: BacktestSettings = {
      initialCapital: 1000,
      commissionPercent: 0,
      slippageTicks: 0,
      tickSize: '0.01',
      qtyStep: '0',
      qtyType: 'percent_of_equity',
      qtyValue: 100,
    }
    const sourceAt = (commission: number) => `//@version=6
strategy("Equity Parity", overlay = true, initial_capital = 1000, default_qty_type = strategy.percent_of_equity, default_qty_value = 100, commission_type = strategy.commission.percent, commission_value = ${commission})
if bar_index == 0
    strategy.entry("L1", strategy.long)
if bar_index == 3
    strategy.close("L1")
if bar_index == 4
    strategy.entry("L2", strategy.long)
if bar_index == 5
    strategy.close("L2")
`
    const runPineAt = (commission: number) => {
      const res = pine.run({ source: sourceAt(commission), bars: pineBars, intervalMs: DAY, ticker: '', tick: 0.01 })
      if (!res.ok || !res.strategy) throw new Error('Pine run failed')
      return res.strategy
    }

    const legacyBe = findBreakEven(bars, intents, wholeEquity)
    const pineBe = solvePineBreakEven(runPineAt)
    expect(pineBe.exact).toBe(true)
    expect(pineBe.fixed).toBe(false)
    expect(legacyBe.exact).toBe(true)
    expect(legacyBe.fixed).toBe(false)
    expect(pineBe.net).toBeCloseTo(legacyBe.net, 6)
    expect(pineBe.commission! * 100).toBeGreaterThan(20)
    // 旧引擎按 equity / (price * (1 + r)) 缩减买入手数（24.88 bp），Pine 按 equity / price 全额开仓（22.15 bp），差约 2.73 bp。
    expect(pineBe.commission!).toBeGreaterThan(0.22)
    expect(pineBe.commission!).toBeLessThan(0.225)
    expect(legacyBe.commission!).toBeGreaterThan(0.245)
    expect(legacyBe.commission!).toBeLessThan(0.252)
    expect(Math.abs(pineBe.commission! - legacyBe.commission!)).toBeLessThan(0.03)
    const verify = runPineAt(pineBe.commission!)
    expect(pineLastEquity(verify) - verify.initial_capital).toBeCloseTo(0, 3)
  })

  it('零成本亏损策略与大本金小仓位：与旧 findBreakEven 一致', () => {
    const bars: StrategyBar[] = [
      [100, 100],
      [100, 100],
      [100.05, 100.05],
      [100.05, 100.05],
    ].map(([open, close], index) => ({
      time: START + index * DAY,
      open,
      high: Math.max(open, close),
      low: Math.min(open, close),
      close,
      volume: 1e9,
    }))
    const pineBars = toPineBars(bars)
    const intents: StrategyIntentInput[] = [
      { bar: 0, kind: 'entry', signal: 0, direction: 1, qty: 1 },
      { bar: 1, kind: 'close', signal: 0 },
    ]
    const large: BacktestSettings = {
      initialCapital: 1_000_000,
      commissionPercent: 0,
      slippageTicks: 0,
      tickSize: '0.01',
      qtyStep: '0',
      qtyType: 'fixed',
      qtyValue: 1,
    }
    const sourceAt = (commission: number, dir: 'long' | 'short') => `//@version=6
strategy("Tiny", overlay = true, initial_capital = 1000000, default_qty_type = strategy.fixed, default_qty_value = 1, commission_type = strategy.commission.percent, commission_value = ${commission})
if bar_index == 0
    strategy.entry("T", strategy.${dir})
if bar_index == 1
    strategy.close("T")
`
    const runDir = (dir: 'long' | 'short') => (commission: number) => {
      const res = pine.run({
        source: sourceAt(commission, dir),
        bars: pineBars,
        intervalMs: DAY,
        ticker: '',
        tick: 0.01,
      })
      if (!res.ok || !res.strategy) throw new Error('Pine run failed')
      return res.strategy
    }
    const legacyTiny = findBreakEven(bars, intents, large)
    const pineTiny = solvePineBreakEven(runDir('long'))
    expect(pineTiny.net).toBeCloseTo(legacyTiny.net, 6)
    expect(pineTiny.commission!).toBeCloseTo(legacyTiny.commission!, 6)

    const shortIntents: StrategyIntentInput[] = [
      { bar: 0, kind: 'entry', signal: 0, direction: -1, qty: 1 },
      { bar: 1, kind: 'close', signal: 0 },
    ]
    const legacyLoss = findBreakEven(bars, shortIntents, large)
    const pineLoss = solvePineBreakEven(runDir('short'))
    expect(pineLoss.commission).toBeNull()
    expect(legacyLoss.commission).toBeNull()
    expect(pineLoss.net).toBeCloseTo(legacyLoss.net, 6)
  })
})
