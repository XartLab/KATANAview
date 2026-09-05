// heat-depth-profile.test.ts —— Depth Profile 纯函数（CERE-338）：长度/亮度钳位、live 深度解析、热图列聚合、累计深度行、条布局与落笔。

import { describe, expect, it } from 'vitest'
import {
  aggregateHeatDepth,
  clampProfileLength,
  cumulativeDepthRows,
  depthFromBook,
  drawDepthProfile,
  inColumnRange,
  layoutDepthProfile,
  maxCumOf,
  parseLiveDepth,
  profileBrightnessAlpha,
  profileWidthPx,
  DEPTH_PROFILE_ALPHA,
  DEPTH_PROFILE_BASE_RATIO,
  DEPTH_PROFILE_BRIGHTNESS,
  DEPTH_PROFILE_BRIGHTNESS_MUL,
  DEPTH_PROFILE_SOURCES,
  type DepthProfileRow,
  type HeatDepthColumn,
} from './heat-depth-profile'

const col = (levels: Array<[number, number, number]>, n = 1, range?: { priceLo?: number; priceHi?: number }): HeatDepthColumn => ({
  levels: new Map(levels.map(([p, bid, ask]) => [p, { bid, ask }])),
  n,
  ...range,
})

describe('常量与钳位', () => {
  it('三种源 / 五档亮度顺序即 TapeDelta 设置顺序；亮度倍率 Dim 60% … Vivid 180%', () => {
    expect(DEPTH_PROFILE_SOURCES).toEqual(['heatmap', 'live', 'both'])
    expect(DEPTH_PROFILE_BRIGHTNESS).toEqual(['dim', 'soft', 'normal', 'bright', 'vivid'])
    expect(DEPTH_PROFILE_BRIGHTNESS_MUL).toEqual({ dim: 0.6, soft: 0.8, normal: 1, bright: 1.4, vivid: 1.8 })
  })

  it('clampProfileLength：30–200 取整；非有限 → 100', () => {
    expect(clampProfileLength(10)).toBe(30)
    expect(clampProfileLength(250)).toBe(200)
    expect(clampProfileLength(120.4)).toBe(120)
    expect(clampProfileLength(NaN)).toBe(100)
    expect(clampProfileLength(Infinity)).toBe(100)
  })

  it('profileBrightnessAlpha：base × 倍率，钳到 1', () => {
    expect(profileBrightnessAlpha('normal')).toBeCloseTo(DEPTH_PROFILE_ALPHA, 9)
    expect(profileBrightnessAlpha('dim')).toBeCloseTo(0.32 * 0.6, 9)
    expect(profileBrightnessAlpha('bright')).toBeCloseTo(0.32 * 1.4, 9)
    expect(profileBrightnessAlpha('vivid')).toBeCloseTo(0.32 * 1.8, 9)
    expect(profileBrightnessAlpha('vivid', 0.9)).toBe(1)
  })

  it('profileWidthPx：100% = plotW × 9%，30% / 200% 端点，越界先钳', () => {
    expect(DEPTH_PROFILE_BASE_RATIO).toBe(0.09)
    expect(profileWidthPx(1000, 100)).toBeCloseTo(90, 9)
    expect(profileWidthPx(1000, 30)).toBeCloseTo(27, 9)
    expect(profileWidthPx(1000, 200)).toBeCloseTo(180, 9)
    expect(profileWidthPx(1000, 999)).toBeCloseTo(180, 9)
  })
})

describe('深度源', () => {
  it('parseLiveDepth：[price, size, isAsk] 三元组；size ≤ 0 / 非有限价跳过；尾部残缺忽略', () => {
    expect(parseLiveDepth([100, 5, 0, 101, 3, 1, 102, 0, 1, NaN, 2, 0, 103, 7])).toEqual([
      [100, 5, 0],
      [101, 0, 3],
    ])
    expect(parseLiveDepth([])).toEqual([])
    expect(parseLiveDepth(new Float64Array([99.5, 2, 1]))).toEqual([[99.5, 0, 2]])
  })

  it('depthFromBook：bids → bid 侧，asks → ask 侧，量 0 跳过', () => {
    expect(depthFromBook({ bids: [[100, 5], [99, 0]], asks: [[101, 3]] })).toEqual([
      [100, 5, 0],
      [101, 0, 3],
    ])
  })

  it('inColumnRange：无界恒 true；priceLo / priceHi 闭区间', () => {
    expect(inColumnRange({}, 1)).toBe(true)
    expect(inColumnRange({ priceLo: 1, priceHi: 2 }, 1)).toBe(true)
    expect(inColumnRange({ priceLo: 1, priceHi: 2 }, 2)).toBe(true)
    expect(inColumnRange({ priceLo: 1, priceHi: 2 }, 0.5)).toBe(false)
    expect(inColumnRange({ priceLo: 1, priceHi: 2 }, 2.5)).toBe(false)
  })

  it('aggregateHeatDepth：各列先除 n 取均值，再按非空列数平均；钳制外档不计；空列不计入分母；按价升序', () => {
    const cols = [
      col([[100, 200, 0], [101, 0, 40]], 2), // 均值 bid 100 / ask 20
      col([[100, 50, 0], [102, 0, 9]], 1, { priceLo: 99, priceHi: 101 }), // 102 被钳掉
      col([]),
    ]
    expect(aggregateHeatDepth(cols)).toEqual([
      [100, 75, 0],
      [101, 0, 10],
    ])
    expect(aggregateHeatDepth([col([])])).toEqual([])
    expect(aggregateHeatDepth([])).toEqual([])
  })
})

describe('累计深度行', () => {
  // 10 行，价 0..9，行 = 9 − 价（行 0 在顶）
  const rowOf = (p: number) => (Number.isInteger(p) && p >= 0 && p <= 9 ? 9 - p : -1)

  it('bid 只取现价行以下向下累加，ask 只取现价行以上向上累加；跨空行沿用累计值；错侧档忽略', () => {
    const rows = cumulativeDepthRows(
      [
        [4, 10, 0], // 行 5
        [2, 5, 0], // 行 7
        [6, 3, 0], // bid 在现价上 → 忽略
        [7, 0, 8], // 行 2
        [8, 0, 2], // 行 1
        [3, 0, 4], // ask 在现价下 → 忽略
        [12, 9, 9], // 行 −1 → 忽略
      ],
      rowOf(5),
      rowOf,
      10,
    )
    expect(rows).toEqual([
      { row: 5, side: 'bid', cum: 10 },
      { row: 6, side: 'bid', cum: 10 },
      { row: 7, side: 'bid', cum: 15 },
      { row: 3, side: 'ask', cum: 0 },
      { row: 2, side: 'ask', cum: 8 },
      { row: 1, side: 'ask', cum: 10 },
    ])
  })

  it('现价高于范围顶（lastRow −1）→ 全部为 bid 侧从行 0 起；低于范围底（lastRow = rows）→ 全部为 ask 侧从末行起', () => {
    const above = cumulativeDepthRows([[9, 1, 0], [8, 2, 0], [7, 0, 5]], -1, rowOf, 10)
    expect(above).toEqual([
      { row: 0, side: 'bid', cum: 1 },
      { row: 1, side: 'bid', cum: 3 },
    ])
    const below = cumulativeDepthRows([[0, 0, 4], [1, 0, 6], [2, 7, 0]], 10, rowOf, 10)
    expect(below).toEqual([
      { row: 9, side: 'ask', cum: 4 },
      { row: 8, side: 'ask', cum: 10 },
    ])
  })

  it('同行多档合并；无档 → 空', () => {
    expect(cumulativeDepthRows([[4, 1, 0], [4, 2, 0]], rowOf(5), rowOf, 10)).toEqual([{ row: 5, side: 'bid', cum: 3 }])
    expect(cumulativeDepthRows([], rowOf(5), rowOf, 10)).toEqual([])
  })
})

describe('布局与落笔', () => {
  const rows: DepthProfileRow[] = [
    { row: 5, side: 'bid', cum: 50 },
    { row: 6, side: 'bid', cum: 100 },
    { row: 3, side: 'ask', cum: 0 },
    { row: 2, side: 'ask', cum: 25 },
  ]

  it('layoutDepthProfile：w = cum / max × widthPx（≥ 1）、右缘贴齐、h = rowH − 0.5、cum 0 不出条', () => {
    const { bars, maxCum } = layoutDepthProfile(rows, { plotW: 800, rowH: 8, widthPx: 80 })
    expect(maxCum).toBe(100)
    expect(bars).toEqual([
      { row: 5, side: 'bid', cum: 50, x: 760, y: 40, w: 40, h: 7.5 },
      { row: 6, side: 'bid', cum: 100, x: 720, y: 48, w: 80, h: 7.5 },
      { row: 2, side: 'ask', cum: 25, x: 780, y: 16, w: 20, h: 7.5 },
    ])
    for (const b of bars) expect(b.x + b.w).toBe(800)
  })

  it('maxCum 覆盖（both 模式两组共用分母）；极小值仍 ≥ 1px；max ≤ 0 / widthPx 0 → 空', () => {
    const { bars } = layoutDepthProfile(rows, { plotW: 800, rowH: 8, widthPx: 80, maxCum: 400 })
    expect(bars.map((b) => b.w)).toEqual([10, 20, 5])
    expect(layoutDepthProfile([{ row: 1, side: 'bid', cum: 0.001 }], { plotW: 800, rowH: 8, widthPx: 80, maxCum: 1e6 }).bars[0].w).toBe(1)
    expect(layoutDepthProfile([{ row: 1, side: 'bid', cum: 0 }], { plotW: 800, rowH: 8, widthPx: 80 }).bars).toEqual([])
    expect(layoutDepthProfile(rows, { plotW: 800, rowH: 8, widthPx: 0 }).bars).toEqual([])
    expect(maxCumOf(rows, null, [{ row: 0, side: 'ask', cum: 300 }])).toBe(300)
    expect(maxCumOf(null)).toBe(0)
  })

  it('drawDepthProfile：bid 用 colors.bid、ask 用 colors.ask，同一 alpha；侧不变不重设 fillStyle', () => {
    const calls: Array<{ fn: string; args: unknown[]; fillStyle: string }> = []
    const sets: string[] = []
    const ctx = {
      _fs: '',
      get fillStyle() {
        return this._fs
      },
      set fillStyle(v: string) {
        this._fs = v
        sets.push(v)
      },
      fillRect: (...args: unknown[]) => calls.push({ fn: 'fillRect', args, fillStyle: ctx._fs }),
    }
    const { bars } = layoutDepthProfile(rows, { plotW: 800, rowH: 8, widthPx: 80 })
    drawDepthProfile(ctx as unknown as CanvasRenderingContext2D, bars, { bid: '#26a69a', ask: '#ef5350' }, 0.32)
    expect(calls).toHaveLength(3)
    expect(calls[0]).toMatchObject({ args: [760, 40, 40, 7.5], fillStyle: 'rgba(38, 166, 154, 0.32)' })
    expect(calls[1]).toMatchObject({ args: [720, 48, 80, 7.5], fillStyle: 'rgba(38, 166, 154, 0.32)' })
    expect(calls[2]).toMatchObject({ args: [780, 16, 20, 7.5], fillStyle: 'rgba(239, 83, 80, 0.32)' })
    expect(sets).toHaveLength(2)
  })
})
