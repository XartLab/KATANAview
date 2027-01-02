// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, PriceLine, PriceLineOptions } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { arrangeLines } from './line-layout'
import type { TradeLineEntry } from './trade-lines'

function fakeLine(
  price: number,
  ghosts: PriceLineOptions['ghosts'] = [],
  tagStyle: 'bar' | 'pill' = 'pill',
): PriceLine {
  let options = {
    price,
    color: '#26a69a',
    lineWidth: 1,
    lineStyle: 'dashed',
    lineVisible: true,
    axisLabelVisible: true,
    title: '买 限价',
    pane: 'main',
    id: null,
    draggable: true,
    tag: true,
    body: '0.1',
    bodyColor: null,
    closable: true,
    tagAlign: 'right',
    tagOffset: 0,
    tagShift: 0,
    tagBackground: null,
    tagClickable: false,
    chips: [],
    step: 0,
    opacity: 1,
    tagStyle,
    buttons: [],
    ghosts,
    tagDashed: false,
  } as PriceLineOptions
  return {
    options: () => options,
    applyOptions: (patch) => {
      options = { ...options, ...patch }
    },
    subscribeDrag: () => () => {},
    glideTo: () => {},
    remove: () => {},
  }
}

function fakeEntry(id: string, line: PriceLine, tone: 'position' | 'buy' | 'sell' = 'buy'): TradeLineEntry {
  return {
    line,
    stop: () => {},
    spec: {
      id,
      price: line.options().price,
      title: '买 限价',
      body: '0.1',
      tone,
      align: 'right',
      chips: [],
      interactive: true,
      draggable: true,
      target: { kind: 'order', orderId: id },
    } as unknown as TradeLineEntry['spec'],
    dragging: false,
    hold: false,
    autoOffset: 0,
  }
}

function makeChart(bars: Bar[], width = 800, height = 400) {
  const low = 90
  const high = 110
  return {
    visiblePriceRange: () => ({ low, high }),
    priceToCoordinate: (price: number) => ((high - price) / (high - low)) * height,
    coordinateToPrice: (y: number) => high - (y / height) * (high - low),
    visibleLogicalRange: () => ({ from: 0, to: 100 }),
    logicalToCoordinate: (logical: number) => (logical / 100) * width,
    mainSeries: () =>
      ({ bars: () => bars }) as unknown as ReturnType<NonNullable<Parameters<typeof arrangeLines>[0]['mainSeries']>>,
  }
}

describe('交易线布局：拥挤收起常驻 TP/SL 把手与横向避让 K 线', () => {
  const ghost = (key: 'tp' | 'sl'): PriceLineOptions['ghosts'][number] => ({
    key,
    text: key.toUpperCase(),
    color: key === 'tp' ? '#26a69a' : '#ef5350',
    at: key === 'tp' ? 'above' : 'below',
    always: true,
  })

  it('3 条及以上交易线挤在一处时，自动把常驻 TP/SL 把手收起为悬停显现，并给轴边标题留出 20px 通道', () => {
    const orders = new Map<string, TradeLineEntry>()
    for (const [id, price] of [
      ['o1', 100.2],
      ['o2', 100.0],
      ['o3', 99.8],
    ] as const) {
      orders.set(id, fakeEntry(id, fakeLine(price, [ghost('tp'), ghost('sl')])))
    }
    const chart = makeChart([])
    arrangeLines(chart, orders, new Map())
    for (const entry of orders.values()) {
      expect(entry.line.options().ghosts.every((g) => g.always === false)).toBe(true)
      expect(entry.line.options().tagOffset).toBe(20)
    }
  })

  it('仅有 2 条线时保持常驻 TP/SL 把手不变，不增加多余偏移', () => {
    const orders = new Map<string, TradeLineEntry>()
    orders.set('o1', fakeEntry('o1', fakeLine(100.2, [ghost('tp'), ghost('sl')])))
    orders.set('o2', fakeEntry('o2', fakeLine(100.0, [ghost('tp'), ghost('sl')])))
    arrangeLines(makeChart([]), orders, new Map())
    for (const entry of orders.values()) {
      expect(entry.line.options().ghosts.every((g) => g.always === true)).toBe(true)
      expect(entry.line.options().tagOffset).toBe(0)
    }
  })

  it('右侧默认列会压住可见 K 线时，整列向左平移避开 K 线', () => {
    // 索引 70..95 的 K 线正好落在默认右侧标签列内（x ≈ 560..760，价格 98..102）
    const bars: Bar[] = Array.from({ length: 100 }, (_, i) => ({
      time: i * 60_000,
      open: i >= 70 ? 99 : 92,
      high: i >= 70 ? 102 : 93,
      low: i >= 70 ? 98 : 91,
      close: i >= 70 ? 101 : 92,
      volume: 10,
    }))
    const orders = new Map<string, TradeLineEntry>()
    orders.set('o1', fakeEntry('o1', fakeLine(100)))
    orders.set('o2', fakeEntry('o2', fakeLine(100.1)))
    orders.set('o3', fakeEntry('o3', fakeLine(99.9)))
    arrangeLines(makeChart(bars), orders, new Map())
    const offsets = [...orders.values()].map((e) => e.line.options().tagOffset)
    expect(new Set(offsets).size).toBe(1) // 整列保持对齐，不左右散落
    expect(offsets[0]).toBeGreaterThan(20) // 向左挪开 K 线区间
  })
})
