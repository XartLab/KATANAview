import { describe, expect, it } from 'vitest'
import { analyzeNews, NEWS_ANALYSIS_FIXTURE } from './news-analysis'

describe('news analysis', () => {
  it('returns all five PokieTicker capabilities with provenance', () => {
    const result = analyzeNews('BTC-USDT', '1D')
    expect(result.provenance.sourceMode).toBe('FIXTURE PLAYBACK')
    expect(result.events.length).toBeGreaterThan(0)
    expect(result.events[0]).toHaveProperty('impact')
    expect(result.rangeExplanation).toHaveProperty('drivers')
    expect(result.similarEvents.length).toBeGreaterThan(0)
    expect(result.forecast.method).toContain('deterministic')
  })

  it('classifies bearish and bullish headlines deterministically', () => {
    const result = analyzeNews('BTC-USDT', '1D')
    const impacts = result.events.map((event) => event.impact.direction)
    expect(impacts).toContain('bullish')
    expect(impacts).toContain('bearish')
  })
  it('exposes explicit news fields, supports 1Y markers, and bounds forecast probability', () => {
    const result = analyzeNews('BTC-USDT', '1Y')
    expect(result.timeframe).toBe('1Y')
    expect(result.events[0]).toMatchObject({
      category: expect.any(String),
      headline: expect.any(String),
      source: expect.any(String),
      time: expect.any(String),
    })
    for (const event of result.events) {
      expect(event.candleIndex).toBeGreaterThanOrEqual(0)
      expect(event.candleIndex).toBeLessThan(156)
    }
    expect(result.forecast.probability).toBeGreaterThanOrEqual(0)
    expect(result.forecast.probability).toBeLessThanOrEqual(1)
  })

  it('ships a non-empty replaceable fixture provider', () => {
    expect(NEWS_ANALYSIS_FIXTURE.length).toBeGreaterThan(0)
  })
})
