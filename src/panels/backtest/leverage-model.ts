// SPDX-License-Identifier: AGPL-3.0-only
import type { BacktestResult } from '../../connections/sources/research'

// 杠杆 = 持仓的名义价值 ÷ 当时的权益，每根收盘看一次。平均只算拿着仓位的那几根，空仓的不拉低它。

export type Leverage = { avg: number; peak: number }

/** 一根都没拿过仓位是 null。 */
export function leverageOf(
  { fills, equity }: Pick<BacktestResult, 'fills' | 'equity'>,
  closes: readonly number[],
): Leverage | null {
  let held = 0
  let next = 0
  let [sum, bars, peak] = [0, 0, 0]
  for (const [bar, value] of equity.entries()) {
    for (; next < fills.length && fills[next]!.bar <= bar; next++) {
      const { side, qty } = fills[next]!
      held += side === 'buy' ? qty : -qty
    }
    const notional = Math.abs(held) * (closes[bar] ?? 0)
    // 买卖抵下来剩一点浮点误差的不算拿着。
    if (value <= 0 || notional <= value * 1e-9) continue
    sum += notional / value
    bars++
    peak = Math.max(peak, notional / value)
  }
  return bars > 0 ? { avg: sum / bars, peak } : null
}

/** 超过 1 倍；万分之一以内的不算（起步值，待定）：下一根开盘差一跳就会到 1.000002 倍，不是真借了钱。 */
const over = (value: number) => value > 1 + 1e-4
/** 写到一位小数，不到 1 倍的写两位；刚过 1 倍的写到看得出超过。 */
export const times = (value: number) => {
  if (value < 0.95) return value.toFixed(2)
  let digits = 1
  while (over(value) && Number(value.toFixed(digits)) <= 1) digits++
  return value.toFixed(digits)
}
/** 最高到几倍才提醒（起步值，待定）：全仓买入碰上开盘跳高，超出一两个百分点是常事，都提醒就没人看了。 */
const WARN = 1.05
export const borrowed = ({ peak }: Leverage) => peak > WARN

/** 平均杠杆差到几倍算不同（起步值，待定）。 */
const APART = 1.5
export const leverageApart = (all: readonly (Leverage | null)[]): boolean => {
  const held = all.flatMap((item) => (item ? [item.avg] : []))
  return held.length > 1 && Math.max(...held) >= APART * Math.min(...held)
}
