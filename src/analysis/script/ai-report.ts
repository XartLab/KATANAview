// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { buyAndHold, reportStats } from '@katanaview/market/backtest-stats'
import type { PineDiagnostic, PineResult } from '@katanaview/pine-wasm'
import type { BacktestTrade } from '../../connections/sources/research'
import { toBacktest } from '../pine/strategy'

// #4001：切完再交给引擎。报告、日志、其他品种的截止时间都只用这段行情。
export function scriptSample(all: readonly Bar[], final = false): Sample {
  const end = final ? all.length : Math.floor(all.length * 0.8)
  return { bars: final ? all : all.slice(0, end), heldOut: all.length - end, final }
}

type Sample = { bars: readonly Bar[]; heldOut: number; final: boolean }
type Group = { name: string; trades: number; netProfit: number }
function groupBy(trades: BacktestTrade[], key: (trade: BacktestTrade) => string) {
  const groups = new Map<string, Group>()
  for (const trade of trades) {
    const name = key(trade)
    const row = groups.get(name) ?? { name, trades: 0, netProfit: 0 }
    row.trades++
    row.netProfit += trade.pnl
    groups.set(name, row)
  }
  return [...groups.values()]
}

function drawdownTimes(equity: number[], bars: readonly Bar[], capital: number, drop: number) {
  if (drop === 0) return null
  let peak = capital
  let start: number | null = null
  for (const [i, value] of equity.entries()) {
    if (value >= peak) {
      peak = value
      start = bars[i]!.time
    }
    if (value - peak === drop) return { start, end: bars[i]!.time }
  }
  return null
}

// 交给 MCP 前按实际 JSON 字符数裁剪，保留完整的对象和省略项计数。
const LIMIT = 40_000
function fit<T extends object>(report: T, lists: [string, unknown[]][]) {
  const omitted: Record<string, number> = {}
  const output: T & { omitted?: Record<string, number> } = report
  let size = JSON.stringify(output).length
  if (size <= LIMIT) return output
  output.omitted = omitted
  for (const [name, list] of lists) {
    while (list.length && size > LIMIT) {
      do {
        size -= JSON.stringify(list.pop()).length + (list.length ? 1 : 0)
        omitted[name] = (omitted[name] ?? 0) + 1
      } while (list.length && size > LIMIT)
      size = JSON.stringify(output).length
    }
    if (size <= LIMIT) break
  }
  return output
}

const diagnostic = ({ range, message, code }: PineDiagnostic) => ({
  line: range.start.line,
  column: range.start.column,
  reason: message,
  code,
})

const BEFORE = 12
const AFTER = 6
/** 进场前到出场后，一根写成 [时间, 开, 高, 低, 收]；拿得久的只留进场、出场两头，不然最亏的几笔反而一根都塞不下。 */
function tradeBars(bars: readonly Bar[], entry: number, exit: number) {
  return bars.flatMap(({ time, open, high, low, close }, i) =>
    i >= entry - BEFORE && i <= exit + AFTER && (i <= entry + BEFORE || i >= exit - BEFORE)
      ? [[time, open, high, low, close] as const]
      : [],
  )
}

export function aiReport(result: PineResult, { bars, heldOut, final }: Sample) {
  const sample = { bars: bars.length, heldOut }
  if (!result.ok) {
    // 运行时错误可以携带脚本拼出来的价格，最终验算不能把它当诊断回传。
    if (final) return { ok: false, message: 'Final run failed. Diagnose with final=false.' } as const
    const errors = result.diagnostics?.map(diagnostic) ?? []
    if (!errors.length) errors.push({ line: 1, column: 1, reason: result.error ?? 'Pine failed', code: 'Pine' })
    return fit({ ok: false as const, ...sample, errors }, [['errors', errors]])
  }
  const strategy = result.strategy
  if (!strategy) {
    if (final) return { ok: false, message: 'Final checks require a strategy.' } as const
    const lines = result.plots.map(({ title, id, values }) => ({
      name: title ?? `plot ${id}`,
      values: values.slice(-5),
    }))
    for (const { title, id, value } of result.hlines) lines.push({ name: title ?? `hline ${id}`, values: [value] })
    const warnings = result.warnings.map(diagnostic)
    const logs = [...(result.logs ?? [])]
    return fit({ ...sample, lines, warnings, logs, logsDropped: result.logsDropped ?? 0 }, [
      ['logs', logs],
      ['warnings', warnings],
      ['lines', lines],
    ])
  }
  const {
    result: { trades, equity },
    signals,
  } = toBacktest(strategy)
  const capital = strategy.initial_capital
  const stats = reportStats(trades, equity, capital)
  const summary = { netProfit: stats.netProfit, trades: stats.count, maxDrawdown: stats.maxDrawdown }
  if (final) {
    const checked: typeof summary & { heldOut?: never } = summary
    return checked
  }
  const closed = trades.filter((trade) => !trade.open).sort((a, b) => a.pnl - b.pnl)
  const signal = (trade: BacktestTrade) => signals[trade.signal]!
  const exit = (trade: BacktestTrade) =>
    strategy.trades[trade.id]!.exit_reason ?? trade.exitReason ?? (trade.exitSignal === null ? 'close-all' : 'signal')
  const detail = (trade: BacktestTrade) => ({
    ...trade,
    signal: signal(trade),
    exitReason: exit(trade),
    exitSignal: trade.exitSignal === null ? null : signals[trade.exitSignal],
    bars: tradeBars(bars, trade.entryBar, trade.exitBar!),
  })
  const worst = closed
    .filter((trade) => trade.pnl < 0)
    .slice(0, 5)
    .map(detail)
  const best = closed
    .filter((trade) => trade.pnl > 0)
    .slice(-3)
    .reverse()
    .map(detail)
  const bySide = groupBy(closed, (trade) => trade.side)
  const bySignal = groupBy(closed, signal)
  const byExit = groupBy(closed, exit)
  const orders = (strategy.unfilled ?? []).map(([bar, reason]) => ({ bar, reason }))
  const rejected = [...strategy.rejected]
  const noFills = trades.length ? undefined : { status: orders.length ? 'unfilled' : 'no-orders', orders, rejected }
  const report = {
    ...sample,
    ...summary,
    winRate: stats.winRate,
    profitFactor: stats.profitFactor,
    commission: stats.commission,
    drawdown: drawdownTimes(equity, bars, capital, stats.maxDrawdown),
    buyAndHold: buyAndHold(bars[0]!.open, [bars.at(-1)!.close], capital)[0]! - capital,
    bySide,
    bySignal,
    byExit,
    worst,
    best,
    noFills,
    openTrades: trades.length - closed.length,
  }
  const candles: [string, unknown[]][] = [...worst, ...best].map((trade) => ['bars', trade.bars])
  return fit(report, [
    ...candles,
    ['rejected', rejected],
    ['orders', orders],
    ['worst', worst],
    ['best', best],
    ['byExit', byExit],
    ['bySignal', bySignal],
  ])
}
