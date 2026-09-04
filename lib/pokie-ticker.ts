import { ALL_QUOTES, generateCandles, type Candle, type NewsItem, type Timeframe } from './market-data'
import { newsSentiment, type Sentiment } from './terminal-data'

const FIXTURE_SYMBOLS: Record<string, true> = Object.fromEntries(
  ALL_QUOTES.map((quote) => [quote.symbol.toUpperCase(), true]),
) as Record<string, true>

export function isPokieTickerFixtureSymbol(symbol: string): boolean {
  return FIXTURE_SYMBOLS[symbol.trim().toUpperCase()] === true
}

export const POKIE_TICKER_ALL = '全部' as const

export const POKIE_TICKER_CATEGORIES = [
  POKIE_TICKER_ALL,
  '宏观',
  '科技',
  '财报',
  '能源',
  '外汇',
  '汽车',
  '加密',
  'A股',
  '数据',
  '商品',
  '港股',
  '其他',
] as const

export type PokieTickerCategory = (typeof POKIE_TICKER_CATEGORIES)[number]
export type PokieTickerImpact = 'positive' | 'negative' | 'neutral'

export type PokieTickerEvent = {
  id: string
  symbol: string
  headline: string
  source: string
  time: string
  category: PokieTickerCategory
  sentiment: Sentiment
  impact: PokieTickerImpact
  /** Fixture-only ordinal mapping. This is not a real event date. */
  candleIndex?: number
  price?: number
  priceRange: { low: number; high: number } | null
  priceChangePct: number | null
  provenance: 'FIXTURE_SEQUENCE_MAPPING'
}

export function normalizePokieTickerCategory(tag: string): PokieTickerCategory {
  const value = tag.trim()
  return (POKIE_TICKER_CATEGORIES as readonly string[]).includes(value) && value !== POKIE_TICKER_ALL
    ? (value as PokieTickerCategory)
    : '其他'
}

export function filterPokieTickerEvents(
  events: PokieTickerEvent[],
  category: string,
): PokieTickerEvent[] {
  const normalized = category.trim()
  if (!normalized || normalized === POKIE_TICKER_ALL) return events
  if (!(POKIE_TICKER_CATEGORIES as readonly string[]).includes(normalized)) return events
  return events.filter((event) => event.category === normalized)
}

function impactFor(sentiment: Sentiment): PokieTickerImpact {
  if (sentiment === 'bullish') return 'positive'
  if (sentiment === 'bearish') return 'negative'
  return 'neutral'
}

function rangeFor(candles: Candle[], index: number): { low: number; high: number } | null {
  const window = candles.slice(Math.max(0, index - 2), index + 1)
  if (window.length === 0) return null
  return {
    low: Math.min(...window.map((candle) => candle.low)),
    high: Math.max(...window.map((candle) => candle.high)),
  }
}

/**
 * Derives fixture events from the host's existing candles and news list.
 * NewsItem has no trustworthy date, so the ordinal mapping is deliberately
 * exposed as provenance instead of presenting a fabricated calendar date.
 */
export function buildPokieTickerEvents(
  symbol: string,
  candles: Candle[],
  news: NewsItem[],
): PokieTickerEvent[] {
  const normalizedSymbol = symbol.trim().toUpperCase()
  if (!normalizedSymbol || candles.length === 0 || news.length === 0) return []

  const seenIds = new Map<string, number>()
  return news.map((item, newsIndex) => {
    const candleIndex = Math.min(
      candles.length - 1,
      Math.round((newsIndex / Math.max(news.length - 1, 1)) * (candles.length - 1)),
    )
    const candle = candles[candleIndex]
    const previous = candleIndex > 0 ? candles[Math.max(0, candleIndex - 3)] : null
    const sentiment = newsSentiment(item.headline)
    const baseId = `${normalizedSymbol}-${item.id}`
    const occurrence = seenIds.get(baseId) ?? 0
    seenIds.set(baseId, occurrence + 1)
    const priceChangePct = previous?.close
      ? ((candle.close - previous.close) / previous.close) * 100
      : null

    return {
      id: occurrence === 0 ? baseId : `${baseId}-${occurrence}`,
      symbol: normalizedSymbol,
      headline: item.headline,
      source: item.source,
      time: item.time,
      category: normalizePokieTickerCategory(item.tag),
      sentiment,
      impact: impactFor(sentiment),
      candleIndex,
      price: candle.close,
      priceRange: rangeFor(candles, candleIndex),
      priceChangePct,
      provenance: 'FIXTURE_SEQUENCE_MAPPING',
    }
  })
}

export function buildPokieTickerFixture(
  symbol: string,
  timeframe: Timeframe,
  endPrice: number,
  news: NewsItem[],
): { candles: Candle[]; events: PokieTickerEvent[] } {
  const normalizedSymbol = symbol.trim().toUpperCase()
  if (!Number.isFinite(endPrice) || !isPokieTickerFixtureSymbol(normalizedSymbol)) {
    return { candles: [], events: [] }
  }
  const candles = generateCandles(normalizedSymbol, timeframe, endPrice)
  return { candles, events: buildPokieTickerEvents(normalizedSymbol, candles, news) }
}
