// SPDX-License-Identifier: AGPL-3.0-only
import { BIG_ORDER, ORDER_SIZE, type Bar } from '../model/types'

// 一根柱里每一笔主动单的大小。交易所把一张吃掉几档的单拆成几笔成交推过来，实时推送和历史接口拆法还不一样（OKX 实时按价位合、历史一笔一条），
// 所以这里把同一毫秒、同一方向、连着的几笔并成一笔再算大小（跟 Order Flow 图型、磁带的合并规则一样），实时建的和重新加载的才对得上。
// 方向不明的成交不算进来，也不把它前后的单并在一起。

/** 每根柱最多留多少笔最大的单（画大单用）：BTC 永续 5 分钟约 950 笔单，前 5% 也就 48 笔；1 小时约 11,000 笔，留到前 1.8%。 */
export const MAX_BIG_ORDERS = 200

type Order = { time: number; buy: boolean; size: number; money: number; fills: number }

export type OrderTally = {
  add(time: number, side: 'buy' | 'sell' | 'unknown', price: number, amount: number): void
  /** 最后一张单还没推完，这一笔接在它后面。 */
  continues(time: number, side: 'buy' | 'sell' | 'unknown'): boolean
  /** 最后一张单可能还没推完。 */
  unfinished(): boolean
  snapshot(): Required<Pick<Bar, 'orderSizes' | 'bigOrders'>>
  clone(): OrderTally
}

/** 几笔加起来的浮点尾巴去掉，一样大的单才落在同一格。 */
const clean = (value: number) => Number(value.toPrecision(12))
const larger = (a: Order, b: Order) => b.size - a.size || a.time - b.time

/** roundPrice 把一张单的成交均价收到最小价位上。 */
export function orderTally(
  roundPrice: (price: number) => number,
  sizes = new Map<number, { buys: number; sells: number }>(),
  kept: Order[] = [],
  open: Order | null = null,
): OrderTally {
  let big = kept
  let current = open
  const count = (into: typeof sizes, order: Order) => {
    const size = clean(order.size)
    const cell = into.get(size) ?? { buys: 0, sells: 0 }
    if (order.buy) cell.buys += 1
    else cell.sells += 1
    into.set(size, cell)
  }
  const flush = () => {
    if (!current) return
    count(sizes, current)
    big.push(current)
    current = null
    if (big.length >= MAX_BIG_ORDERS * 2) big = big.sort(larger).slice(0, MAX_BIG_ORDERS)
  }
  return {
    add(time, side, price, amount) {
      if (side === 'unknown') return flush()
      const buy = side === 'buy'
      if (!current || current.time !== time || current.buy !== buy) {
        flush()
        current = { time, buy, size: 0, money: 0, fills: 0 }
      }
      current.size += amount
      current.money += price * amount
      current.fills += 1
    },
    continues: (time, side) =>
      current !== null && side !== 'unknown' && current.time === time && current.buy === (side === 'buy'),
    unfinished: () => current !== null,
    snapshot() {
      // 最后一张单可能还没推完：快照里先按现在的大小算，下一份快照重算。
      const all = new Map(sizes)
      if (current) {
        const size = clean(current.size)
        const cell = sizes.get(size)
        if (cell) all.set(size, { ...cell })
        count(all, current)
      }
      const orderSizes = new Float64Array(all.size * ORDER_SIZE.stride)
      const keys = Float64Array.from(all.keys()).sort()
      keys.forEach((size, i) => {
        const at = i * ORDER_SIZE.stride
        const cell = all.get(size)!
        orderSizes[at + ORDER_SIZE.size] = size
        orderSizes[at + ORDER_SIZE.buys] = cell.buys
        orderSizes[at + ORDER_SIZE.sells] = cell.sells
      })
      const top = (current ? [...big, current] : [...big]).sort(larger).slice(0, MAX_BIG_ORDERS)
      const bigOrders = new Float64Array(top.length * BIG_ORDER.stride)
      top.forEach((order, i) => {
        const at = i * BIG_ORDER.stride
        bigOrders[at + BIG_ORDER.time] = order.time
        bigOrders[at + BIG_ORDER.price] = order.size > 0 ? roundPrice(order.money / order.size) : 0
        bigOrders[at + BIG_ORDER.size] = clean(order.size)
        bigOrders[at + BIG_ORDER.side] = order.buy ? 1 : -1
        bigOrders[at + BIG_ORDER.fills] = order.fills
      })
      return { orderSizes, bigOrders }
    },
    clone: () =>
      orderTally(
        roundPrice,
        new Map([...sizes].map(([size, cell]) => [size, { ...cell }])),
        [...big],
        current && { ...current },
      ),
  }
}
