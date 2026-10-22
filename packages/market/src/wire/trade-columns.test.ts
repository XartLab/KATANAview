// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Quote, Trade } from '@katanaview/chart/datafeed'
import { decodeTradeColumns, encodeTradeColumns, TRADE_COLUMN_ROWS, tradeColumnChunks } from './trade-columns.ts'

const quote = (bid: number, ask = bid + 1): Quote => ({ bid, bidSize: bid / 10, ask, askSize: ask / 10 })

const trades: Trade[] = [
  { id: 'a-1', time: 1_000, price: 10, amount: 0.5, side: 'buy', before: quote(9), after: quote(9, 11) },
  // 成交前盘口等于上一笔的成交后盘口：不重复写。
  { id: 'a-2', time: 1_000, price: 11, amount: 1.25, side: 'sell', before: quote(9, 11), after: quote(9, 12) },
  // 有成交前盘口，但跟上一笔的成交后不同：照写。
  { id: 'a-3', time: 1_017, price: 12, amount: 2, side: 'unknown', before: quote(8, 12) },
  // 只有成交后。
  { id: 'a-4', time: 1_020, price: 12.5, amount: 3, side: 'buy', after: quote(8, 13) },
  // 没有盘口（数据源给不了）。
  { id: 'a-5', time: 1_020, price: 13, amount: 4, side: 'sell' },
]

describe('逐笔的列式编码', () => {
  it('编了再解，逐笔原样回来（含各种盘口组合、同一毫秒的几笔）', () => {
    expect(decodeTradeColumns(JSON.parse(JSON.stringify(encodeTradeColumns(trades))))).toEqual(trades)
  })

  it('时间写成跟前一笔的差，沿用盘口时不写盘口', () => {
    const columns = encodeTradeColumns(trades)
    expect(columns.time).toEqual([1_000, 0, 17, 3, 0])
    expect(columns.side).toBe('bsubs')
    expect(columns.quote).toBe('37120')
    // 第 2 笔的成交前盘口沿用上一笔的成交后：book 里只有 5 个盘口（第 1 笔前后各一、第 2 笔后、第 3 笔前、第 4 笔后）。
    expect(columns.book.length / 4).toBe(5)
  })

  it('没有逐笔的块不编；超过一块的切成多块，各块拼起来不丢不重', () => {
    expect([...tradeColumnChunks([])]).toEqual([])
    const many: Trade[] = Array.from({ length: TRADE_COLUMN_ROWS * 2 + 3 }, (_, index) => ({
      id: String(index),
      time: 5_000 + index,
      price: 1 + index,
      amount: 1,
      side: 'buy',
    }))
    const chunks = [...tradeColumnChunks(many)]
    expect(chunks.map((chunk) => chunk.id.length)).toEqual([TRADE_COLUMN_ROWS, TRADE_COLUMN_ROWS, 3])
    expect(chunks.flatMap((chunk) => decodeTradeColumns(chunk))).toEqual(many)
  })

  it('形状不对就抛错，不猜', () => {
    const good = JSON.parse(JSON.stringify(encodeTradeColumns(trades)))
    for (const bad of [
      null,
      {},
      { ...good, time: good.time.slice(1) },
      { ...good, side: 'bsub' },
      { ...good, side: 'bsubx' },
      { ...good, quote: '99999' },
      { ...good, book: good.book.slice(4) },
      { ...good, book: [...good.book, 1, 2, 3, 4] },
      { ...good, price: ['x', 2, 3, 4, 5] },
    ])
      expect(() => decodeTradeColumns(bad)).toThrow()
    // 第一笔就说沿用上一笔的成交后盘口：没有可沿用的。
    expect(() => decodeTradeColumns({ ...good, quote: '5' + good.quote.slice(1) })).toThrow()
  })
})
