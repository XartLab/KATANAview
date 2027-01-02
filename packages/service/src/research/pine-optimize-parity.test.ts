// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runBacktest, type BacktestSettings } from '@katanaview/execution/backtest'
import type { StrategyBar, StrategyIntentInput } from '@katanaview/execution/strategy'
import {
  segmentStats,
  splitBar,
  type SegmentBasis,
  type SegmentStats,
  type StatsTrade,
} from '@katanaview/market/backtest-stats'
import { loadPine, type PineBar, type PineEngine, type PineStrategy } from '@katanaview/pine-wasm'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { splitStats, type StatsOptions } from './split-stats.ts'

// 参数优化迁给 Pine（#3987 第 1 项）的逐笔与分段读数对账：同一段行情、同一组均线交叉参数，
// 分别跑 Pine 引擎（@katanaview/pine-wasm）与旧脚本回测（simulateStrategy / splitStats），核对：
//  1. 零手续费时：每一笔成交的进出场位置、价格、盈亏，以及样本内/样本外/整段全部 SegmentStats 逐项一致。
//  2. 含手续费（0.05%）时：所有已平仓交易逐笔完全一致；未平仓柱上当前 main 的 Pine 权益尚未在持仓期间预先扣除开仓手续费
//     （待上游同步 PR #4015 合并后对齐），平仓后权益恢复一致，样本分段差异以开仓单边手续费为上界。
//  3. 样本外行情大幅扰动时，Pine 样本内分段读数逐字段不变（无前视泄露）。

const DAY = 86_400_000
const START = Date.UTC(2026, 0, 1)

const round2 = (value: number) => Math.round(value * 100) / 100

function makeBars(count: number): StrategyBar[] {
  const bars: StrategyBar[] = []
  let prev = 100
  for (let index = 0; index < count; index++) {
    const close = round2(100 + 8 * Math.sin(index * 0.45) + 3 * Math.cos(index * 0.19))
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

const pineSource = (commissionPercent: number) => {
  const header = [
    'strategy("MA Cross Parity"',
    'overlay = true',
    'initial_capital = 10000',
    'default_qty_type = strategy.fixed',
    'default_qty_value = 1',
    'commission_type = strategy.commission.percent',
    `commission_value = ${commissionPercent})`,
  ].join(', ')
  return `//@version=6
${header}
fast = input.int(3, "Fast length", minval = 1)
slow = input.int(7, "Slow length", minval = 2)
f = ta.sma(close, fast)
s = ta.sma(close, slow)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.close("L")
`
}

const toPineBars = (bars: readonly StrategyBar[]): PineBar[] =>
  bars.map((bar) => [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume])

function pineSegment(
  strategy: PineStrategy,
  times: readonly number[],
  from: number,
  to: number,
  basis: SegmentBasis,
): SegmentStats {
  let last = strategy.initial_capital
  const equity = strategy.equity.map((value) => (last = value ?? last))
  const trades: StatsTrade[] = strategy.trades.map((trade) => ({
    pnl: trade.profit,
    commission: trade.commission,
    open: trade.exit_bar === null,
    entryBar: trade.entry_bar,
    exitBar: trade.exit_bar,
  }))
  return segmentStats({ times, equity, trades, initialCapital: strategy.initial_capital }, from, to, basis)
}

function runPineSplit(
  pine: PineEngine,
  bars: readonly StrategyBar[],
  source: string,
  inputs: Record<string, number>,
  options: StatsOptions,
) {
  const wholeRes = pine.run({
    source,
    bars: toPineBars(bars),
    intervalMs: DAY,
    ticker: '',
    tick: 0.01,
    inputs,
    logs: false,
  })
  const inRes = pine.run({
    source,
    bars: toPineBars(bars.slice(0, options.split)),
    intervalMs: DAY,
    ticker: '',
    tick: 0.01,
    inputs,
    logs: false,
  })
  if (!wholeRes.ok || !wholeRes.strategy || !inRes.ok || !inRes.strategy) throw new Error('Pine run failed')
  const times = bars.map((bar) => bar.time)
  return {
    wholeStrategy: wholeRes.strategy,
    inStrategy: inRes.strategy,
    whole: pineSegment(wholeRes.strategy, times, 0, bars.length, {
      perYear: options.perYear.whole,
      riskFreePercent: options.riskFreePercent,
      daily: options.daily,
    }),
    inSample: pineSegment(inRes.strategy, times.slice(0, options.split), 0, options.split, {
      perYear: options.perYear.inSample,
      riskFreePercent: options.riskFreePercent,
      daily: options.daily,
    }),
    outSample: pineSegment(wholeRes.strategy, times, options.split, bars.length, {
      perYear: options.perYear.whole,
      riskFreePercent: options.riskFreePercent,
      daily: options.daily,
    }),
  }
}

function expectSegmentClose(actual: SegmentStats, expected: SegmentStats, digits = 6) {
  expect(actual.trades).toBe(expected.trades)
  expect(actual.profit).toBeCloseTo(expected.profit, digits)
  expect(actual.maxDrawdown).toBeCloseTo(expected.maxDrawdown, digits)
  expect(actual.maxDrawdownRate).toBeCloseTo(expected.maxDrawdownRate, digits)
  for (const field of ['returnRate', 'sharpe', 'profitFactor', 'winRate'] as const) {
    if (expected[field] === null) expect(actual[field]).toBeNull()
    else expect(actual[field]).toBeCloseTo(expected[field]!, digits)
  }
}

describe('Pine 与旧脚本回测参数优化逐笔及分段读数对账（#3987）', () => {
  let pine: PineEngine
  const bars = makeBars(120)
  const split = splitBar(bars.length)
  const options: StatsOptions = {
    split,
    perYear: { inSample: 365, whole: 365 },
    riskFreePercent: 2,
    daily: true,
  }
  const baseSettings: BacktestSettings = {
    initialCapital: 10_000,
    commissionPercent: 0,
    slippageTicks: 0,
    tickSize: '0.01',
    qtyStep: '0',
    qtyType: 'fixed',
    qtyValue: 1,
  }

  beforeAll(async () => {
    const wasmPath = createRequire(import.meta.url).resolve('@katanaview/pine-wasm/pine.wasm')
    pine = await loadPine(await readFile(wasmPath))
  })

  it('零手续费：2x2 参数网格在整段、样本内、样本外逐笔交易与全部 SegmentStats 完全一致', () => {
    const source = pineSource(0)
    const probe = pine.run({ source, bars: toPineBars(bars), intervalMs: DAY, ticker: '', tick: 0.01, logs: false })
    if (!probe.ok) throw new Error('Pine probe failed')
    const [fastId, slowId] = probe.inputs.map((input) => input.id)
    expect([fastId, slowId]).toHaveLength(2)

    for (const [fast, slow] of [
      [3, 7],
      [3, 11],
      [5, 7],
      [5, 11],
    ] as const) {
      const legacyWhole = runBacktest(bars, maCrossIntents(bars, fast, slow), baseSettings)
      const legacySplit = splitStats(
        bars,
        (count) => maCrossIntents(bars.slice(0, count), fast, slow),
        baseSettings,
        options,
      )
      const pineOut = runPineSplit(pine, bars, source, { [fastId!]: fast, [slowId!]: slow }, options)

      // 逐笔交易核对
      expect(pineOut.wholeStrategy.trades.length).toBeGreaterThan(5)
      expect(pineOut.wholeStrategy.trades).toHaveLength(legacyWhole.trades.length)
      for (let i = 0; i < legacyWhole.trades.length; i++) {
        const p = pineOut.wholeStrategy.trades[i]!
        const l = legacyWhole.trades[i]!
        expect(p.entry_bar).toBe(l.entryBar)
        expect(p.exit_bar).toBe(l.exitBar)
        expect(p.entry_price).toBeCloseTo(l.entryPrice, 6)
        if (l.exitPrice === null) expect(p.exit_price).toBeNull()
        else expect(p.exit_price).toBeCloseTo(l.exitPrice, 6)
        expect(p.profit).toBeCloseTo(l.pnl, 6)
        expect(p.commission).toBeCloseTo(l.commission, 6)
      }

      // 三段 SegmentStats 核对
      expectSegmentClose(pineOut.whole, legacySplit.whole, 6)
      expectSegmentClose(pineOut.inSample, legacySplit.inSample, 6)
      expectSegmentClose(pineOut.outSample, legacySplit.outSample, 6)
    }
  })

  it('含 0.05% 手续费：所有已平仓交易逐笔完全一致，三段已平仓统计一致，持仓期权益仅差未平单边开仓手续费', () => {
    const commissionPercent = 0.05
    const source = pineSource(commissionPercent)
    const probe = pine.run({ source, bars: toPineBars(bars), intervalMs: DAY, ticker: '', tick: 0.01, logs: false })
    if (!probe.ok) throw new Error('Pine probe failed')
    const [fastId, slowId] = probe.inputs.map((input) => input.id)
    const settings: BacktestSettings = { ...baseSettings, commissionPercent }

    const legacyWhole = runBacktest(bars, maCrossIntents(bars, 3, 7), settings)
    const legacySplit = splitStats(bars, (count) => maCrossIntents(bars.slice(0, count), 3, 7), settings, options)
    const pineOut = runPineSplit(pine, bars, source, { [fastId!]: 3, [slowId!]: 7 }, options)

    const legacyClosed = legacyWhole.trades.filter((trade) => !trade.open)
    const pineClosed = pineOut.wholeStrategy.trades.filter((trade) => trade.exit_bar !== null)
    expect(pineClosed.length).toBeGreaterThan(5)
    expect(pineClosed).toHaveLength(legacyClosed.length)
    for (let i = 0; i < legacyClosed.length; i++) {
      const p = pineClosed[i]!
      const l = legacyClosed[i]!
      expect(p.entry_bar).toBe(l.entryBar)
      expect(p.exit_bar).toBe(l.exitBar)
      expect(p.entry_price).toBeCloseTo(l.entryPrice, 6)
      expect(p.exit_price).toBeCloseTo(l.exitPrice!, 6)
      expect(p.commission).toBeCloseTo(l.commission, 6)
      expect(p.profit).toBeCloseTo(l.pnl, 6)
    }

    // 仅依赖已平仓交易的指标完全一致
    for (const part of ['whole', 'inSample', 'outSample'] as const) {
      expect(pineOut[part].trades).toBe(legacySplit[part].trades)
      expect(pineOut[part].winRate).toBeCloseTo(legacySplit[part].winRate!, 6)
      expect(pineOut[part].profitFactor).toBeCloseTo(legacySplit[part].profitFactor!, 6)
      // 若切分点或期末恰好有未平仓单，差异不超过该笔单边开仓手续费（约 115 * 0.0005 < 0.08）
      expect(Math.abs(pineOut[part].profit - legacySplit[part].profit)).toBeLessThan(0.1)
    }
  })

  it('样本外剧烈扰动不影响 Pine 样本内分段读数（零前视泄露）', () => {
    const source = pineSource(0.05)
    const probe = pine.run({ source, bars: toPineBars(bars), intervalMs: DAY, ticker: '', tick: 0.01, logs: false })
    if (!probe.ok) throw new Error('Pine probe failed')
    const [fastId, slowId] = probe.inputs.map((input) => input.id)
    const inputs = { [fastId!]: 3, [slowId!]: 7 }

    const perturbed = bars.map((bar, index) =>
      index >= split ? { ...bar, open: 500, high: 520, low: 480, close: 510 } : bar,
    )
    const calm = runPineSplit(pine, bars, source, inputs, options)
    const shocked = runPineSplit(pine, perturbed, source, inputs, options)
    expect(shocked.inSample).toEqual(calm.inSample)
    expect(shocked.outSample.profit).not.toBe(calm.outSample.profit)
  })
})
