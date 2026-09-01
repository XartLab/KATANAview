import type { IndexQuote, Quote } from './market-data'
import { computeBreadth, pctChange, type BreadthStats } from './market-breadth'

export type MarketOverview = BreadthStats & {
  limitUpRatio: number
  limitDownRatio: number
}

export type BreadthBucket = {
  label: string
  min: number
  max: number
  count: number
  ratio: number
}

export type MarketScanRow = {
  symbol: string
  name: string
  changePct: number
  volume: number
}

export type IndexStripItem = IndexQuote & {
  series: readonly number[]
}

export function buildMarketOverview(quotes: readonly Quote[]): MarketOverview {
  const breadth = computeBreadth(quotes as Quote[])
  return {
    ...breadth,
    limitUpRatio: breadth.total ? +(breadth.limitUp / breadth.total * 100).toFixed(2) : 0,
    limitDownRatio: breadth.total ? +(breadth.limitDown / breadth.total * 100).toFixed(2) : 0,
  }
}

const BUCKETS: readonly Omit<BreadthBucket, 'count' | 'ratio'>[] = [
  { label: '涨停', min: 9.9, max: Number.POSITIVE_INFINITY },
  { label: '≥7%', min: 7, max: 9.9 },
  { label: '5~7%', min: 5, max: 7 },
  { label: '3~5%', min: 3, max: 5 },
  { label: '0~3%', min: 0.001, max: 3 },
  { label: '平盘', min: -0.001, max: 0.001 },
  { label: '0~-3%', min: -3, max: -0.001 },
  { label: '-3~-5%', min: -5, max: -3 },
  { label: '-5~-7%', min: -7, max: -5 },
  { label: '≤-7%', min: Number.NEGATIVE_INFINITY, max: -7 },
]

export function buildBreadthBuckets(quotes: readonly Quote[]): BreadthBucket[] {
  const counts = BUCKETS.map((bucket) => ({ ...bucket, count: 0, ratio: 0 }))
  for (const quote of quotes) {
    const pct = pctChange(quote)
    const bucket = counts.find((candidate) => pct >= candidate.min && pct < candidate.max)
    if (bucket) bucket.count += 1
  }
  return counts.map((bucket) => ({
    ...bucket,
    ratio: quotes.length ? +(bucket.count / quotes.length * 100).toFixed(1) : 0,
  }))
}

export function buildMarketScan(quotes: readonly Quote[], direction: 'up' | 'down'): MarketScanRow[] {
  return quotes
    .map((quote) => ({ symbol: quote.symbol, name: quote.name, changePct: pctChange(quote), volume: quote.volume }))
    .filter((row) => direction === 'up' ? row.changePct > 0 : row.changePct < 0)
    .sort((a, b) => direction === 'up' ? b.changePct - a.changePct : a.changePct - b.changePct)
}

export function buildIndexStrip(indices: readonly IndexQuote[], seriesBySymbol: ReadonlyMap<string, readonly number[]>): IndexStripItem[] {
  return indices.map((index) => ({ ...index, series: seriesBySymbol.get(index.symbol) ?? [] }))
}
