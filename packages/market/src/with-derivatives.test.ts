// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, Datafeed, Liquidation } from '@katanaview/chart/datafeed'
import { describe, expect, it } from 'vite-plus/test'
import { attachDerivatives, MAX_FUNDING_AGE_MS, pickPeriod, withDerivatives } from './with-derivatives'
import type { DatasetTable } from './wire/dataset'

const MIN = 60_000
const HOUR = 3_600_000
const T0 = Date.UTC(2026, 10, 15)
const bar = (time: number): Bar => ({ time, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1 })
const PERP = 'BTCUSDT-PERP.OKX'
const signal = new AbortController().signal

const table = (dataset: string, rows: DatasetTable['rows']): DatasetTable => ({
  dataset,
  asOf: 0,
  availableAt: 0,
  source: { provider: 'okx', fallback: false },
  rows,
})

describe('对到柱上', () => {
  it('持仓量取柱结束前最近的取样点；点比一个周期与一根柱的较大者还老就留空（不把窗口最早的点铺到前面）', () => {
    const bars = [0, 1, 2, 3].map((index) => bar(T0 + index * HOUR))
    const out = attachDerivatives(
      bars,
      'H1',
      { openInterest: [{ time: T0 + 2 * HOUR + 30 * MIN, value: 100 }], funding: [], liquidations: [] },
      'H1',
    )
    // 2:30 的点落在第 3 根（2:00–3:00）里；第 4 根离它 1.5 小时，比一个周期还远，留空
    expect(out.map((item) => item.openInterest)).toEqual([undefined, undefined, 100, undefined])
    // 原柱不动
    expect(bars[2]!.openInterest).toBeUndefined()
  })

  it('不偷看：结束在柱结束之后的取样点不给这根柱；刚好结束在柱结束时算这根', () => {
    const out = attachDerivatives(
      [bar(T0), bar(T0 + HOUR)],
      'H1',
      {
        openInterest: [
          { time: T0 + HOUR, value: 1 },
          { time: T0 + HOUR + 1, value: 2 },
        ],
        funding: [],
        liquidations: [],
      },
      'H1',
    )
    expect(out.map((item) => item.openInterest)).toEqual([1, 2])
    const early = attachDerivatives(
      [bar(T0)],
      'H1',
      { openInterest: [{ time: T0 + HOUR + 1, value: 2 }], funding: [], liquidations: [] },
      'H1',
    )
    expect(early[0]!.openInterest).toBeUndefined()
  })

  it('最近一段没有记录就留空，不把更早的取样铺过来（柱比取样周期长也一样）', () => {
    const sample = [{ time: T0, value: 5 }]
    const two = attachDerivatives([bar(T0)], 'H2', { openInterest: sample, funding: [], liquidations: [] }, 'H1')
    expect(two[0]!.openInterest).toBeUndefined()
    const now = attachDerivatives(
      [bar(T0)],
      'H2',
      { openInterest: sample, funding: [], liquidations: [] },
      'H1',
      T0 + 30 * MIN,
    )
    expect(now[0]!.openInterest).toBe(5)
  })

  it('资金费率阶梯延续到下一次结算，老过 24 小时的不铺', () => {
    const bars = [0, 8, 16, 40].map((hours) => bar(T0 + hours * HOUR))
    const out = attachDerivatives(
      bars,
      'H1',
      {
        openInterest: [],
        funding: [
          { time: T0 - HOUR, rate: 0.01 },
          { time: T0 + 8 * HOUR, rate: -0.02 },
        ],
        liquidations: [],
      },
      'H1',
    )
    expect(out.map((item) => item.fundingRate)).toEqual([0.01, -0.02, -0.02, undefined])
    expect(MAX_FUNDING_AGE_MS).toBe(24 * HOUR)
  })

  it('强平按柱的桶累加：sell 是多头被强平，buy 是空头被强平；没有强平的柱不写字段', () => {
    const liq = (time: number, side: 'buy' | 'sell', amount: number, id: string): Liquidation => ({
      id,
      time,
      price: 80000,
      amount,
      side,
    })
    const out = attachDerivatives(
      [bar(T0), bar(T0 + 5 * MIN)],
      'M5',
      {
        openInterest: [],
        funding: [],
        liquidations: [
          liq(T0 + MIN, 'sell', 2, 'a'),
          liq(T0 + 2 * MIN, 'sell', 3, 'b'),
          liq(T0 + 3 * MIN, 'buy', 1, 'c'),
        ],
      },
      'M5',
    )
    expect(out[0]).toMatchObject({ liqLong: 5, liqShort: 1 })
    expect(out[1]).not.toHaveProperty('liqLong')
    expect(out[1]).not.toHaveProperty('liqShort')
  })

  it('取样周期是不长于柱长的最大原生周期，柱比 5 分钟短也用 5 分钟', () => {
    expect([MIN, 5 * MIN, 20 * MIN, HOUR, 3 * HOUR, 24 * HOUR].map(pickPeriod)).toEqual([
      'M5',
      'M5',
      'M15',
      'H1',
      'H2',
      'H4',
    ])
  })
})

describe('withDerivatives', () => {
  const feed = (bars: Bar[]): Datafeed => ({
    getBars: async () => bars,
    subscribeBars: () => () => {},
  })
  const query = (calls: string[]) => async (dataset: string) => {
    calls.push(dataset)
    return dataset === 'crypto.openInterest'
      ? table(dataset, [{ time: T0 + 10 * MIN, openInterest: 7, openInterestValue: 7e5 }])
      : table(dataset, [
          { time: T0 - HOUR, fundingRate: 0.01, settled: true },
          { time: T0 + 8 * HOUR, fundingRate: 0.5, settled: false },
        ])
  }

  it('永续的柱带上持仓量与资金费率（点落在哪根就在哪根，隔太远的不铺）；还没结算的下一期不算进历史', async () => {
    const calls: string[] = []
    const wrapped = withDerivatives(feed([bar(T0), bar(T0 + 15 * MIN)]), query(calls))
    const bars = await wrapped.getBars({ symbol: PERP, interval: 'M15', limit: 2, signal })
    expect(bars.map((item) => [item.openInterest, item.fundingRate])).toEqual([
      [7, 0.01],
      [undefined, 0.01],
    ])
    expect(calls.sort()).toEqual(['crypto.funding', 'crypto.openInterest'])
  })

  it('现货与没有 query 的数据源原样返回（不发请求）；取不到数据集时柱照常、不抛', async () => {
    const calls: string[] = []
    const spot = withDerivatives(feed([bar(T0)]), query(calls))
    expect(await spot.getBars({ symbol: 'BTCUSDT.OKX', interval: 'M1', limit: 1, signal })).toEqual([bar(T0)])
    expect(calls).toEqual([])
    const base = feed([bar(T0)])
    expect(withDerivatives(base, undefined)).toBe(base)
    const errors: string[] = []
    const broken = withDerivatives(
      feed([bar(T0)]),
      async () => {
        throw new Error('上游不通')
      },
      { onError: (what) => errors.push(what) },
    )
    expect(await broken.getBars({ symbol: PERP, interval: 'M1', limit: 1, signal })).toEqual([bar(T0)])
    expect(errors.sort()).toEqual(['funding', 'openInterest'])
  })

  it('实时柱在第一次刷新回来之前沿用历史最后一根的值，不让最后一个点消失', async () => {
    let push: (next: Bar) => void = () => {}
    const base: Datafeed = {
      getBars: async () => [bar(T0 - 15 * MIN), bar(T0)],
      subscribeBars: (_request, onBar) => {
        push = onBar
        return () => {}
      },
    }
    // 历史取回之后，刷新永远挂着（还没回来）
    let hang = false
    const wrapped = withDerivatives(
      base,
      (dataset) =>
        hang
          ? new Promise(() => {})
          : Promise.resolve(
              table(
                dataset,
                dataset === 'crypto.openInterest'
                  ? [{ time: T0 + 5 * MIN, openInterest: 7, openInterestValue: 0 }]
                  : [],
              ),
            ),
      { refreshMs: 1e9 },
    )
    await wrapped.getBars({ symbol: PERP, interval: 'M15', limit: 2, signal })
    hang = true
    const seen: Bar[] = []
    wrapped.subscribeBars({ symbol: PERP, interval: 'M15' }, (next) => seen.push(next))()
    push(bar(T0 + 15 * MIN))
    expect(seen[0]!.openInterest).toBe(7)
  })

  it('实时强平：sell 记到多头、buy 记到空头，同一笔不重复算', async () => {
    let push: (next: Bar) => void = () => {}
    let liquidate: (items: Liquidation[]) => void = () => {}
    const base: Datafeed = {
      getBars: async () => [bar(T0)],
      subscribeBars: (_request, onBar) => {
        push = onBar
        return () => {}
      },
      subscribeLiquidations: (_request, on) => {
        liquidate = on
        return () => {}
      },
    }
    const wrapped = withDerivatives(base, async (dataset) => table(dataset, []), { refreshMs: 1e9 })
    const seen: Bar[] = []
    const stop = wrapped.subscribeBars({ symbol: PERP, interval: 'M5' }, (next) => seen.push(next))
    const at = T0 + MIN
    const sell: Liquidation = { id: 's', time: at, price: 1, amount: 4, side: 'sell' }
    const buy: Liquidation = { id: 'b', time: at, price: 1, amount: 1, side: 'buy' }
    liquidate([sell, buy, sell])
    push(bar(T0))
    stop()
    expect(seen[0]).toMatchObject({ liqLong: 4, liqShort: 1 })
  })

  it('只要哪类取哪类：没要强平就不订强平流', async () => {
    const calls: string[] = []
    let subscribed = 0
    const base: Datafeed = {
      ...feed([bar(T0)]),
      subscribeLiquidations: () => {
        subscribed += 1
        return () => {}
      },
    }
    const stop = withDerivatives(base, query(calls), { want: { liquidations: false, funding: false } }).subscribeBars(
      { symbol: PERP, interval: 'M1' },
      () => {},
    )
    await Promise.resolve()
    expect(subscribed).toBe(0)
    stop()
    const on = withDerivatives(base, query(calls), { want: { openInterest: false, funding: false } })
    on.subscribeBars({ symbol: PERP, interval: 'M1' }, () => {})()
    expect(subscribed).toBe(1)
  })
})
