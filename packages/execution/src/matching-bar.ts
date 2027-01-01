// SPDX-License-Identifier: AGPL-3.0-only
import { D, ZERO, floorLot, type Dec } from '@katanaview/ledger'

/** 一笔成交或一个 K 线路径点的量。模拟账户共用行情，各自消费；回放只有一个账户。 */
export class MarketVolume {
  #accounts?: Map<string, Dec>
  #left: Dec | null
  available(account: string) {
    return this.#accounts?.get(account) ?? this.#left
  }

  constructor(amount: Dec | null) {
    this.#left = amount
  }

  /**
   * 普通单和强平都从这里取量。只有独立标记价没有成交量（null），沿用按需强平的口径，显式 0 不能成交。
   * 网关可能拒单或只平掉旧仓，按回调返回的实成量扣。preview 只查询，不消费。
   */
  take(want: Dec, step: Dec, account = '', execute?: ((qty: Dec) => Dec) | 'preview'): Dec {
    const left = this.available(account)
    const qty = floorLot(left !== null && left.lt(want) ? left : want, step)
    if (qty.lte(0)) return ZERO
    if (execute === 'preview') return qty
    const filled = execute ? execute(qty) : qty
    if (left !== null && filled.gt(0)) {
      if (account) {
        this.#accounts ??= new Map()
        this.#accounts.set(account, left.minus(filled))
      } else this.#left = left.minus(filled)
    }
    return filled
  }
}

/** 一根已收盘的最细 K 线：time 开盘时刻，end 收盘时刻（不含）。 */
export type BarPrint = { time: number; end: number; open: Dec; high: Dec; low: Dec; close: Dec; volume: Dec }

export type PathLeg = { leg: 'O' | 'H' | 'L' | 'C'; time: number; price: Dec; amount: Dec; volume: MarketVolume }

/** 一根 K 线的估算路径：四个点，时刻都在这一根里、严格递增，量平分（余数给收盘点）。 */
export function barPoints(bar: BarPrint): Omit<PathLeg, 'volume'>[] {
  const highFirst = bar.high.minus(bar.open).lt(bar.open.minus(bar.low))
  const span = bar.end - bar.time
  const share = bar.volume.div(4).decimalPlaces(18, D.ROUND_DOWN)
  const last = bar.volume.minus(share.times(3))
  const first = highFirst ? ('H' as const) : ('L' as const)
  const second = highFirst ? ('L' as const) : ('H' as const)
  const priceOf = (leg: 'H' | 'L') => (leg === 'H' ? bar.high : bar.low)
  const point = (leg: PathLeg['leg'], time: number, price: Dec, amount: Dec) => ({
    leg,
    time,
    price,
    amount,
  })
  return [
    point('O', bar.time, bar.open, share),
    point(first, bar.time + Math.floor(span / 3), priceOf(first), share),
    point(second, bar.time + Math.floor((2 * span) / 3), priceOf(second), share),
    point('C', bar.end - 1, bar.close, last),
  ]
}

export function freshLegs(points: readonly Omit<PathLeg, 'volume'>[]): PathLeg[] {
  return points.map((point) => ({ ...point, volume: new MarketVolume(point.amount) }))
}

export function barPath(bar: BarPrint): PathLeg[] {
  return freshLegs(barPoints(bar))
}
