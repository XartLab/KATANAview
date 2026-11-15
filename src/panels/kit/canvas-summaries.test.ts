// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { chartSummary } from '../chart/chart-summary'
import type { LegendValues } from '../chart/LiveChart'
import { domSummary } from '../dom/dom-summary'
import { heatmapSummary } from '../heatmap/heatmap-summary'
import type { HeatmapStatus } from '../heatmap/heatmap-view'
import { tapeSummary } from '../tape/tape-summary'

// 画布面板的读屏摘要（#474）：现价、最优买卖价、最大挂单价位、最近成交都得写进文字；没连上读「未连接」，不放样本数。

beforeAll(() => activateLocale('zh-CN'))
afterAll(() => activateLocale('zh-CN'))

const bar: LegendValues = {
  bar: { time: 0, open: 100, high: 112.5, low: 98.25, close: 105.5, volume: 25_000 },
  barTime: { date: '周二 2026-10-06', clock: '14:35' },
  previousClose: 100,
  dayClose: null,
  precision: 2,
  studies: [],
  compares: {},
  latest: true,
}

describe('图表摘要', () => {
  it('写品种、周期、最新一根的开高低收、涨跌与现价', () => {
    const text = chartSummary('BTCUSDT.P', '1m', bar, true)
    expect(text).toContain('BTCUSDT.P 1m')
    expect(text).toContain('开 100.00，高 112.50，低 98.25，收 105.50')
    expect(text).toContain('涨跌 +5.50 (+5.50%)')
    expect(text).toContain('现价 105.50')
  })

  it('没连接读「未连接」，不写数', () => {
    expect(chartSummary('BTCUSDT.P', '1m', null, false)).toContain('未连接')
    expect(chartSummary('BTCUSDT.P', '1m', bar, false)).not.toContain('105.50')
  })
})

describe('市场深度摘要', () => {
  const ready = {
    ready: true,
    live: true,
    summary: { bid: [99.5, 2.5] as [number, number], ask: [100, 12_000] as [number, number] },
  }

  it('写买一卖一的价与量、价差、现价', () => {
    const text = domSummary(ready, 99.8, 2)
    expect(text).toContain('买一 99.50，量 2.50')
    expect(text).toContain('卖一 100.00，量 12.0K')
    expect(text).toContain('价差 0.50')
    expect(text).toContain('现价 99.80')
  })

  it('同品种的告警与水平线写进摘要：告警写「告警」，水平线写它的文字，没有文字写「水平线」（#741）', () => {
    const text = domSummary(ready, 99.8, 2, null, [
      { price: 101, kind: 'alert', text: null, color: null },
      { price: 99, kind: 'drawing', text: '支撑', color: '#2962ff' },
      { price: 98, kind: 'drawing', text: null, color: '#2962ff' },
    ])
    expect(text).toContain('价位：告警 101.00, 支撑 99.00, 水平线 98.00')
    expect(domSummary(ready, 99.8, 2)).not.toContain('价位')
  })

  it('没连上读未连接', () => {
    expect(domSummary({ ...ready, live: false }, 99.8, 2)).toContain('未连接')
    expect(domSummary({ ready: false, live: true, summary: null }, null, 2)).toContain('等订单簿')
  })
})

describe('热力图摘要', () => {
  const status: HeatmapStatus = {
    ready: true,
    live: true,
    following: true,
    span: 0,
    pxPerLevel: 0,
    history: 'ready',
    gpuError: null,
    summary: { price: 99.5, amount: 40, side: 'bid' },
  }

  it('先说明是挂单热度不是成交，再给最大挂单价位与现价', () => {
    const text = heatmapSummary(status, 99.8, 2)
    expect(text).toContain('挂单的热度，不是成交')
    expect(text).toContain('最大挂单在 99.50（买单），量 40.00')
    expect(text).toContain('现价 99.80')
  })

  it('没连上读未连接', () => {
    expect(heatmapSummary({ ...status, live: false }, 99.8, 2)).toContain('未连接')
  })
})

describe('成交带摘要', () => {
  it('写现价与最近几笔，最新的在前', () => {
    const text = tapeSummary(
      [
        { time: 2000, side: 'buy', price: 100.5, amount: 1.5 },
        { time: 1000, side: 'sell', price: 100.25, amount: 0.5 },
      ],
      2,
    )
    expect(text).toContain('现价 100.50')
    expect(text).toContain('最近 2 笔')
    expect(text.indexOf('100.50')).toBeLessThan(text.indexOf('100.25'))
    expect(text).toContain('买')
    expect(text).toContain('卖')
  })

  it('还没有成交就这么说', () => {
    expect(tapeSummary([], 2)).toBe('还没有成交')
  })
})

describe('英文界面', () => {
  it('摘要跟着界面语言，标点也换', async () => {
    await activateLocale('en')
    try {
      const text = domSummary({ ready: true, live: true, summary: { bid: [99.5, 2.5], ask: [100, 3] } }, 99.8, 2)
      expect(text).toContain('Best bid 99.50, size 2.50; Best ask 100.00, size 3.00')
      expect(text).toContain('Last price 99.80')
      expect(text).not.toMatch(/[\u4e00-\u9fff]/)
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
