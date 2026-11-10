// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote, Trade } from '@katanaview/chart'
import { createSimFeed } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import { MAX_ROWS, addTrades, emptyTape, spreadCsv, type SpreadRow } from './bid-ask-model'

const quote = (bid: number, ask: number): Quote => ({ bid, bidSize: 1, ask, askSize: 1 })
let next = 0
const trade = (price: number, amount: number, side: Trade['side'], before: Quote | undefined, time = 1000): Trade => ({
  id: String(next++),
  time,
  price,
  amount,
  side,
  before,
})
const pick = (row: SpreadRow) => [row.bid, row.ask, row.bidSize, row.betweenSize, row.askSize, row.delta]

describe('Bid/Ask Tape：按买一卖一切段', () => {
  it('一行是一段买一卖一不变的时间：同一个价差里的成交按买一 / 价差内 / 卖一累加，价差变了开新的一行，最新的在最上面', () => {
    const tape = emptyTape()
    addTrades(tape, [
      trade(100, 1, 'sell', quote(100, 101), 1000),
      trade(101, 2, 'buy', quote(100, 101), 1001),
      trade(100, 0.5, 'sell', quote(100, 101), 1002),
      trade(102, 1, 'buy', quote(100, 102), 1003),
      trade(101.5, 3, 'buy', quote(100, 102), 1004),
    ])
    expect(tape.rows.map(pick)).toEqual([
      [100, 102, 0, 3, 1, 4.5],
      [100, 101, 1.5, 0, 2, 0.5],
    ])
    expect(tape.rows.map((row) => row.time)).toEqual([1003, 1000])
  })

  it('价差变了但没成交不出行（#35 决定 2）；回到原来的价差也是新的一行', () => {
    const tape = emptyTape()
    addTrades(tape, [
      trade(101, 1, 'buy', quote(100, 101)),
      trade(102, 1, 'buy', quote(101, 102)),
      trade(101, 1, 'buy', quote(100, 101)),
    ])
    expect(tape.rows.map((row) => [row.bid, row.ask])).toEqual([
      [100, 101],
      [101, 102],
      [100, 101],
    ])
  })

  it('扫穿：高于卖一的算进 Ask 列、低于买一的算进 Bid 列，并记下这一行有扫单（#35 决定 3）', () => {
    const tape = emptyTape()
    addTrades(tape, [
      trade(101, 1, 'buy', quote(100, 101)),
      trade(102, 2, 'buy', quote(100, 101)),
      trade(99, 4, 'sell', quote(100, 101)),
    ])
    const [row] = tape.rows
    expect(pick(row)).toEqual([100, 101, 4, 0, 3, -1])
    expect([row.belowBid, row.aboveAsk]).toEqual([true, true])
    addTrades(tape, [trade(101, 1, 'buy', quote(100, 102))])
    expect([tape.rows[0].belowBid, tape.rows[0].aboveAsk]).toEqual([false, false])
  })

  it('Delta 是表里全部数据的累计（主动买 − 主动卖，价差内的也按主动方算）；每一行记到它为止的累计', () => {
    const tape = emptyTape()
    addTrades(tape, [
      trade(100.5, 2, 'buy', quote(100, 101)),
      trade(100.5, 0.5, 'sell', quote(100, 101)),
      trade(101, 1, 'unknown', quote(100, 101)),
    ])
    expect(tape.rows[0].delta).toBe(1.5)
    addTrades(tape, [trade(99, 3, 'sell', quote(99, 100))])
    expect(tape.rows.map((row) => row.delta)).toEqual([-1.5, 1.5])
  })

  it('买卖正好相抵时累计 Delta 是 0，不留浮点尾巴', () => {
    const tape = emptyTape()
    addTrades(tape, [
      trade(101, 0.1, 'buy', quote(100, 101)),
      trade(101, 0.2, 'buy', quote(100, 101)),
      trade(100, 0.3, 'sell', quote(100, 101)),
    ])
    expect(0.1 + 0.2 - 0.3).not.toBe(0)
    expect(tape.rows[0].delta).toBe(0)
  })

  it('不带成交前买一卖一、或盘口锁住交叉的成交分不了列，不进表，记个数', () => {
    const tape = emptyTape()
    expect(
      addTrades(tape, [
        trade(100, 1, 'buy', undefined),
        trade(100, 1, 'sell', quote(100, 100)),
        trade(100, 1, 'buy', quote(101, 100)),
      ]),
    ).toBe(false)
    expect(tape.rows).toEqual([])
    expect(tape.unquoted).toBe(3)
  })

  it(`最多留 ${MAX_ROWS} 行，丢最早的；留下的累计 Delta 不变`, () => {
    const tape = emptyTape()
    addTrades(
      tape,
      Array.from({ length: MAX_ROWS + 5 }, (_, index) => trade(101 + index, 1, 'buy', quote(100 + index, 101 + index))),
    )
    expect(tape.rows).toHaveLength(MAX_ROWS)
    expect(tape.rows[0].delta).toBe(MAX_ROWS + 5)
    expect(tape.rows.at(-1)!.bid).toBe(105)
  })

  it('模拟行情里价差会拉开、有价差内的成交、有扫穿：一小时的成交三列都有数', async () => {
    const now = Date.parse('2026-10-08T03:00:00Z')
    const feed = createSimFeed({ now: () => now, every: () => () => {} })
    const trades = await feed.getTrades!({
      symbol: 'SIM1USDT-PERP.SIM',
      start: now - 3_600_000,
      end: now,
      limit: Infinity,
      signal: new AbortController().signal,
    })
    const tape = emptyTape()
    addTrades(tape, trades)
    expect(tape.rows.some((row) => row.ask - row.bid > 0.15)).toBe(true)
    expect(tape.rows.some((row) => row.betweenSize > 0)).toBe(true)
    expect(tape.rows.some((row) => row.aboveAsk || row.belowBid)).toBe(true)
    expect(tape.unquoted).toBe(0)
  })
})

describe('导出 CSV', () => {
  it('时间写 ISO（带偏移，按显示时区），最新的在前；价格按小数位，量去掉浮点尾巴', () => {
    const tape = emptyTape()
    addTrades(tape, [
      trade(101, 0.1, 'buy', quote(100, 101), Date.UTC(2026, 9, 8, 3, 0, 0, 5)),
      trade(101, 0.2, 'buy', quote(100, 101), Date.UTC(2026, 9, 8, 3, 0, 1)),
    ])
    expect(spreadCsv(tape.rows, 1, 'utc')).toBe(
      'Time,Bid,Ask,Delta,Bid Trades Size,Between Trades Size,Ask Trades Size\r\n2026-10-08T03:00:00.005Z,100.0,101.0,0.3,0,0,0.3\r\n',
    )
  })
})
