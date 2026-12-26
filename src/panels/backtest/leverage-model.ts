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

/** 写到一位小数，不到 1 倍的写两位。 */
export const times = (value: number) => value.toFixed(value < 0.95 ? 2 : 1)
/** 写出来超过 1 倍才提醒：全仓买入后扣掉手续费、开盘跳一点，会是 1.00 几。 */
export const borrowed = ({ peak }: Leverage) => Number(times(peak)) > 1

/** 平均杠杆差到几倍算不同（起步值，待定）。 */
const APART = 1.5
export const leverageApart = (all: readonly (Leverage | null)[]): boolean => {
  const held = all.flatMap((item) => (item ? [item.avg] : []))
  return held.length > 1 && Math.max(...held) >= APART * Math.min(...held)
}
