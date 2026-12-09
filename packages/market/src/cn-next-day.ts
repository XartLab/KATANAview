// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetCell, DatasetRow, DatasetTable } from './wire/dataset.ts'

// 明日验证的判定核心（#2755，规格 #1802）：拿目标交易日定稿的那张表，找到条件说的那一行、那一列，跟阈值比，写出实际数与差多少。
// 指数、板块、涨跌分布、涨停四池、龙虎榜都走这一个判法：区别只在取哪张表（指数取那天的日 K，板块与涨跌分布取服务 15:05 存的那一份），
// 取表不在这里。纯函数，不带时钟、不带界面文字（原因给编号，由应用翻），方便以后照金样例（cn-next-day.vectors.json）换成 Rust。

export const NEXT_DAY_COMPARES = ['>=', '<=', '>', '<', '==', '!='] as const
export type NextDayCompare = (typeof NEXT_DAY_COMPARES)[number]

/** 判不出对错的原因：那天没有这一行、表不止一行又没写键、那一格不是数。 */
export type NextDayVoid = 'no-row' | 'ambiguous' | 'not-number'

export type NextDayOutcome =
  | {
      verdict: 'hit' | 'miss'
      actual: number
      /** 实际数减阈值（同一单位：% 列是百分点）。正是比阈值高，负是低，0 是持平。 */
      diff: number
      row: DatasetRow
    }
  | { verdict: 'void'; actual: DatasetCell; reason: NextDayVoid; row: DatasetRow | null }

export function compareValue(actual: number, op: NextDayCompare, threshold: number): boolean {
  switch (op) {
    case '>=':
      return actual >= threshold
    case '<=':
      return actual <= threshold
    case '>':
      return actual > threshold
    case '<':
      return actual < threshold
    case '==':
      return actual === threshold
    case '!=':
      return actual !== threshold
  }
}

/**
 * 表里的那一行：给了键就按键字段找（键按文字比，代码、日期都一样）；没给键时表只有一行（涨跌分布、市场情绪）就是它。
 * 找不到或表不止一行又没给键，返回原因。
 */
export function pickRow(
  table: Pick<DatasetTable, 'rows'>,
  keyField: string | null,
  key: string | undefined,
): { row: DatasetRow } | { reason: 'no-row' | 'ambiguous' } {
  if (key === undefined) return table.rows.length === 1 ? { row: table.rows[0] } : { reason: 'ambiguous' }
  if (keyField === null) return { reason: 'no-row' }
  const row = table.rows.find((item) => item[keyField] !== null && String(item[keyField]) === key)
  return row ? { row } : { reason: 'no-row' }
}

/**
 * 差多少：实际减阈值。两个数都是数据源的原值（% 列 0.82 是 0.82%），减出来按十亿分之一取整，
 * 免得 0.82 − 0.5 写成 0.31999999999999995（金样例要能逐位比）。
 */
export const valueDiff = (actual: number, threshold: number): number => Math.round((actual - threshold) * 1e9) / 1e9

/** 判一条：表、键字段、键、列、比较、阈值。 */
export function judgeValue(
  table: Pick<DatasetTable, 'rows'>,
  check: { keyField: string | null; key?: string; column: string; op: NextDayCompare; threshold: number },
): NextDayOutcome {
  const picked = pickRow(table, check.keyField, check.key)
  if ('reason' in picked) return { verdict: 'void', actual: null, reason: picked.reason, row: null }
  const { row } = picked
  const actual = row[check.column] ?? null
  if (typeof actual !== 'number' || !Number.isFinite(actual))
    return { verdict: 'void', actual, reason: 'not-number', row }
  return {
    verdict: compareValue(actual, check.op, check.threshold) ? 'hit' : 'miss',
    actual,
    diff: valueDiff(actual, check.threshold),
    row,
  }
}

/** 一根日 K：交易日（北京时间的日期）、收盘、成交额（元；上游不给是 null）。 */
export type DayClose = { date: string; close: number; amount: number | null }

/**
 * 指数在某个交易日的日 K 读数：收盘点位、涨跌幅、成交额。涨跌幅 = 那天收盘 ÷ 前一根日 K 收盘 − 1（单位 %，0.82 是 0.82%），
 * 口径照 TSP 盘前风向标的「全天涨幅」（tick-stock-panel backend/app/services/auction_benchmark.py 的 _enrich：
 * 用相邻两天的日 K 分区现算 close ÷ prev_close − 1，提交 51f09291，MIT，2026-12-06 读），只取思路，按我们的写法重写。
 * 那天没有日 K（还没出、停牌、不是交易日）返回 null，不拿别的日子顶；没有前一根（存档里第一天）涨跌幅是 null。
 */
export function indexDayRow(
  bars: readonly DayClose[],
  date: string,
): { last: number; changePercent: number | null; amount: number | null } | null {
  const sorted = [...bars].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const at = sorted.findIndex((bar) => bar.date === date)
  if (at < 0) return null
  const bar = sorted[at]
  const prev = at > 0 ? sorted[at - 1] : null
  const changePercent = prev && prev.close > 0 ? Math.round((bar.close / prev.close - 1) * 100 * 1e6) / 1e6 : null
  return { last: bar.close, changePercent, amount: bar.amount }
}
