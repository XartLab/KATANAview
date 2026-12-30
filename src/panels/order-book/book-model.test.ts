// SPDX-License-Identifier: AGPL-3.0-only
import { bookPress } from './book-trading'
import { tradeRig } from '../ledger-tables/panel-trading-fixture'
import { mineByIndex } from '../ledger-tables/click-orders'
import { describe, expect, it, vi } from 'vite-plus/test'
import { BookStream, bookFrame } from './book-model'
import { heatColor, sizeStyle } from './heat-colors'

function sample() {
  const stream = new BookStream(1, 0)
  const level = (price: number) => ({ price, amount: 2 })
  stream.depth.apply({
    time: 1,
    snapshot: true,
    bids: [100, 99, 97, 96, 95, 92].map(level),
    asks: [101, 102, 103, 105, 106, 108].map(level),
  })
  return stream
}

describe('订单簿可视窗口', () => {
  const settings = { layout: 'vertical', mode: 'both', emptyLevels: true }
  it('联动价格范围不受盘口回中和行情深度截断影响', () => {
    for (const top of [101, 102, 112, 96]) {
      const f = bookFrame(sample(), { ...settings, fixedCenter: true }, 1, 2, 0, null, top)!
      expect([...f.asks, ...f.bids].map((r) => r.index).sort((a, b) => b - a)).toEqual([top, top - 1, top - 2, top - 3])
    }
  })
  it('挂撤按行情时间取秒末快照，整秒边界只结算一次，1/5/30 秒与累计互不覆盖', () => {
    const stream = sample()
    const read = (pullWindow = '5', step = 1) => bookFrame(stream, { ...settings, pullWindow }, step, 1, 0)!
    const apply = (time: number, amount: number) => {
      const change = { time, snapshot: false, bids: [{ price: 100, amount }], asks: [] }
      stream.changes.record(stream.depth, change)
      stream.depth.apply(change)
      return read()
    }
    expect(read().pullStack.bid.size).toBe(0)
    expect(apply(999, 4).pullStack.bid.size).toBe(0)
    expect(apply(1000, 6).pullStack.bid.get(100)).toBe(2)
    expect(apply(1999, 7).pullStack.bid.get(100)).toBe(3)
    expect(apply(5000, 5).pullStack.bid.get(100)).toBe(1)
    expect(read('1').pullStack.bid.get(100)).toBe(-2)
    expect(apply(6000, 10).pullStack.bid.get(100)).toBe(3)
    expect(read('1').pullStack.bid.get(100)).toBe(5)
    expect(read('30').pullStack.bid.get(100)).toBe(6)
    expect(read('0').pullStack.bid.get(100)).toBe(8)
    stream.clearChanges()
    expect(read('30').pullStack.bid.size).toBe(0)
    expect(read('0').pullStack.bid.size).toBe(0)
    expect(read('1', 2).pullStack.bid.size).toBe(0)
    expect(apply(1000, 3).pullStack.bid.size).toBe(0)
  })
  it('挂撤量尺包含窗口之外和已撤空的挂单，断线清掉旧秒记录', () => {
    const stream = sample()
    const read = () => bookFrame(stream, settings, 1, 1, 0)!
    read()
    stream.depth.apply({
      time: 1000,
      snapshot: false,
      bids: [{ price: 100, amount: 3 }],
      asks: [{ price: 108, amount: 0 }],
    })
    const current = read()
    expect(current.maxChange).toBe(2)
    expect(current.pullStack.ask.get(108)).toBe(-2)
    stream.disconnect()
    stream.depth.apply({ time: 2000, snapshot: true, bids: [{ price: 100, amount: 25 }], asks: [] })
    expect(read().maxChange).toBe(0)
  })
  it('先用买卖中点，有成交后看成交价的移动，成交方向不决定箭头', () => {
    const stream = sample()
    const read = () => bookFrame(stream, settings, 1, 3, 0)!
    expect(read()).toMatchObject({ midPrice: 100.5, direction: null })
    stream.trade([{ id: 'a', price: 101, amount: 1, side: 'sell', time: 2 }])
    expect(read()).toMatchObject({ midPrice: 101, direction: 'buy' })
    expect(read().direction).toBe('buy')
    stream.trade([{ id: 'b', price: 100, amount: 1, side: 'buy', time: 3 }])
    expect(read()).toMatchObject({ midPrice: 100, direction: 'sell' })
    stream.disconnect()
    stream.depth.apply({ time: 4, snapshot: true, bids: [{ price: 98, amount: 1 }], asks: [] })
    expect(read()).toMatchObject({ midPrice: 98, direction: null })
  })
  it('深度量尺取最优向外 20 档，热力分位与买卖比例取全本，峰值满两秒才回落', () => {
    const stream = new BookStream(1, 0)
    const levels = Array.from({ length: 50 }, (_, i) => ({ price: 100 - i, amount: i + 1 }))
    stream.depth.apply({
      time: 1,
      snapshot: true,
      bids: levels,
      asks: levels.map(({ price, amount }) => ({ price: 201 - price, amount: 50 + amount })),
    })
    const read = () => bookFrame(stream, { ...settings, sensitivity: 100, heatmap: true }, 1, 2, 0)!
    const frame = read()
    expect(frame.maxTotal).toBe(1210)
    expect(frame.share).toBeCloseTo(1275 / 5050)
    expect(frame.heat).toEqual({ min: 80, max: 74.25 })
    expect(heatColor('default', 79, frame.heat)).toBeNull()
    expect(heatColor('default', 100, frame.heat)).toBe('#e3ee1b')
    stream.depth.apply({ time: 2, snapshot: false, bids: [{ price: 99, amount: 0.5 }], asks: [] })
    expect(read().maxSize.bid).toBe(2)
    stream.depth.apply({ time: 2001, snapshot: false, bids: [], asks: [] })
    expect(read().maxSize.bid).toBe(1)
  })
  it('四档深浅同时改变数量字与底条，自动宽度给小单留足空间', () => {
    expect([0.09, 0.1, 0.5, 0.8].map((r) => sizeStyle(r, 0, 75, true).text)).toEqual([0.45, 0.6, 0.8, 1])
    expect([0.09, 0.1, 0.5, 0.8].map((r) => sizeStyle(r, 0, 75, true).alpha)).toEqual([0.15, 0.25, 0.5, 0.75])
    expect(sizeStyle(1, 0, 75, true).width).toContain('80px')
    expect(sizeStyle(0.5, 100, 12, false)).toMatchObject({ width: '50%', alpha: 0.12, text: 1 })
  })
  it('双边上下滚动穿过买一卖一时不漏档，到边界夹住，累计量包含窗口外挂单', () => {
    const stream = sample()
    const read = (offset: number) => bookFrame(stream, settings, 1, 2, offset)!
    const prices = (offset: number) => [...read(offset).asks, ...read(offset).bids].map((row) => row.price)
    expect(prices(0)).toEqual([102, 101, 100, 99])
    expect(prices(1)).toEqual([103, 102, 101, 100])
    expect(prices(-1)).toEqual([101, 100, 99, 98])
    expect(prices(99)).toEqual([108, 107, 106, 105])
    expect(prices(-99)).toEqual([95, 94, 93, 92])
    expect(read(99).asks.at(-1)?.ask).toBe(8)
    expect(read(-1).bids.at(-1)?.bidLevel).toBeNull()
  })
  it('手动固定中线时仍然上下各两档，失衡跟随全盘口，较大的买单不影响卖侧量尺', () => {
    const stream = sample()
    stream.depth.apply({ time: 2, snapshot: false, bids: [{ price: 100, amount: 90 }], asks: [] })
    const current = bookFrame(stream, { ...settings, fixedCenter: true }, 1, 2, 1)!
    expect(current.bids.map((r) => r.price)).toEqual([100, 99])
    expect(current.asks.map((r) => r.price)).toEqual([103, 102])
    expect(current.share).toBeCloseTo(100 / 112)
    expect(current.maxSize).toEqual({ bid: 90, ask: 2 })
  })
  it('跳过空价时按有量的档滚动，左右排列独立显示两侧', () => {
    const stream = sample()
    const frame = bookFrame(stream, { ...settings, emptyLevels: false, layout: 'split' }, 1, 3, 2)!
    expect(frame.asks.map((r) => r.price)).toEqual([103, 105, 106])
    expect(frame.bids.map((r) => r.price)).toEqual([100, 99, 97])
    const single = bookFrame(stream, { ...settings, mode: 'bids' }, 1, 2, -1)!
    expect(single.bids.map((r) => r.price)).toEqual([99, 98])
    expect(single.asks).toEqual([])
  })
  it('改配色与重新分档保留成交，断线后不显示旧行情', () => {
    const stream = sample()
    stream.trade([{ id: 'one', price: 101, amount: 5, side: 'buy', time: 2 }])
    expect(bookFrame(stream, settings, 1, 2, 0)?.asks.at(-1)?.buys).toBe(5)
    expect(bookFrame(stream, { ...settings, measure: 'count', bidColor: '#121212' }, 2, 2, 0)?.asks.at(-1)?.buys).toBe(
      1,
    )
    stream.disconnect()
    expect(bookFrame(stream, settings, 1, 2, 0)).toBeNull()
  })
})
it('买向下、卖向上归档，点价附保护，拖行不下单，只改撤本档', async () => {
  const frame = bookFrame(sample(), { layout: 'vertical', mode: 'both' }, 5, 4, 0)!
  const { trading, execution, base } = tradeRig(vi)
  const point = { x: 10, y: 10 }
  const click = (side: 'ask' | 'bid', ticks: number, stop: boolean) =>
    bookPress(point, frame, side, ticks, stop, undefined).release(point, () => null)!
  const action = click('ask', frame.asks.at(-1)!.index * 5, false)
  trading.act(action)
  await Promise.resolve()
  expect(execution.place).toHaveBeenCalledWith({
    ...base,
    side: 'sell',
    type: 'limit',
    price: '105',
    stopLoss: '110',
    takeProfit: '95',
  })
  trading.act(click('bid', 100, true))
  await Promise.resolve()
  expect(execution.place).toHaveBeenCalledWith({
    ...base,
    side: 'sell',
    type: 'stop',
    stopPrice: '100',
    stopLoss: '105',
    takeProfit: '90',
  })
  const locked = tradeRig(vi, true)
  locked.trading.act(action)
  expect(locked.execution.check).not.toHaveBeenCalled()
  const mine = mineByIndex(trading.marks, 5).get(19)!
  expect(mine.buy).toBe(2)
  const drag = bookPress(point, frame, 'bid', 95, false, mine.ids)
  drag.move({ x: 16, y: 10 })
  expect(drag.release(point, () => 95)).toBeNull()
  trading.act(drag.release({ x: 10, y: 30 }, () => 90)!)
  expect(execution.amend).toHaveBeenCalledWith('a', { price: '90' })
  trading.act({ type: 'cancel', seq: 0, ids: mine.ids })
  expect(execution.cancel).toHaveBeenCalledWith('a')
  expect(execution.place).toHaveBeenCalledTimes(2)
})
