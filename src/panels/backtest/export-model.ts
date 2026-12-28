// SPDX-License-Identifier: AGPL-3.0-only
import type { BacktestTrade } from '../../connections/sources/research'
import { reportStats, type ReportStats } from '@katanaview/market/backtest-stats'

// 策略报告的分标的统计与 CSV 导出（#2170；TSP B10、B13：概要、净值曲线、交易明细、分标的统计四段，带 BOM）。纯函数。
// 分标的统计：同一个工作区里同一个策略（脚本标题相同）在各张图（各个品种）上的结果，一个品种一行；单品种回测只有一行。
// 导出拿全量：交易与净值曲线的每一行都在，不管页面上画了多少、排序成什么样。

export type SymbolRow = {
  symbol: string
  name: string
  trades: number
  winRate: number | null
  /** 期末权益减本金，含没平的浮动盈亏，跟概要页的净盈亏同一口径；收益率也是它除以本金。 */
  netProfit: number
  totalReturn: number
  maxDrawdownPct: number
  commission: number
}

export type SymbolRun = {
  symbol: string
  name: string
  initialCapital: number
  trades: readonly BacktestTrade[]
  equity: readonly number[]
}

export function symbolRows(runs: readonly SymbolRun[]): SymbolRow[] {
  return runs.map((run) => {
    const stats: ReportStats = reportStats(run.trades, run.equity, run.initialCapital)
    return {
      symbol: run.symbol,
      name: run.name,
      trades: stats.count,
      winRate: stats.winRate,
      netProfit: stats.finalEquity - run.initialCapital,
      totalReturn: (stats.finalEquity - run.initialCapital) / run.initialCapital,
      maxDrawdownPct: stats.maxDrawdownPct,
      commission: stats.commission,
    }
  })
}

const cell = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined) return ''
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}
const line = (values: readonly (string | number | null | undefined)[]) => values.map(cell).join(',')

export type CsvSection = {
  title: string
  header: readonly string[]
  rows: readonly (readonly (string | number | null)[])[]
}

/** 几段拼成一个文件：段标题一行、表头一行、数据行，段之间空一行。没有数据的值留空（不写 0）。 */
export function sectionsCsv(sections: readonly CsvSection[]): string {
  return sections
    .map((section) => [line([section.title]), line(section.header), ...section.rows.map(line)].join('\n'))
    .join('\n\n')
}
