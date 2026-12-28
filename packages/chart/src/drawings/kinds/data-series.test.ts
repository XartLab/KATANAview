// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Coords, OHLC } from '../coords'
import type { Drawing } from '../types'
import { linregress, regressionScreenLines, volumeProfile, vwapLast } from './data-series'

// 回归趋势（#681）：固定序列上的中线斜率与上下轨离中线的距离。
// 收盘 = 10 + 2i + e，e = [0, 1, −1, −1, 1, 0]：Σe = 0、Σi·e = 0，所以最小二乘正好是斜率 2、截距 10，
// 残差平方和 4，样本标准差 √(4 / 5)；默认上下轨在 ±2σ。

const NOISE = [0, 1, -1, -1, 1, 0]
const BARS: OHLC[] = NOISE.map((e, i) => {
  const close = 10 + 2 * i + e
  return { time: 1000 + i * 60, open: close, high: close + 0.5, low: close - 0.5, close, volume: 1 }
})
// 屏幕坐标：一根柱 10 像素，价格原样（y 就是价格），好直接读出价格
const coords = {
  bars: () => BARS,
  timeToX: (time: number) => ((time - 1000) / 60) * 10,
  priceToY: (price: number) => price,
} as unknown as Coords
const drawing = (from: number, to: number, style: Partial<Drawing['style']> = {}) =>
  ({
    id: 'r',
    kind: 'regression-trend',
    points: [
      { time: 1000 + from * 60, price: 0 },
      { time: 1000 + to * 60, price: 0 },
    ],
    style,
  }) as unknown as Drawing

describe('回归趋势', () => {
  it('最小二乘：斜率 2、截距 10、残差的样本标准差 √0.8', () => {
    const fit = linregress(BARS.map((bar) => bar.close))!
    expect(fit.m).toBeCloseTo(2, 10)
    expect(fit.b).toBeCloseTo(10, 10)
    expect(fit.sd).toBeCloseTo(Math.sqrt(0.8), 10)
  })

  it('中线从第一根的拟合价画到最后一根的拟合价，上下轨在 ±2σ', () => {
    const lines = regressionScreenLines(drawing(0, 5), coords)!
    expect(lines.center).toEqual([
      { x: 0, y: 10 },
      { x: 50, y: 20 },
    ])
    const sigma = Math.sqrt(0.8)
    expect(lines.upper![0].y - lines.center[0].y).toBeCloseTo(2 * sigma, 10)
    expect(lines.upper![1].y - lines.center[1].y).toBeCloseTo(2 * sigma, 10)
    expect(lines.lower![0].y - lines.center[0].y).toBeCloseTo(-2 * sigma, 10)
  })

  it('偏差倍数可设；锚点换了区间就按新区间重新拟合', () => {
    const wide = regressionScreenLines(drawing(0, 5, { upperDeviation: 3, lowerDeviation: -1 }), coords)!
    expect(wide.upper![0].y - wide.center[0].y).toBeCloseTo(3 * Math.sqrt(0.8), 10)
    expect(wide.lower![0].y - wide.center[0].y).toBeCloseTo(-Math.sqrt(0.8), 10)
    // 只取第 1–2 根（收盘 13、13）：水平线，没有残差，三条线重合
    const short = regressionScreenLines(drawing(1, 2), coords)!
    expect(short.center).toEqual([
      { x: 10, y: 13 },
      { x: 20, y: 13 },
    ])
    expect(short.upper![0].y).toBeCloseTo(13, 10)
  })

  it('高基数窄幅序列与极小价序列不因平方相减失真（居中两遍最小二乘）', () => {
    const btc = Array.from({ length: 1000 }, (_, i) => 100_000 + 1e-5 * i + 0.001 * Math.sin(i))
    const btcFit = linregress(btc)!
    // 正弦项本身也带一点斜率（约 1e-8），所以跟去掉基数后的同一串比，而不是跟 1e-5 比
    expect(btcFit.m).toBeCloseTo(linregress(btc.map((value) => value - 100_000))!.m, 12)
    expect(btcFit.r).toBeGreaterThan(0.97)
    expect(btcFit.r).toBeLessThan(0.98)

    const brka = Array.from({ length: 2000 }, (_, i) => 700_000 + 1e-4 * i + 0.01 * Math.sin(i))
    const brkaFit = linregress(brka)!
    expect(brkaFit.r).toBeGreaterThan(0.99)

    const micro = Array.from({ length: 200 }, (_, i) => 1e-11 + 1e-15 * i + 1e-15 * Math.sin(i))
    const microFit = linregress(micro)!
    expect(microFit.r).toBeGreaterThan(0.999)

    const flat = Array.from({ length: 500 }, () => 100_000.01)
    const flatFit = linregress(flat)!
    expect(flatFit.m).toBe(0)
    expect(flatFit.sd).toBe(0)
    expect(flatFit.r).toBe(0)
  })

  it('锚定 VWAP 标准差在高基数窄幅序列下不出现灾难性抵消（West 1979 加权递推）', () => {
    const btcBars: OHLC[] = Array.from({ length: 2000 }, (_, i) => {
      const p = 100_000 + (i % 2 === 0 ? 0.01 : -0.01)
      return { time: 1000 + i * 60, open: p, high: p, low: p, close: p, volume: 2 }
    })
    const anchor = {
      id: 'avwap-btc',
      kind: 'anchored-vwap',
      points: [{ time: 1000, price: 100_000 }],
      style: { vwapSource: 'close' },
    } as unknown as Drawing
    const last = vwapLast(anchor, btcBars)!
    expect(last.vwap).toBeCloseTo(100_000, 9)
    expect(last.sd).toBeCloseTo(0.01, 9)
  })
})

// 固定区间、锚定成交量分布画图工具的动态 POC 与动态价值区（#679）：每根收完时，从区间开头到这一根的分布的 POC、价值区上下沿。
// 每根的高低正好占一个最小价位，量整根落在一行里，好手算。最小价位 1、每行 1 个最小价位、价值区 70%。

const bar = (time: number, low: number, up: boolean, volume: number): OHLC => ({
  time,
  open: up ? low : low + 1,
  close: up ? low + 1 : low,
  high: low + 1,
  low,
  volume,
})
const bars = [bar(0, 10, true, 5), bar(60, 12, true, 8), bar(120, 11, false, 20), bar(180, 12, true, 15)]

describe('画图工具的成交量分布：动态 POC 与价值区', () => {
  const vp = volumeProfile(bars, 0, 180, { rowsLayout: 'ticks', rows: 1, tick: 1, vaShare: 0.7, developing: true })!

  it('整段：行 10、11、12 的量是 5、20、23；POC 在 12 那行，70% 要 33.6，加下面的 20 就超了，价值区只有 12 那行', () => {
    expect(vp.rows.map((row) => row.up + row.down)).toEqual([5, 20, 23])
    expect([vp.poc, vp.vaFrom, vp.vaTo]).toEqual([2, 2, 2])
  })

  it('每根一个点：POC 10.5 → 12.5 → 11.5 → 12.5，价值区跟着变，最后一根就是整段的 POC 与价值区', () => {
    expect(vp.developing).toEqual([
      // 只有 10 那行（5）。
      { time: 0, poc: 10.5, vah: 11, val: 10 },
      // 5、0、8：POC 12；要 9.1，加下面空的 11 那行（0）还不够，再加 10 那行（5）就超了：价值区 11–12 两行。
      { time: 60, poc: 12.5, vah: 13, val: 11 },
      // 5、20、8：POC 11；要 23.1，上面 8 大过下面 5，加上去就超了。
      { time: 120, poc: 11.5, vah: 12, val: 11 },
      // 5、20、23：同整段。
      { time: 180, poc: 12.5, vah: 13, val: 12 },
    ])
  })

  it('不要动态线时不算', () => {
    expect(volumeProfile(bars, 0, 180, { rowsLayout: 'ticks', rows: 1, tick: 1 })!.developing).toBeNull()
  })
})
