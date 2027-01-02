// SPDX-License-Identifier: AGPL-3.0-only
import { MIN_SAMPLE_TRADES, type SegmentStats } from '@katanaview/market/backtest-stats'
import type { PineInput } from '@katanaview/pine-wasm'
import type { ScriptInput } from '../../analysis/script/definition'
import type { OptimizeRow } from '../../connections/sources/research'

// 参数优化的算法（#1105，决策记录 0065）：范围怎么展开成一组组参数、怎么排名、最好的一组周围怎么样。
//  O1. 挑选只看样本内；样本外只给人核对，不进排名。
//  O2. 样本内平仓不到 MIN_SAMPLE_TRADES 笔的不参加「最好」；全都不够时照排，由界面写明。
//  O3. 「周围」是每个被调的参数各差一档以内的那些组（不含自己）；多数不赚钱就算孤立的好结果。
//  O4. 没有亏损的盈利因子、没有回撤的收益回撤比没有上限，记成 Infinity，排在最前；没平过仓、不赚不亏才是算不出来（null）。

/** 一次最多比几组（依据写在 packages/service/src/research/optimize.ts；服务多收一组，是现在用的参数）。 */
export const MAX_COMBOS = 1000

/** 能调范围的参数：int、float。index 是它在脚本输入里的位置。 */
export type NumericInput = Extract<ScriptInput, { type: 'int' | 'float' }> & { index: number }
export const numericInputs = (inputs: readonly ScriptInput[]): NumericInput[] =>
  inputs.flatMap((input, index) => (input.type === 'int' || input.type === 'float' ? [{ ...input, index }] : []))

const PINE_LIMIT = 1e9

/** Pine 策略里能调范围的数字参数（input.int / input.float，不含带 options 的下拉项）。 */
export function pineNumericInputs(schema: readonly PineInput[]): NumericInput[] {
  const list: NumericInput[] = []
  schema.forEach((input, index) => {
    if (input.control !== 'standard' && input.control !== 'price') return
    if (input.options && input.options.length > 0) return
    if ((input.kind !== 'int' && input.kind !== 'float') || typeof input.default !== 'number') return
    list.push({
      index,
      key: input.id,
      title: input.title ?? input.id,
      type: input.kind,
      default: input.default,
      min: input.min ?? -PINE_LIMIT,
      max: input.max ?? PINE_LIMIT,
      step: input.step && input.step > 0 ? input.step : input.kind === 'int' ? 1 : 0.1,
    })
  })
  return list
}

/** Pine 策略现在的参数向量（按 schema 顺序；非数字项用 0 占位，只按 NumericInput.index 读）。 */
export const pineCurrentInputs = (
  schema: readonly PineInput[],
  inputs: Readonly<Record<string, number | boolean | string>>,
): number[] =>
  schema.map((input) => {
    if ((input.kind === 'int' || input.kind === 'float') && typeof input.default === 'number') {
      const value = inputs[input.id]
      return typeof value === 'number' ? value : input.default
    }
    return 0
  })

/** 把一组参数向量换回传给 Pine 引擎的 inputs（保留非数字参数，只覆盖调过的数字项或非默认值）。 */
export function pineComboInputs(
  schema: readonly PineInput[],
  base: Readonly<Record<string, number | boolean | string>>,
  combo: readonly number[],
): Record<string, number | boolean | string> {
  const out: Record<string, number | boolean | string> = { ...base }
  schema.forEach((input, index) => {
    if (input.control !== 'standard' && input.control !== 'price') return
    if (input.options && input.options.length > 0) return
    if ((input.kind !== 'int' && input.kind !== 'float') || typeof input.default !== 'number') return
    const value = combo[index]
    if (value === undefined) return
    if (value === input.default) delete out[input.id]
    else out[input.id] = value
  })
  return out
}

export type Range = { on: boolean; from: number; to: number; step: number }
export type RangeProblem = 'step' | 'order' | 'bounds' | 'integer'

const decimalsOf = (value: number) => {
  const [mantissa = '', exponent] = String(value).split('e')
  return Math.max(0, (mantissa.split('.')[1]?.length ?? 0) - Number(exponent ?? 0))
}

export function rangeProblem(input: NumericInput, { from, to, step }: Range): RangeProblem | null {
  if (![from, to, step].every(Number.isFinite) || step <= 0) return 'step'
  if (from > to) return 'order'
  if (from < input.min || to > input.max) return 'bounds'
  if (input.type === 'int' && ![from, to, step].every(Number.isInteger)) return 'integer'
  return null
}

/** 这个范围有几个值。不展开就能数，步长写得极小也不会卡住。 */
export const rangeCount = ({ from, to, step }: Range): number => Math.floor((to - from) / step + 1e-9) + 1

/** 展开：每个值按起点与步长的小数位取整，0.1 + 0.2 不会变成 0.30000000000000004。 */
export function rangeValues(range: Range): number[] {
  const digits = Math.min(12, Math.max(decimalsOf(range.from), decimalsOf(range.step)))
  return Array.from({ length: rangeCount(range) }, (_, at) => Number((range.from + at * range.step).toFixed(digits)))
}

/** 默认一个参数几档（起步值，待定）：两个参数一起调是几十组，几秒跑完，热力图也看得清。 */
const DEFAULT_SIDE = 4

/** 默认范围：以现在的值为中心，从一半左右到两倍左右，现在的值一定在里面。 */
export function defaultRange(input: NumericInput, current: number, on: boolean): Range {
  const unit = input.type === 'int' ? 1 : input.step
  const digits = decimalsOf(unit)
  const round = (value: number) => Number(value.toFixed(Math.max(digits, decimalsOf(current))))
  const step = round(Math.max(1, Math.round(Math.abs(current) / 2 / DEFAULT_SIDE / unit)) * unit)
  const below = Math.min(DEFAULT_SIDE, Math.max(0, Math.floor((current - input.min) / step + 1e-9)))
  const above = Math.min(DEFAULT_SIDE, Math.max(0, Math.floor((input.max - current) / step + 1e-9)))
  return { on, from: round(current - below * step), to: round(current + above * step), step }
}

/** 被调的一个参数和它的每一档。 */
export type Axis = { index: number; key: string; values: number[] }

/** 一共几组。没勾一个是 0。 */
export const comboCount = (ranges: readonly Range[]): number => {
  const on = ranges.filter((range) => range.on)
  return on.length === 0 ? 0 : on.reduce((total, range) => total * rangeCount(range), 1)
}

/** 全部组合：第一个参数变得最慢。没勾的参数用现在的值。 */
export function expand(axes: readonly Axis[], current: readonly number[]): number[][] {
  return axes.reduce<number[][]>(
    (rows, axis) =>
      rows.flatMap((row) =>
        axis.values.map((value) => {
          const next = [...row]
          next[axis.index] = value
          return next
        }),
      ),
    [[...current]],
  )
}

export const OBJECTIVES = ['profit', 'sharpe', 'profitFactor', 'returnToDrawdown', 'drawdown'] as const
export type Objective = (typeof OBJECTIVES)[number]

/** 目标值，一律越大越好（回撤是 ≤ 0 的比例，越接近 0 越好）；没有上限是 Infinity，算不出来是 null（O4）。 */
export function objectiveValue(stats: SegmentStats, objective: Objective): number | null {
  switch (objective) {
    case 'profit':
      return stats.returnRate
    case 'sharpe':
      return stats.sharpe
    case 'profitFactor':
      return stats.profitFactor ?? ((stats.winRate ?? 0) > 0 ? Number.POSITIVE_INFINITY : null)
    case 'returnToDrawdown':
      if (stats.maxDrawdown < 0) return stats.profit / -stats.maxDrawdown
      return stats.profit > 0 ? Number.POSITIVE_INFINITY : null
    case 'drawdown':
      return stats.maxDrawdownRate
  }
}

export type GoodRow = Exclude<OptimizeRow, { error: string }>
export const isGood = (row: OptimizeRow): row is GoodRow => !('error' in row)
export const tooFew = (row: GoodRow): boolean => row.inSample.trades < MIN_SAMPLE_TRADES

/** 样本外怎么样：一笔没平、笔数太少时看不出好坏，不说赚也不说亏。 */
export const outcome = ({ trades, profit }: SegmentStats): 'none' | 'few' | 'won' | 'lost' =>
  trades === 0 ? 'none' : trades < MIN_SAMPLE_TRADES ? 'few' : profit > 0 ? 'won' : 'lost'

/** 排名（O1、O2）：笔数够的在前，目标值高的在前，都没有上限时收益率高的在前，再一样按组合的序号，所以同样的输入次序不变。 */
export function rank(rows: readonly OptimizeRow[], objective: Objective): GoodRow[] {
  const value = (row: GoodRow) => objectiveValue(row.inSample, objective) ?? Number.NEGATIVE_INFINITY
  return rows.filter(isGood).sort((a, b) => {
    const few = Number(tooFew(a)) - Number(tooFew(b))
    if (few !== 0) return few
    const [left, right] = [value(a), value(b)]
    if (left !== right) return right - left
    const earned = left === Number.POSITIVE_INFINITY ? (b.inSample.returnRate ?? 0) - (a.inSample.returnRate ?? 0) : 0
    return earned || a.index - b.index
  })
}

/** 排在最前、目标值算得出来的那一组。 */
export const best = (ranked: readonly GoodRow[], objective: Objective): GoodRow | null =>
  ranked.find((row) => objectiveValue(row.inSample, objective) !== null) ?? null

export type Surroundings = {
  /** 周围跑出结果的有几组，其中样本内赚钱的几组。 */
  count: number
  profitable: number
  /** 目标值的中位数与最差值；一个都算不出来是 null。 */
  median: number | null
  worst: number | null
  /** 多数不赚钱（O3）。 */
  isolated: boolean
}

/** 每个参数各差一档以内的那些组（O3）。 */
export function surroundings(
  axes: readonly Axis[],
  combos: readonly (readonly number[])[],
  rows: readonly OptimizeRow[],
  at: number,
  objective: Objective,
): Surroundings {
  const place = (combo: readonly number[]) => axes.map((axis) => axis.values.indexOf(combo[axis.index]!))
  const center = place(combos[at]!)
  const near = rows.filter(isGood).filter((row) => {
    if (row.index === at) return false
    return place(combos[row.index]!).every((slot, axis) => slot >= 0 && Math.abs(slot - center[axis]!) <= 1)
  })
  const values = near
    .map((row) => objectiveValue(row.inSample, objective))
    .filter((value) => value !== null)
    .sort((a, b) => (a === b ? 0 : a - b))
  const middle = values.length / 2
  const profitable = near.filter((row) => row.inSample.profit > 0).length
  return {
    count: near.length,
    profitable,
    median:
      values.length === 0
        ? null
        : values.length % 2 === 1
          ? values[Math.floor(middle)]!
          : (values[middle - 1]! + values[middle]!) / 2,
    worst: values[0] ?? null,
    isolated: near.length > 0 && profitable * 2 < near.length,
  }
}

/** 样本内赚钱的有几组，其中样本外也赚钱的有几组，样本外笔数太少看不出的有几组。 */
export function carriedOver(rows: readonly OptimizeRow[]): { inSample: number; both: number; unclear: number } {
  const winners = rows.filter(isGood).filter((row) => row.inSample.profit > 0)
  const count = (...wanted: string[]) => winners.filter((row) => wanted.includes(outcome(row.outSample))).length
  return { inSample: winners.length, both: count('won'), unclear: count('none', 'few') }
}

/** 估时：ms 是几个线程同时跑着时一组要多久（试跑就是这么量的），所以直接除以线程数。 */
export const estimateMs = (ms: number, count: number, limit: number): number => (ms * count) / Math.min(limit, count)
