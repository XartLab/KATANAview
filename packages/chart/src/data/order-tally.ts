// SPDX-License-Identifier: AGPL-3.0-only
import { BIG_ORDER, ORDER_SIZE, type Bar } from '../model/types.ts'

// 一根柱里每一笔主动单的大小。交易所把一张吃掉几档的单拆成几笔成交推过来，实时推送和历史接口拆法还不一样（OKX 实时按价位合、历史一笔一条），
// 所以这里把同一毫秒、同一方向、连着的几笔并成一笔再算大小（跟 Order Flow 图型、磁带的合并规则一样），实时建的和重新加载的才对得上。
// 方向不明的成交不算进来，也不把它前后的单并在一起。
// 本机服务从存着的逐笔建历史柱时用的也是这一份（经市场包 wire/order-tally.ts 转出去）：历史柱和实时柱的单笔大小是同一段代码算的。
// 服务的 Node 入口直接加载这个文件，所以引入要带 .ts 后缀，也不引别的运行时代码。

/** 每根柱最多留多少笔最大的单（画大单用）：BTC 永续 5 分钟约 950 笔单，前 5% 也就 48 笔；1 小时约 11,000 笔，留到前 1.8%。 */
export const MAX_BIG_ORDERS = 200

/** 一张主动单：money 是各笔价格乘数量的和。 */
export type Order = { time: number; buy: boolean; size: number; money: number; fills: number }

export type OrderTally = {
  add(time: number, side: 'buy' | 'sell' | 'unknown', price: number, amount: number): void
  /** 最后一张单还没推完，这一笔接在它后面。 */
  continues(time: number, side: 'buy' | 'sell' | 'unknown'): boolean
  /** 最后一张单可能还没推完。 */
  unfinished(): boolean
  snapshot(): Required<Pick<Bar, 'orderSizes' | 'bigOrders'>>
  /** 最后一张单现在的样子（别处接着建要用，见 resumeOrders）。 */
  last(): Order | null
  clone(): OrderTally
}

/** 几笔加起来的浮点尾巴去掉，一样大的单才落在同一格。 */
const clean = (value: number) => Number(value.toPrecision(12))
/** 大小先收干净再排：带着浮点尾巴排，一样大的单先后会乱，接着建时就认错最后那张。 */
const settled = (order: Order): Order => ({ ...order, size: clean(order.size) })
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
    big.push(settled(current))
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
      const top = (current ? [...big, settled(current)] : [...big]).sort(larger).slice(0, MAX_BIG_ORDERS)
      const bigOrders = new Float64Array(top.length * BIG_ORDER.stride)
      top.forEach((order, i) => {
        const at = i * BIG_ORDER.stride
        bigOrders[at + BIG_ORDER.time] = order.time
        bigOrders[at + BIG_ORDER.price] = order.size > 0 ? roundPrice(order.money / order.size) : 0
        bigOrders[at + BIG_ORDER.size] = order.size
        bigOrders[at + BIG_ORDER.side] = order.buy ? 1 : -1
        bigOrders[at + BIG_ORDER.fills] = order.fills
      })
      return { orderSizes, bigOrders }
    },
    last: () => current && { ...current },
    clone: () =>
      orderTally(
        roundPrice,
        new Map([...sizes].map(([size, cell]) => [size, { ...cell }])),
        [...big],
        current && { ...current },
      ),
  }
}

/** 从一根柱的快照接着算；last 是快照里最后那张可能还没推完的单：先从快照里拿出来，后面几笔接在它上面，不拆成两张。 */
export function resumeOrders(
  roundPrice: (price: number) => number,
  { orderSizes, bigOrders }: Pick<Bar, 'orderSizes' | 'bigOrders'>,
  last: Order | null,
): OrderTally {
  if (!orderSizes || !bigOrders) throw new Error('bar has no order sizes to resume from')
  const sizes = new Map<number, { buys: number; sells: number }>()
  for (let at = 0; at < orderSizes.length; at += ORDER_SIZE.stride)
    sizes.set(orderSizes[at + ORDER_SIZE.size], {
      buys: orderSizes[at + ORDER_SIZE.buys],
      sells: orderSizes[at + ORDER_SIZE.sells],
    })
  const big: Order[] = []
  for (let at = 0; at < bigOrders.length; at += BIG_ORDER.stride) {
    const size = bigOrders[at + BIG_ORDER.size]
    big.push({
      time: bigOrders[at + BIG_ORDER.time],
      buy: bigOrders[at + BIG_ORDER.side] > 0,
      size,
      money: bigOrders[at + BIG_ORDER.price] * size,
      fills: bigOrders[at + BIG_ORDER.fills],
    })
  }
  if (last) {
    const size = clean(last.size)
    const cell = sizes.get(size)
    if (!cell) throw new Error('the last order is not in the bar')
    if (last.buy) cell.buys -= 1
    else cell.sells -= 1
    if (cell.buys + cell.sells === 0) sizes.delete(size)
    // 同一毫秒可能有两张一样大、一样方向的单：排在后面的才是最后那张。
    const at = big
      .map((order) => order.time === last.time && order.buy === last.buy && order.size === size)
      .lastIndexOf(true)
    if (at >= 0) big.splice(at, 1)
  }
  return orderTally(roundPrice, sizes, big, last && { ...last })
}
