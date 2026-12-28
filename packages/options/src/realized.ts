// SPDX-License-Identifier: AGPL-3.0-only
// 已实现波动率（#2448，给 #2452 的波动率锥用）：收盘价对数收益的样本标准差，年化。
import { finiteResult } from './finite.ts'
import type { Result } from './types.ts'

/**
 * 收盘到收盘的已实现波动率，小数。
 * 对数收益的样本标准差（除以 n − 1）乘 √annualDays；加密按 365，按交易日算的市场传 252。
 * 少于 3 个收盘（不到 2 个收益，样本标准差没有定义）返回 too-few-samples，不返回 0。
 * 年化天数或任一收盘价不是有限正数返回 bad-input。
 */
export function realizedVol(closes: readonly number[], annualDays: number): Result<number> {
  if (closes.length < 3) return { ok: false, reason: 'too-few-samples' }
  const positive = (value: number): boolean => Number.isFinite(value) && value > 0
  if (!positive(annualDays) || !closes.every(positive)) return { ok: false, reason: 'bad-input' }
  const returns: number[] = []
  for (let i = 1; i < closes.length; i++) {
    const [previous, current] = [closes[i - 1]!, closes[i]!]
    returns.push(Math.log(current / previous))
  }
  let mean = 0
  for (const value of returns) mean += value
  mean /= returns.length
  let squares = 0
  for (const value of returns) squares += (value - mean) * (value - mean)
  return finiteResult(Math.sqrt(squares / (returns.length - 1)) * Math.sqrt(annualDays))
}
