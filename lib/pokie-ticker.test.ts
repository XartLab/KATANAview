import { describe, expect, it } from 'vitest'
import {
  buildPokieTickerEvents,
  buildPokieTickerFixture,
  filterPokieTickerEvents,
  normalizePokieTickerCategory,
  isPokieTickerFixtureSymbol,
  POKIE_TICKER_ALL,
  type PokieTickerEvent,
} from './pokie-ticker'
import type { Candle, NewsItem } from './market-data'

const candles: Candle[] = [
  { time: 1, open: 98, high: 101, low: 97, close: 100, volume: 100 },
  { time: 2, open: 100, high: 104, low: 99, close: 103, volume: 110 },
  { time: 3, open: 103, high: 105, low: 101, close: 102, volume: 120 },
]

const news: NewsItem[] = [
  { id: 'one', headline: '业绩增长，营收超预期', source: '测试源', time: '09:00', tag: '财报' },
  { id: 'two', headline: '监管发出风险警告', source: '测试源', time: '08:00', tag: '未知分类' },
]

function event(overrides: Partial<PokieTickerEvent> = {}): PokieTickerEvent {
  return {
    id: 'AAPL-one',
    symbol: 'AAPL',
    headline: '测试事件',
    source: '测试源',
    time: '09:00',
    category: '财报',
    sentiment: 'bullish',
    impact: 'positive',
    candleIndex: 1,
    price: 103,
    priceRange: { low: 99, high: 104 },
    priceChangePct: 3,
    provenance: 'FIXTURE_SEQUENCE_MAPPING',
    ...overrides,
  }
}

describe('pokie-ticker event adapter', () => {
  it('maps fixture news to stable candle positions and price ranges', () => {
    const first = buildPokieTickerEvents('AAPL', candles, news)
    const second = buildPokieTickerEvents('AAPL', candles, news)

    expect(first).toEqual(second)
    expect(first[0]).toMatchObject({
      id: 'AAPL-one',
      category: '财报',
      sentiment: 'bullish',
      candleIndex: 0,
      price: 100,
      priceRange: { low: 97, high: 101 },
      priceChangePct: null,
      provenance: 'FIXTURE_SEQUENCE_MAPPING',
    })
    expect(first[1]).toMatchObject({
      category: '其他',
      sentiment: 'bearish',
      impact: 'negative',
      candleIndex: 2,
      price: 102,
    })
  })

  it('normalizes unknown category labels without losing the event', () => {
    expect(normalizePokieTickerCategory('未知分类')).toBe('其他')
    expect(normalizePokieTickerCategory('')).toBe('其他')
    expect(filterPokieTickerEvents([event()], '不存在的筛选')).toHaveLength(1)
  })

  it('protects fixture states for unknown symbols and duplicate news ids', () => {
    expect(isPokieTickerFixtureSymbol('aapl')).toBe(true)
    expect(isPokieTickerFixtureSymbol('UNKNOWN')).toBe(false)

    const duplicateNews = [
      news[0],
      { ...news[0], headline: '业绩增长后续说明' },
    ]
    const events = buildPokieTickerEvents('AAPL', candles, duplicateNews)
    expect(events.map((item) => item.id)).toEqual(['AAPL-one', 'AAPL-one-1'])
    expect(buildPokieTickerFixture('UNKNOWN', '1M', 100, news)).toEqual({ candles: [], events: [] })
    expect(buildPokieTickerFixture('AAPL', '1M', Number.NaN, news)).toEqual({ candles: [], events: [] })
  })

  it('filters known categories and treats all as a pass-through', () => {
    const events = [event(), event({ id: 'AAPL-two', category: '其他' })]
    expect(filterPokieTickerEvents(events, '财报')).toEqual([events[0]])
    expect(filterPokieTickerEvents(events, '其他')).toEqual([events[1]])
    expect(filterPokieTickerEvents(events, POKIE_TICKER_ALL)).toEqual(events)
  })

  it('returns an empty collection when no candle or news input exists', () => {
    expect(buildPokieTickerEvents('AAPL', [], news)).toEqual([])
    expect(buildPokieTickerEvents('AAPL', candles, [])).toEqual([])
    expect(buildPokieTickerEvents('', candles, news)).toEqual([])
  })
})
