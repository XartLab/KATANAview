// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Trade } from '@katanaview/chart'
import { askBucket, bidBucket, groupSide } from '../kit/grouping'
import { OrderBook } from '@katanaview/chart'
import {
  DepthChanges,
  TradeTally,
  bestBidIndex,
  domRows,
  formatAmount,
  formatDelta,
  heat,
  MATCH_WINDOW,
  splitDecrease,
  topForCenter,
} from './dom-model'

const trade = (price: number, amount: number, side: Trade['side'], time = 0): Trade => ({
  id: `${price}-${amount}-${side}-${time}`,
  time,
  price,
  amount,
  side,
})

describe('DOM 模型', () => {
  it('买一所在的档位', () => {
    expect(
      bestBidIndex(
        groupSide(
          new Map([
            [93_859.9, 1],
            [93_855.0, 2],
            [93_850.0, 4],
          ]),
          0.1,
          100,
          'bid',
        ),
      ),
    ).toBe(9385)
    expect(bestBidIndex(new Map())).toBeNull()
  })

  it('主动买往上归到卖方一侧、主动卖往下归到买方一侧；方向不明的不计；换档位不丢数', () => {
    const tally = new TradeTally(0.1)
    tally.add([trade(93_860.5, 1, 'buy'), trade(93_860.5, 2, 'sell'), trade(93_861, 3, 'unknown')])
    const ten = tally.grouped(100)
    expect(ten.get(9387)).toMatchObject({ buy: 1, sell: 0 })
    expect(ten.get(9386)).toMatchObject({ buy: 0, sell: 2 })
    const one = tally.grouped(1)
    expect(one.get(938_605)).toMatchObject({ buy: 1, sell: 2 })
    expect(one.get(938_605)!.buyQuote).toBeCloseTo(93_860.5)
  })

  it('行：连续的价梯，从最上面一行往下；买一那行标出来；没有的格子是 null；Delta 是 (买 − 卖) / (买 + 卖)', () => {
    const tally = new TradeTally(0.1)
    tally.add([trade(93_870, 2.3, 'buy'), trade(93_870, 1.9, 'sell'), trade(93_860, 2, 'sell')])
    const rows = domRows({
      bids: new Map([
        [93_860, 26.14],
        [93_850, 30.19],
      ]),
      asks: new Map([
        [93_870, 1.49],
        [93_880, 1.88],
      ]),
      tally,
      tick: 0.1,
      step: 100,
      units: 'base',
      top: 9388,
      count: 5,
    })
    expect(rows.map((row) => Math.round(row.price))).toEqual([93_880, 93_870, 93_860, 93_850, 93_840])
    expect(rows.map((row) => row.best)).toEqual([false, false, true, false, false])
    expect(rows[0]).toMatchObject({ ask: 1.88, bid: null, buys: null, sells: null, delta: null })
    expect(rows[1]).toMatchObject({ ask: 1.49, buys: 2.3, sells: 1.9 })
    expect(rows[1].delta).toBeCloseTo(0.4 / 4.2)
    expect(rows[2]).toMatchObject({ bid: 26.14, buys: null, sells: 2, delta: -1 })
    expect(rows[4]).toMatchObject({ bid: null, ask: null })
  })

  it('美元单位：盘口按价位折算，成交按成交价折算；Delta 不随单位变', () => {
    const tally = new TradeTally(0.1)
    tally.add([trade(100, 1, 'buy'), trade(100, 3, 'sell')])
    const [row] = domRows({
      bids: new Map([[100, 2]]),
      asks: new Map(),
      tally,
      tick: 0.1,
      step: 1,
      units: 'usd',
      top: 1000,
      count: 1,
    })
    expect(row.bid).toBeCloseTo(200)
    expect(row.buys).toBeCloseTo(100)
    expect(row.sells).toBeCloseTo(300)
    expect(row.delta).toBeCloseTo(-0.5)
  })

  it('回中间：买一落在第 middle 行', () => {
    const top = topForCenter(9386, 3)
    const rows = domRows({
      bids: new Map([[93_860, 1]]),
      asks: new Map(),
      tally: new TradeTally(0.1),
      tick: 0.1,
      step: 100,
      units: 'base',
      top,
      count: 7,
    })
    expect(rows.findIndex((row) => row.best)).toBe(3)
  })

  it('热力：相对最大深度；灵敏度 50 是线性，调高小单更亮，调低只剩大墙', () => {
    expect(heat(50, 100, 50)).toBeCloseTo(0.5)
    expect(heat(50, 100, 100)).toBeGreaterThan(0.8)
    expect(heat(50, 100, 0)).toBeLessThan(0.1)
    expect(heat(100, 100, 0)).toBe(1)
    expect(heat(0, 100, 50)).toBe(0)
    expect(heat(5, 0, 50)).toBe(0)
  })

  it('笔数模式：主动买卖与成交量按笔数；Delta 仍按量', () => {
    const tally = new TradeTally(1)
    tally.add([trade(10, 5, 'buy'), trade(10, 1, 'buy'), trade(10, 2, 'sell')])
    const input = {
      bids: new Map(),
      asks: new Map(),
      tally,
      tick: 1,
      step: 1,
      units: 'base' as const,
      top: 10,
      count: 1,
    }
    const [row] = domRows({ ...input, flow: 'count' })
    expect(row).toMatchObject({ buys: 2, sells: 1, volume: 3 })
    expect(row.delta).toBeCloseTo(4 / 8)
    expect(domRows(input)[0]).toMatchObject({ buys: 6, sells: 2, volume: 8 })
  })

  it('最新成交：落在它按方向归到的那一档，只记最后一笔', () => {
    const tally = new TradeTally(1)
    tally.add([trade(15, 1, 'buy'), trade(12, 3, 'sell')])
    const rows = domRows({ bids: new Map(), asks: new Map(), tally, tick: 1, step: 5, units: 'base', top: 3, count: 2 })
    expect(rows.map((row) => row.last)).toEqual([null, { amount: 3, side: 'sell' }])
    tally.clear()
    expect(tally.last).toBeNull()
    expect(tally.byTick.size).toBe(0)
  })

  it('成交自清：最老的一笔超出保留时长再多十分之一（最少 250 毫秒）才清，清完从留下的重算', () => {
    const tally = new TradeTally(1, 10_000)
    tally.add([trade(10, 1, 'buy', 0), trade(10, 2, 'buy', 5_000)])
    expect(tally.prune(10_500)).toBe(false)
    expect(tally.prune(11_000)).toBe(true)
    expect(tally.byTick.get(10)).toMatchObject({ buy: 2, buyCount: 1 })
    // 一直累计（保留 0）从不清。
    const forever = new TradeTally(1)
    forever.add([trade(10, 1, 'buy', 0)])
    expect(forever.prune(1e12)).toBe(false)
  })

  it('挂单增减：加单记 Stacking、撤单记 Pulling，三种模式；整本与还没有底的增量不算', () => {
    const book = new OrderBook()
    const changes = new DepthChanges(1)
    const apply = (update: Parameters<OrderBook['apply']>[0]) => {
      changes.record(book, update)
      book.apply(update)
    }
    apply({ time: 0, snapshot: false, bids: [{ price: 9, amount: 9 }], asks: [] })
    apply({ time: 1, snapshot: true, bids: [{ price: 9, amount: 4 }], asks: [{ price: 11, amount: 5 }] })
    expect(changes.grouped(1, 'both', 'base').size).toBe(0)
    apply({ time: 2, snapshot: false, bids: [{ price: 9, amount: 7 }], asks: [{ price: 11, amount: 1 }] })
    apply({ time: 3, snapshot: false, bids: [{ price: 9, amount: 6 }], asks: [] })
    expect([...changes.grouped(1, 'both', 'base')]).toEqual([
      [9, 2],
      [11, -4],
    ])
    expect([...changes.grouped(1, 'stacking', 'base')]).toEqual([[9, 3]])
    expect([...changes.grouped(1, 'pulling', 'base')]).toEqual([
      [9, -1],
      [11, -4],
    ])
    expect(changes.grouped(1, 'stacking', 'usd').get(9)).toBe(27)
  })

  it('拆分：减少量先扣同一时间窗里的成交，剩下的才是撤单，撤单不小于 0', () => {
    expect(splitDecrease(6, 5)).toEqual({ eaten: 5, cancelled: 1 })
    expect(splitDecrease(6, 0)).toEqual({ eaten: 0, cancelled: 6 })
    expect(splitDecrease(3, 8)).toEqual({ eaten: 3, cancelled: 0 })
  })

  it('增减与成交：挂单 10 → 4、这一价成交 5 记「成交 5、撤 1」；没有成交减 6 记「撤 6」；清空归零', () => {
    const book = new OrderBook()
    const changes = new DepthChanges(1)
    const apply = (update: Parameters<OrderBook['apply']>[0]) => {
      changes.record(book, update)
      book.apply(update)
    }
    const cell = (price: number, mode: 'both' | 'stacking' | 'pulling' = 'both') =>
      domRows({
        bids: book.bids,
        asks: book.asks,
        tally: new TradeTally(1),
        changes,
        tick: 1,
        step: 1,
        units: 'base',
        changeMode: mode,
        top: price,
        count: 1,
      })[0]!.combined
    apply({ time: 0, snapshot: true, bids: [{ price: 9, amount: 10 }], asks: [{ price: 11, amount: 10 }] })
    // 买盘 9 先成交 5（主动卖），再来增量 10 → 4：减少 6 里 5 是被吃掉的，撤 1。
    changes.trade([trade(9, 5, 'sell', 100)])
    apply({ time: 200, snapshot: false, bids: [{ price: 9, amount: 4 }], asks: [] })
    expect(cell(9)).toEqual({ change: -1, traded: 5 })
    expect(cell(9, 'pulling')).toEqual({ change: -1, traded: 5 })
    expect(cell(9, 'stacking')).toEqual({ change: null, traded: 5 })
    // 「挂单增减」列照旧把被吃掉的也算撤。
    expect(changes.grouped(1, 'both', 'base').get(9)).toBe(-6)
    // 卖盘 11 没有成交，减 6 全是撤单。
    apply({ time: 300, snapshot: false, bids: [], asks: [{ price: 11, amount: 4 }] })
    expect(cell(11)).toEqual({ change: -6, traded: null })
    changes.clear()
    expect(cell(9)).toBeNull()
    expect(cell(11)).toBeNull()
  })

  it('增减与成交：成交晚到也改判；超出时间窗的不配', () => {
    const book = new OrderBook()
    const changes = new DepthChanges(1)
    const apply = (update: Parameters<OrderBook['apply']>[0]) => {
      changes.record(book, update)
      book.apply(update)
    }
    apply({ time: 0, snapshot: true, bids: [], asks: [{ price: 11, amount: 10 }] })
    apply({ time: 100, snapshot: false, bids: [], asks: [{ price: 11, amount: 4 }] })
    expect(changes.combined(1, 'both', 'base').get(11)).toEqual({ change: -6, traded: 0 })
    changes.trade([trade(11, 5, 'buy', 150)])
    expect(changes.combined(1, 'both', 'base').get(11)).toEqual({ change: -1, traded: 5 })
    // 时间窗以外的成交不抵减少。
    changes.trade([trade(11, 2, 'buy', 200 + MATCH_WINDOW * 3)])
    apply({ time: 200 + MATCH_WINDOW * 5, snapshot: false, bids: [], asks: [{ price: 11, amount: 1 }] })
    expect(changes.combined(1, 'both', 'base').get(11)).toEqual({ change: -4, traded: 7 })
  })

  it('增减与成交：成交只抵对面那一侧的减少（主动买吃卖盘、主动卖吃买盘），合并档位后也不串行', () => {
    const book = new OrderBook()
    const changes = new DepthChanges(1)
    const apply = (update: Parameters<OrderBook['apply']>[0]) => {
      changes.record(book, update)
      book.apply(update)
    }
    apply({ time: 0, snapshot: true, bids: [], asks: [{ price: 20, amount: 1 }] })
    // 主动买 5 @ 5（吃的是卖盘），之后买盘 5 挂上 3 又撤掉：买盘这一行加 3 撤 3，净 0，不能把撤的 3 算成被吃掉。
    changes.trade([trade(5, 5, 'buy', 100)])
    apply({ time: 200, snapshot: false, bids: [{ price: 5, amount: 3 }], asks: [] })
    apply({ time: 300, snapshot: false, bids: [{ price: 5, amount: 0 }], asks: [] })
    const grouped = changes.combined(10, 'both', 'base')
    expect(grouped.get(bidBucket(5, 10))?.change).toBe(0)
    expect(grouped.get(askBucket(5, 10))?.traded).toBe(5)
    // 反过来：买盘先撤、主动买后到，也不改判。
    const later = new DepthChanges(1)
    const book2 = new OrderBook()
    const apply2 = (update: Parameters<OrderBook['apply']>[0]) => {
      later.record(book2, update)
      book2.apply(update)
    }
    apply2({ time: 0, snapshot: true, bids: [{ price: 5, amount: 3 }], asks: [] })
    apply2({ time: 100, snapshot: false, bids: [{ price: 5, amount: 0 }], asks: [] })
    later.trade([trade(5, 5, 'buy', 150)])
    expect(later.combined(1, 'both', 'base').get(5)).toEqual({ change: -3, traded: 5 })
    // 主动卖吃买盘照旧配上。
    later.trade([trade(5, 2, 'sell', 160)])
    expect(later.combined(1, 'both', 'base').get(5)).toEqual({ change: -1, traded: 7 })
  })

  it('增减与成交：没配完的成交一直在累加也照它自己的时间过期', () => {
    const book = new OrderBook()
    const changes = new DepthChanges(1)
    const apply = (update: Parameters<OrderBook['apply']>[0]) => {
      changes.record(book, update)
      book.apply(update)
    }
    apply({ time: 0, snapshot: true, bids: [], asks: [{ price: 11, amount: 100 }] })
    // 每隔半个时间窗来一笔主动买，一直没有挂单减少：最早那几笔早该过期。
    for (let i = 0; i < 6; i += 1) changes.trade([trade(11, 1, 'buy', i * (MATCH_WINDOW / 2))])
    const now = 5 * (MATCH_WINDOW / 2) + 10
    // 卖盘减 10：时间窗里只有最近 2 笔（time ≥ now − MATCH_WINDOW）能抵，撤单 8。
    apply({ time: now, snapshot: false, bids: [], asks: [{ price: 11, amount: 90 }] })
    expect(changes.combined(1, 'both', 'base').get(11)).toEqual({ change: -8, traded: 6 })
  })

  it('数字的显示', () => {
    expect(formatAmount(13.168)).toBe('13.17')
    expect(formatAmount(26_140, { abbreviate: false, digits: 1 })).toBe('26140.0')
    expect(formatAmount(26_140, { abbreviate: false, digits: -1 })).toBe('26140')
    expect(formatAmount(13.168, { abbreviate: true, digits: 0 })).toBe('13')
    // 设了小数位，缩写的那几档也照它。
    expect(formatAmount(26_140, { abbreviate: true, digits: 0 })).toBe('26K')
    expect(formatAmount(1234, { abbreviate: true, digits: 3 })).toBe('1234.000')
    expect(formatAmount(-2.5)).toBe('−2.50')
    expect(formatAmount(1234)).toBe('1234')
    expect(formatAmount(26_140)).toBe('26.1K')
    expect(formatAmount(2_520_000)).toBe('2.52M')
    expect(formatDelta(0.095)).toBe('+10%')
    expect(formatDelta(-1)).toBe('−100%')
    expect(formatDelta(0)).toBe('0%')
  })
})
