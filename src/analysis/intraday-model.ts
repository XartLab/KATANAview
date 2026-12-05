// SPDX-License-Identifier: AGPL-3.0-only
import { CN_SIGNALS, type CnSignal } from '@katanaview/market/cn-intraday-signals'
import type { TableRow } from './table-rows'

// 盘中异动聚合、5 分钟涨速、行情明细三件（#2689）的纯函数：筛、计数、排、样本时长。界面在 adapters/ 的三个 View，取数在定义里。

/** 这一行的信号编号（按优先级）。 */
export const signalsOfRow = (row: TableRow): CnSignal[] =>
  (typeof row.signals === 'string' ? row.signals : '')
    .split(',')
    .map((id) => id.trim())
    .filter((id): id is CnSignal => (CN_SIGNALS as readonly string[]).includes(id))

/** 选了的信号（多选，按逗号存在数据模型里）→ 编号；认不出的丢掉。 */
export const parsePicks = (value: unknown): CnSignal[] =>
  typeof value === 'string'
    ? value.split(',').filter((id): id is CnSignal => (CN_SIGNALS as readonly string[]).includes(id))
    : []

/** 按选了的信号筛：命中其中任何一种就留（多选是「或」，同 TSP 盘中 tab 的筛选 chips）；没选是全部。行的次序不变。 */
export function filterSignalRows(rows: readonly TableRow[], picks: readonly CnSignal[]): TableRow[] {
  if (picks.length === 0) return [...rows]
  return rows.filter((row) => signalsOfRow(row).some((signal) => picks.includes(signal)))
}

/** 各信号命中几只（整张表，不受筛选影响：芯片上的数一直是全市场的）。 */
export function signalCounts(rows: readonly TableRow[]): Record<CnSignal, number> {
  const counts = Object.fromEntries(CN_SIGNALS.map((signal) => [signal, 0])) as Record<CnSignal, number>
  for (const row of rows) for (const signal of signalsOfRow(row)) counts[signal] += 1
  return counts
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/**
 * 涨速榜：只留有涨速的行，涨速榜从高到低、跌速榜从低到高（同数按代码）。另给样本时长：有涨速的行比的那两份快照相隔几分钟（最少、最多），
 * 和整张表都没有涨速时缓冲里攒了几分钟（取最多的那只）。
 */
export function speedBoard(
  rows: readonly TableRow[],
  direction: 'up' | 'down',
): { rows: TableRow[]; span: { min: number; max: number } | null; pending: number | null } {
  const ranked = rows
    .filter((row) => finite(row.speed))
    .sort(
      (a, b) =>
        (direction === 'up' ? (b.speed as number) - (a.speed as number) : (a.speed as number) - (b.speed as number)) ||
        String(a.symbol).localeCompare(String(b.symbol)),
    )
  const minutes = ranked.map((row) => row.sampleMinutes).filter(finite)
  const waiting = rows.map((row) => row.sampleMinutes).filter(finite)
  return {
    rows: ranked,
    span: minutes.length > 0 ? { min: Math.min(...minutes), max: Math.max(...minutes) } : null,
    pending: ranked.length === 0 && waiting.length > 0 ? Math.max(...waiting) : null,
  }
}

/** 行情明细的排序：数据模型里存列名与方向（desc / asc）；不认识的列回到涨跌幅从高到低。 */
export const QUOTE_COLUMNS = [
  'name',
  'last',
  'changePercent',
  'amount',
  'volume',
  'turnoverRate',
  'volumeRatio',
  'high',
  'low',
  'marketCap',
  'floatMarketCap',
] as const
export function quoteSort(sort: unknown, order: unknown): { id: string; desc: boolean } {
  const id = (QUOTE_COLUMNS as readonly string[]).includes(String(sort)) ? String(sort) : 'changePercent'
  return { id, desc: order !== 'asc' }
}

/** 只数写千分位（5,200），同表里成交量、市值的写法。 */
export const countText = (count: number): string => count.toLocaleString('en-US')
