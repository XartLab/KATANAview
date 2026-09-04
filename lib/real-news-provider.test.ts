import { describe, expect, it } from 'vitest'
import type { SlicePlan } from '@/types/alternative-data'
import {
  asAlternativeDataProvider,
  fetchConfiguredNewsProvider,
  parseRssItems,
  readNewsProviderConfig,
} from './real-news-provider'

const plan: SlicePlan = {
  instrumentRef: { venue: 'BINANCE', symbol: 'BTC-USDT', assetClass: 'crypto-perpetual' },
  timeframe: '1D',
  asOf: '2026-09-01T12:00:00.000Z',
  horizons: ['T+1'],
  maxObservations: 20,
}

const rssEnv = {
  ALTERNATIVE_DATA_NEWS_PROVIDER: 'rss',
  NEWS_RSS_URL: 'https://rss.sina.com.cn/news/marquee/ddt.xml',
  NEWS_RSS_TOS_URL: 'https://example.invalid/terms',
  NEWS_RSS_TOS_ACCEPTED: '1',
  NEWS_RSS_INSTRUMENT_VENUE: 'BINANCE',
  NEWS_RSS_INSTRUMENT_SYMBOL: 'BTC-USDT',
  NEWS_RSS_INSTRUMENT_MATCH: 'BTC-USDT',
  NEWS_RSS_INSTRUMENT_ASSET_CLASS: 'crypto-perpetual',
}
const rssXml = `<?xml version="1.0"?>
<rss><channel>
  <item><guid>btc-2</guid><title><![CDATA[BTC-USDT rises on demand]]></title><description>Market update</description><pubDate>Tue, 01 Sep 2026 11:30:00 GMT</pubDate><link>https://example.invalid/btc-2</link></item>
  <item><guid>other-1</guid><title>ETH update</title><description>Not mapped to this instrument</description><pubDate>Tue, 01 Sep 2026 11:20:00 GMT</pubDate></item>
</channel></rss>`

describe('strict real news provider seam', () => {
  it('keeps fixture as the default and does not call the network', async () => {
    let calls = 0
    const result = await fetchConfiguredNewsProvider(plan, {
      fetchImpl: async () => { calls += 1; throw new Error('network must not be called in fixture mode') },
    })
    expect(result).toMatchObject({ status: 'pass', envelope: { sourceMode: 'FIXTURE PLAYBACK', provider: 'INITIAL_NEWS fixture provider', dataset: 'initial-news' } })
    expect(calls).toBe(0)
    expect(asAlternativeDataProvider(result)).toHaveLength(8)
  })
  it('requires an exact allowlisted URL, accepted ToS, and explicit instrument mapping', () => {
    expect(readNewsProviderConfig({ ALTERNATIVE_DATA_NEWS_PROVIDER: 'rss' })).toMatchObject({ status: 'unavailable', sourceMode: 'UNAVAILABLE' })
    expect(readNewsProviderConfig({ ...rssEnv, NEWS_RSS_URL: 'https://evil.invalid/feed.xml' })).toMatchObject({ reason: expect.stringContaining('allowlist') })
    expect(readNewsProviderConfig({ ...rssEnv, NEWS_RSS_TOS_ACCEPTED: '0' })).toMatchObject({ reason: expect.stringContaining('TOS_ACCEPTED') })
    expect(readNewsProviderConfig({ ...rssEnv, NEWS_RSS_INSTRUMENT_MATCH: '' })).toMatchObject({ reason: expect.stringContaining('INSTRUMENT_MATCH') })
    expect(readNewsProviderConfig(rssEnv)).toMatchObject({ mode: 'rss', instrumentRef: plan.instrumentRef, selector: 'BTC-USDT' })
  })

  it('parses RSS item clocks and rejects unsafe XML declarations', () => {
    const items = parseRssItems(rssXml)
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ id: 'btc-2', title: 'BTC-USDT rises on demand', eventTime: '2026-09-01T11:30:00.000Z' })
    expect(() => parseRssItems('<!DOCTYPE rss><rss/>')).toThrow('forbidden XML')
  })

  it('fetches only the allowlisted RSS URL and preserves provenance, mapping, cursor, sequence, and freshness', async () => {
    const requested: string[] = []
    const result = await fetchConfiguredNewsProvider(plan, {
      env: rssEnv,
      now: () => new Date('2026-09-01T12:00:00.000Z'),
      fetchImpl: async (url) => {
        requested.push(String(url))
        return new Response(rssXml, { status: 200, headers: { 'content-type': 'application/rss+xml' } })
      },
    })
    expect(result.status).toBe('pass')
    if (result.status !== 'pass') return
    expect(requested).toEqual([rssEnv.NEWS_RSS_URL])
    expect(result.envelope).toMatchObject({
      sourceMode: 'OFFLINE PROVIDER',
      provider: 'Sina Finance RSS',
      dataset: 'sinafinance.news.rss',
      sourceUri: rssEnv.NEWS_RSS_URL,
      observedAt: '2026-09-01T12:00:00.000Z',
      asOf: '2026-09-01T12:00:00.000Z',
      sequence: [1],
      cursor: 'btc-2',
      instrumentMapping: { mode: 'explicit-feed-config', instrumentRef: plan.instrumentRef, selector: 'BTC-USDT' },
      license: { tosUrl: rssEnv.NEWS_RSS_TOS_URL, accepted: true },
    })
    expect(result.envelope.observations[0]).toMatchObject({
      id: 'rss:btc-2',
      eventTime: '2026-09-01T11:30:00.000Z',
      availableTime: '2026-09-01T12:00:00.000Z',
      observedAt: '2026-09-01T12:00:00.000Z',
      sequence: 1,
      cursor: 'btc-2',
      freshnessSec: 1_800,
      instrumentRef: plan.instrumentRef,
      source: { provider: 'Sina Finance RSS', dataset: 'sinafinance.news.rss', uri: rssEnv.NEWS_RSS_URL },
    })
    expect(asAlternativeDataProvider(result)).toHaveLength(1)
  })

  it('reports network and mapping failures as UNAVAILABLE rather than making a LIVE claim', async () => {
    const failedHttp = await fetchConfiguredNewsProvider(plan, {
      env: rssEnv,
      fetchImpl: async () => new Response('upstream unavailable', { status: 503 }),
    })
    expect(failedHttp).toMatchObject({ status: 'unavailable', sourceMode: 'UNAVAILABLE', reason: 'RSS source returned HTTP 503' })

    const mismatchedPlan = { ...plan, instrumentRef: { venue: 'NASDAQ', symbol: 'AAPL' } }
    const mismatched = await fetchConfiguredNewsProvider(mismatchedPlan, { env: rssEnv, fetchImpl: async () => new Response(rssXml) })
    expect(mismatched).toMatchObject({ status: 'unavailable', sourceMode: 'UNAVAILABLE', reason: expect.stringContaining('mapping') })
  })
})
