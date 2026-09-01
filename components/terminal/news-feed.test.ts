import { describe, expect, it } from 'vitest'
import { eventDirectionLabel, newsMarkerLeftPercent, newsMarkerStyle, type NewsAnalysisEvent } from './news-feed'
import { alignedMarkerCandleIndex, selectChartCandles } from './price-chart'

describe('news analysis impact direction', () => {
  it.each([
    ['bullish', '看多'],
    ['bearish', '看空'],
    ['neutral', '中性'],
  ] as const)('maps %s to the correct user-facing label', (direction, label) => {
    expect(eventDirectionLabel(direction)).toBe(label)
  })

  it('keeps the backend lowercase direction contract', () => {
    const event: NewsAnalysisEvent = {
      id: 'event-1',
      title: '通胀数据公布',
      impact: { direction: 'bearish', score: 0.8, rationale: '利率预期上行' },
      candleIndex: 12,
    }
    expect(event.impact.direction).toBe('bearish')
    expect(eventDirectionLabel(event.impact.direction)).toBe('看空')
  })
})

describe('K线新闻 marker alignment', () => {
  it('maps candle indexes to bounded percentages', () => {
    expect(newsMarkerLeftPercent(0, 156)).toBe(0)
    expect(newsMarkerLeftPercent(155, 156)).toBe(100)
    expect(newsMarkerLeftPercent(80, 156)).toBeCloseTo(51.61, 2)
  })

  it('clamps backend indexes outside the visible candle range', () => {
    expect(newsMarkerLeftPercent(-2, 156)).toBe(0)
    expect(newsMarkerLeftPercent(200, 156)).toBe(100)
  })

  it('returns a style consumed by the chart marker renderer', () => {
    const style = newsMarkerStyle({ candleIndex: 78 }, 156)
    expect(style.top).toBe('8px')
    expect(Number.parseFloat(style.left)).toBeCloseTo(50.3226, 3)
  })
})

describe('alternative data bar-time alignment', () => {
  it('uses the nearest rendered candle for a UTC bar time', () => {
    const candles = [
      { time: 100, open: 1, high: 2, low: 0, close: 1, volume: 1 },
      { time: 120, open: 1, high: 2, low: 0, close: 1, volume: 1 },
      { time: 140, open: 1, high: 2, low: 0, close: 1, volume: 1 },
    ]
    expect(alignedMarkerCandleIndex(120, candles)).toBe(1)
    expect(alignedMarkerCandleIndex(131, candles)).toBe(2)
    const sliceCandles = [{ time: 120, open: 1, high: 2, low: 0, close: 1.5, volume: 1 }]
    expect(selectChartCandles(sliceCandles, [{ time: 999, open: 0, high: 0, low: 0, close: 0, volume: 0 }])).toEqual(sliceCandles)
  })
})