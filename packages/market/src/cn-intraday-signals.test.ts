// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  cnIntradaySignals,
  cnLimitPricesOf,
  cnSignalsOf,
  signalQuoteOf,
  signalTableRows,
  type CnSignal,
  type CnSignalQuote,
} from './cn-intraday-signals'
import vectors from './cn-intraday-signals.vectors.json'

// 金样例由一次性脚本照 tick-stock-panel@51f0929 的口径（MIT：abnormal_moves.build_intraday、signal_seeds.py、price_limits.py）跑出，
// 覆盖多信号合一、同级按 |涨跌幅| 排、ST 改制前后、北交所与创业板涨停价、新股无涨跌停、停牌、新高新低窗口不够、量比正好 2、取整边界。

type Case = {
  date: string
  quotes: CnSignalQuote[]
  closes: Record<string, number[]>
  expected: { rows: { symbol: string; signals: CnSignal[] }[]; counts: Record<CnSignal, number> }
}
const closeOf = (date: string) => Date.parse(`${date}T07:00:00Z`)

describe('盘中异动的信号聚合（TSP A03 口径）', () => {
  for (const item of vectors.cases as Case[]) {
    it(`${item.date}：信号、排序与计数逐项对上金样例`, () => {
      const { rows, counts } = cnIntradaySignals(
        item.quotes,
        (symbol) => item.closes[symbol] ?? null,
        closeOf(item.date),
      )
      expect(rows.map((row) => ({ symbol: row.symbol, signals: row.signals }))).toEqual(item.expected.rows)
      expect(counts).toEqual(item.expected.counts)
      for (const row of rows) expect(row.top).toBe(row.signals[0])
    })
  }

  const base: CnSignalQuote = {
    symbol: '688001.XSHG',
    name: 'N科创甲',
    last: 50,
    prevClose: 20,
    open: 20,
    high: 50,
    low: 20,
    changePercent: 150,
    volume: 1,
    volumeRatio: 1,
  }

  it('不知道上市日时，简称 N / C 开头的新股不设涨跌幅；别的照板块', () => {
    const time = closeOf('2026-12-04')
    expect(cnLimitPricesOf(base, time)).toBeNull()
    expect(cnLimitPricesOf({ ...base, name: 'C科创甲' }, time)).toBeNull()
    expect(cnLimitPricesOf({ ...base, name: '科创甲' }, time)).toEqual({ up: 24, down: 16, tick: 0.01 })
    expect(cnLimitPricesOf({ ...base, symbol: '510300.XSHG', name: '沪深300ETF' }, time)).toBeNull()
  })

  it('停牌、没有价的不判；新高新低要满 59 天的前收盘', () => {
    const limits = cnLimitPricesOf({ ...base, name: '科创甲' }, closeOf('2026-12-04'))
    expect(cnSignalsOf({ ...base, name: '科创甲', last: 24, volume: 0 }, limits, null)).toEqual([])
    expect(cnSignalsOf({ ...base, name: '科创甲', last: null }, limits, null)).toEqual([])
    const quote = { ...base, name: '科创甲', last: 21, high: 21 }
    expect(cnSignalsOf(quote, limits, Array(58).fill(20))).toEqual([])
    expect(cnSignalsOf(quote, limits, Array(59).fill(20))).toEqual(['newHigh'])
  })

  it('浮点差一点也算到了涨跌停价（留半个价位）', () => {
    const limits = cnLimitPricesOf({ ...base, name: '科创甲' }, closeOf('2026-12-04'))
    expect(cnSignalsOf({ ...base, name: '科创甲', last: 24 - 1e-9 }, limits, null)).toEqual(['limitUp'])
    expect(cnSignalsOf({ ...base, name: '科创甲', last: 16 + 1e-9, low: 16, high: 20 }, limits, null)).toEqual([
      'limitDown',
    ])
  })

  it('快照行进、数据集行出：信号按优先级用逗号连起来', () => {
    const row = {
      symbol: '600001.XSHG',
      name: '沪甲',
      last: 11,
      prevClose: 10,
      open: 10,
      high: 11,
      low: 10,
      volume: 5,
      volumeRatio: 3,
      changePercent: 10,
      amount: 1e8,
      board: 'main',
    }
    const quote = signalQuoteOf(row)!
    const { rows } = cnIntradaySignals([quote], () => null, closeOf('2026-12-04'))
    expect(signalTableRows(rows, new Map([[row.symbol, row]]))).toEqual([
      expect.objectContaining({
        symbol: '600001.XSHG',
        signals: 'limitUp,volumeSurge',
        top: 'limitUp',
        priority: 0,
        amount: 1e8,
        board: 'main',
      }),
    ])
  })
})
