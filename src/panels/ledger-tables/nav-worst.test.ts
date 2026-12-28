// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { FillIn } from '@katanaview/ledger'
import { navCurve, navSeries, roundRows, roundsModel, signedPercent } from './nav-view'

// 最坏情况的数据（#2728，break-ui）：一笔都没平、上千个回合、净值跌破 0.1、基准缺日。数据从同一个入口进（navSeries / roundsModel），不改件。

const DAY = 86_400_000
const T0 = Date.UTC(2026, 0, 1)
const PERP = {
  kind: 'linear' as const,
  base: 'X',
  quote: 'USDT',
  tickSize: '0.01',
  contractSize: '1',
  allowShort: true,
}
const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10)
const closesOf = (prices: readonly (number | null)[]) =>
  prices.flatMap((price, index) =>
    price === null ? [] : [{ day: utcDay(T0 + index * DAY), settleAt: T0 + (index + 1) * DAY, close: String(price) }],
  )

describe('净值与回合：最坏情况', () => {
  it('一笔都没平：没有回合，汇总都是空的，不出 NaN', () => {
    const fills: FillIn[] = [
      { id: 'b', kind: 'fill', side: 'buy', qty: '1', price: '100', time: T0 + 1, seq: 1, fees: [] },
    ]
    const model = roundsModel([{ instrument: 'X', spec: PERP, fills, dayOf: utcDay, bars: null }])
    expect(model.rounds).toEqual([])
    expect([model.counts.winRate, model.counts.maxLossStreak, model.byCurrency]).toEqual([null, 0, []])
  })

  it('上千个回合（一万笔成交来回）：配对与排序在预算内', () => {
    const fills: FillIn[] = []
    for (let index = 0; index < 5000; index++) {
      const price = String(100 + (index % 37) - 18)
      fills.push({
        id: `b${index}`,
        kind: 'fill',
        side: 'buy',
        qty: '2',
        price,
        time: T0 + index * 60_000,
        seq: index * 2,
        fees: [],
      })
      fills.push({
        id: `s${index}`,
        kind: 'fill',
        side: 'sell',
        qty: '2',
        price: String(Number(price) + ((index % 5) - 2)),
        time: T0 + index * 60_000 + 30_000,
        seq: index * 2 + 1,
        fees: [{ kind: 'commission', amount: '0.01', currency: 'USDT' }],
      })
    }
    const started = performance.now()
    const model = roundsModel([{ instrument: 'X', spec: PERP, fills, dayOf: utcDay, bars: null }])
    const rows = roundRows(model.rounds, { id: 'rdNet', desc: true }, new Set(), model.excursions)
    const spent = performance.now() - started
    expect(model.rounds).toHaveLength(5000)
    expect(rows).toHaveLength(5000)
    // 依据：推导——面板在台账每次变化时重算一次；1 秒是「点一下有反应」的上限（Nielsen 的 1 秒响应界限），2 核 CI 机器上留一倍余量
    expect(spent).toBeLessThan(2000)
  })

  it('净值跌破 0.1（亏掉九成多）：回撤比例写成 −9x.xx%，曲线照画，不断成 null', () => {
    const fills: FillIn[] = [
      { id: 'b', kind: 'fill', side: 'buy', qty: '100', price: '100', time: T0 + 1, seq: 1, fees: [] },
    ]
    const series = navSeries({
      instruments: [{ instrument: 'X', spec: PERP, fills, closes: closesOf([100, 40, 10, 9.5]), last: null }],
      currency: 'USDT',
      cash: '10000',
      start: T0,
      asOf: T0 + 4 * DAY,
      benchmark: null,
      day: utcDay(T0 + 4 * DAY),
      yearDays: 365,
    })
    const last = series.points.at(-1)!
    expect(last.nav!.toFixed()).toBe('950')
    expect(series.summary.navReturn).toBeCloseTo(-0.905, 10)
    expect(signedPercent(series.summary.maxDrawdownRatio)).toBe('−90.50%')
    // 只定版 4 天：样本不足不年化（不把 −90% 外推成一年）
    expect([series.summary.annualized, series.summary.annualizedReason]).toEqual([null, 'tooFewDays'])
    const curve = navCurve(series, { cash: '10000', start: T0, currency: 'USDT', when: String, startTitle: 's' })
    expect(curve.points.every((point) => point.equity !== null)).toBe(true)
  })

  it('基准缺日：缺的那天基准是 null（断开、不插值），超额也是 null；其余天照算', () => {
    const series = navSeries({
      instruments: [{ instrument: 'X', spec: PERP, fills: [], closes: closesOf([100, 101, 102, 103]), last: null }],
      currency: 'USDT',
      cash: '1000',
      start: T0,
      asOf: T0 + 4 * DAY,
      benchmark: closesOf([4000, null, null, 4400]),
      day: utcDay(T0 + 4 * DAY),
      yearDays: 365,
    })
    expect(series.points.map((point) => point.benchReturn === null)).toEqual([false, true, true, false])
    expect(series.points.map((point) => point.excess === null)).toEqual([false, true, true, false])
    const curve = navCurve(series, { cash: '1000', start: T0, currency: 'USDT', when: String, startTitle: 's' })
    expect(curve.benchmark).toEqual([1000, 1000, null, null, 1100])
  })
})

describe('回合汇总：不同盈亏币种不相加', () => {
  it('U 本位（USDT）与币本位（BTC）的回合：金额类按币种各算一份，个数与胜率合在一起', () => {
    const fill = (id: string, side: 'buy' | 'sell', price: string, time: number): FillIn => ({
      id,
      kind: 'fill',
      side,
      qty: '1',
      price,
      time,
      seq: time,
      fees: [],
    })
    const inverse = {
      kind: 'inverse' as const,
      base: 'BTC',
      quote: 'USD',
      tickSize: '0.1',
      contractSize: '100',
      allowShort: true,
    }
    const model = roundsModel([
      // U 本位：+10 USDT
      {
        instrument: 'U',
        spec: PERP,
        fills: [fill('a', 'buy', '100', 1), fill('b', 'sell', '110', 2)],
        dayOf: utcDay,
        bars: null,
      },
      // 币本位：1 张 × 100 × (1 ÷ 50000 − 1 ÷ 40000) = −0.0005 BTC
      {
        instrument: 'I',
        spec: inverse,
        fills: [fill('c', 'buy', '50000', 3), fill('d', 'sell', '40000', 4)],
        dayOf: utcDay,
        bars: null,
      },
    ])
    expect([model.counts.rounds, model.counts.wins, model.counts.losses, model.counts.winRate]).toEqual([2, 1, 1, 0.5])
    expect(
      model.byCurrency.map(({ currency, stats }) => [currency, stats.rounds, stats.expectancy?.toFixed()]),
    ).toEqual([
      ['BTC', 1, '-0.0005'],
      ['USDT', 1, '10'],
    ])
    // 每组只有一边：盈亏比没有（不会拿 USDT 的盈利除以 BTC 的亏损）
    expect(model.byCurrency.map(({ stats }) => stats.payoffRatio)).toEqual([null, null])
  })
})
