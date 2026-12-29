// SPDX-License-Identifier: AGPL-3.0-only
import type { BacktestSettings } from '@katanaview/execution/backtest'
import type { StrategyBar, StrategyIntentInput } from '@katanaview/execution/strategy'
import { describe, expect, it } from 'vite-plus/test'
import { ashareBarLimits, ashareFees, tradingDayIndex } from './route.ts'
import { splitStats, type StatsOptions } from './split-stats.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const settings: BacktestSettings = {
  initialCapital: 10_000,
  commissionPercent: 0,
  slippageTicks: 0,
  tickSize: '0.01',
  qtyStep: '0',
  qtyType: 'fixed',
  qtyValue: 1,
}
const flat = (time: number, price = 100): StrategyBar => ({
  time,
  open: price,
  high: price,
  low: price,
  close: price,
  volume: 1e9,
})
const buy = (bar: number, qty: number): StrategyIntentInput => ({ bar, kind: 'entry', signal: 0, direction: 1, qty })
const sell = (bar: number): StrategyIntentInput => ({ bar, kind: 'close', signal: 0 })
const upTo = (list: readonly StrategyIntentInput[]) => (count: number) => list.filter(({ bar }) => bar < count)
const later = (bars: readonly StrategyBar[], from: number, by: number) =>
  bars.map((bar, at) => (at >= from ? { ...bar, time: bar.time + by } : bar))
const basis = (split: number): StatsOptions => ({
  split,
  perYear: { inSample: 365, whole: 365 },
  riskFreePercent: 3,
  daily: true,
})

describe('样本内只看它自己那段（决策记录 0065）', () => {
  it('审查原例：样本外整体晚一小时，样本内的盈亏和排名都不变', () => {
    const start = Date.UTC(2026, 11, 7, 3)
    const bars = Array.from({ length: 120 }, (_, at) => flat(start + at * HOUR, at === 83 ? 100.15 : 100))
    const trades = Array.from({ length: 60 }, (_, at) => (at % 2 === 0 ? buy(at, 1) : sell(at)))
    const run = (data: StrategyBar[], list: StrategyIntentInput[]) => {
      const exits = { stopLossPercent: null, takeProfitPercent: null, maxHoldDays: 1, days: tradingDayIndex(data) }
      return splitStats(data, upTo(list), { ...settings, commissionPercent: 0.1, exits }, basis(84)).inSample
    }
    for (const list of [[...trades, buy(59, 1)], trades])
      expect(run(later(bars, 84, HOUR), list)).toEqual(run(bars, list))
  })

  it('审查原例：最后一根推到周六，样本内的夏普和排名都不变', () => {
    const start = Date.UTC(2026, 11, 7)
    const bars = Array.from({ length: 120 }, (_, at) =>
      flat(start + at * HOUR, [2, 18, 42, 66].includes(at) ? 101 : 100),
    )
    const list = (size: (bar: number) => number) =>
      Array.from({ length: 68 }, (_, at) => (at % 2 === 0 ? buy(at, size(at)) : sell(at)))
    const sharpe = (data: StrategyBar[], size: (bar: number) => number) =>
      splitStats(data, upTo(list(size)), settings, basis(84)).inSample.sharpe
    const a = (bar: number) => (bar === 16 || bar === 64 ? 1.4 : 0.8)
    const saturday = later(bars, 119, HOUR)
    expect(sharpe(bars, a)).not.toBeNull()
    expect(sharpe(saturday, a)).toBe(sharpe(bars, a))
  })

  it('样本外换成随机数据、推迟、跨周末、清空：样本内每个数和名次逐字段不变，脚本往后看也一样', () => {
    let trades = 0
    for (let seed = 0; seed < 60; seed++) {
      const random = randomOf(seed)
      const ashare = seed % 3 === 0
      const step = seed % 2 === 0 ? HOUR : DAY
      const split = 70
      const walk = (from: number, count: number, last: number) =>
        Array.from({ length: count }, (_, at): StrategyBar => {
          const open = cents(last * (1 + (random() - 0.5) * 0.04))
          const close = cents(open * (1 + (random() - 0.5) * 0.04))
          last = close
          return {
            time: from + at * step,
            open,
            high: cents(Math.max(open, close) * (1 + random() * 0.02)),
            low: cents(Math.min(open, close) * (1 - random() * 0.02)),
            close,
            volume: random() < 0.5 ? 400 : 1e6,
          }
        })
      const start = Date.UTC(2026, 11, 7, Math.floor(random() * 24))
      const head = walk(start, split, 20)
      const end = start + split * step
      const tails = [
        walk(end, 30, 20),
        walk(end, 30, 900),
        walk(end + HOUR, 30, 20),
        walk(end + 3 * DAY, 30, 20),
        walk(end + 400 * DAY, 5, 1),
        [],
      ]
      const exits = {
        stopLossPercent: random() < 0.5 ? 3 : null,
        takeProfitPercent: random() < 0.5 ? 2 : null,
        maxHoldDays: random() < 0.5 ? 1 : null,
      }
      const rates = Array.from({ length: 500 }, () => (random() - 0.5) * 0.1)
      // 三组参数；意图故意拿整段的长度和最后一根的收盘来算，等于脚本往后看。
      const combos = [2, 3, 5].map((every) => (data: readonly StrategyBar[]) => (count: number) => {
        const seen = data.slice(0, count)
        const shift = (count + Math.floor(seen.at(-1)!.close)) % every
        return seen.flatMap((_, at) => ((at + shift) % every === 0 ? [buy(at, 100)] : at % 4 === 1 ? [sell(at)] : []))
      })
      const outcome = tails.map((tail, at) => {
        const data = [...head, ...tail]
        const { limits, days } = ashareBarLimits(data, 0.01, 10)
        const funding = {
          rows: rates.map((rate, row) => ({
            time: start + row * 8 * HOUR,
            rate: start + row * 8 * HOUR < end ? rate : rate * at * 50,
          })),
          gap: 8 * HOUR,
        }
        const all: BacktestSettings = {
          ...settings,
          initialCapital: ashare ? 2500 : 400,
          commissionPercent: 0.05,
          netRebalance: seed % 4 === 1,
          exits: { ...exits, days },
          ...(ashare
            ? { ashare: { settlement: 'T+1', lot: { min: 100, step: 100 }, limits, days, fees: ashareFees(true) } }
            : { funding }),
        }
        const rows = combos.map((intents) => splitStats(data, intents(data), all, basis(split)).inSample)
        return { rows, rank: rows.map((_, row) => row).sort((a, b) => rows[b]!.profit - rows[a]!.profit || a - b) }
      })
      for (const [at, got] of outcome.entries()) expect(got, `第 ${seed} 组，第 ${at} 种样本外`).toEqual(outcome[0])
      trades += outcome[0]!.rows[0]!.trades
    }
    expect(trades).toBeGreaterThan(300)
  })
})

const cents = (value: number) => Math.round(value * 100) / 100
const randomOf = (seed: number) => {
  let state = (seed * 2_654_435_761 + 1) >>> 0
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 4_294_967_296
  }
}
