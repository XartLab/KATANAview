import { describe, expect, it } from 'vitest'
import { validateShadowEnvelope } from './verify-alternative-data.mjs'
import { buildOpenCliArgv, fetchOpenCliEnvelope, normalizeOpenCliPayload, runOpenCli } from './opencli-alternative-data.mjs'

const config = { source: 'sinafinance', tosUrl: 'https://example.invalid/sinafinance-tos' }
const validPayload = {
  sourceMode: 'OFFLINE PROVIDER',
  provider: 'OpenCLI sinafinance',
  dataset: 'sinafinance.news',
  asOf: '2026-09-01T12:00:00.000Z',
  observedAt: '2026-09-01T12:00:03.000Z',
  sequence: [101, 102],
  cursor: 'sinafinance:cursor:102',
  freshnessSec: 3,
  license: { tosUrl: config.tosUrl, accepted: true },
  observations: [
    {
      id: 'news-101', instrumentRef: { venue: 'SINA', symbol: 'AAPL' }, eventTime: '2026-09-01T11:00:00.000Z', availableTime: '2026-09-01T11:00:01.000Z', effectiveTime: '2026-09-01T11:00:01.000Z', asOf: '2026-09-01T12:00:00.000Z', observedAt: '2026-09-01T12:00:02.000Z', sequence: 101, cursor: 'sinafinance:101', freshnessSec: 2, category: 'market', direction: 'neutral', impact: 0, revision: 0, withdrawal: false, content: 'A market event',
    },
    {
      id: 'news-102', instrumentRef: { venue: 'SINA', symbol: 'AAPL' }, eventTime: '2026-09-01T11:30:00.000Z', availableTime: '2026-09-01T11:30:01.000Z', effectiveTime: '2026-09-01T11:30:01.000Z', asOf: '2026-09-01T12:00:00.000Z', observedAt: '2026-09-01T12:00:03.000Z', sequence: 102, cursor: 'sinafinance:102', freshnessSec: 3, category: 'market', direction: 'bullish', impact: 0.5, revision: 0, withdrawal: false, content: 'A positive market event',
    },
  ],
  candles: [
    { time: 1788264000, open: 100, high: 105, low: 99, close: 104, volume: 10 },
    { time: 1788267600, open: 104, high: 106, low: 103, close: 105, volume: 12 },
  ],
}


describe('OpenCLI read-only alternative-data bridge', () => {
  it('builds only allowlisted argv and never interpolates option text', () => {
    expect(buildOpenCliArgv('news', { limit: 5, type: 3 })).toEqual(['sinafinance', 'news', '--limit', '5', '--type', '3', '--format', 'json'])
    expect(buildOpenCliArgv('klines', { symbol: 'BTCUSDT', interval: '1h', limit: 10 })).toEqual(['binance', 'klines', 'BTCUSDT', '--interval', '1h', '--limit', '10', '--format', 'json'])
    expect(() => buildOpenCliArgv('browser', {})).toThrow('not allowed')
    expect(() => buildOpenCliArgv('klines', { symbol: 'BTCUSDT; whoami' })).toThrow('invalid')
    expect(() => buildOpenCliArgv('news', { limit: 51 })).toThrow('exceeds')
  })

  it('normalizes explicit metadata to the shadow envelope and keeps provenance', () => {
    const envelope = normalizeOpenCliPayload(validPayload, config)
    expect(envelope).toMatchObject({ schemaVersion: 'alternative-data.provider-envelope.v1', sourceMode: 'OFFLINE PROVIDER', provider: 'OpenCLI sinafinance', cursor: 'sinafinance:cursor:102', sequence: [101, 102] })
    expect(envelope.observations[0]).toMatchObject({ schemaVersion: 'alternative-data.event-observation.v1', observedAt: '2026-09-01T12:00:02.000Z', sequence: 101, cursor: 'sinafinance:101', freshnessSec: 2 })
    expect(envelope.candles[0]).toEqual({ time: 1788264000, open: 100, high: 105, low: 99, close: 104, volume: 10 })
    expect(validateShadowEnvelope(envelope)).toBe(envelope)
  })
  it('accepts strict observation-only news envelopes without inventing candles', () => {
    const envelope = normalizeOpenCliPayload({ ...validPayload, candles: undefined }, config)
    expect(envelope.observations).toHaveLength(2)
    expect(envelope.candles).toEqual([])
    expect(validateShadowEnvelope(envelope)).toBe(envelope)
  })

  it('validates Binance kline-only payloads without inventing observations', () => {
    const envelope = normalizeOpenCliPayload({ ...validPayload, observations: undefined, sequence: [201, 202], klines: validPayload.candles }, config)
    expect(envelope.observations).toEqual([])
    expect(envelope.candles).toHaveLength(2)
    expect(validateShadowEnvelope(envelope)).toBe(envelope)
  })

  it.each([
    ['missing cursor', { ...validPayload, cursor: '' }, 'cursor is required'],
    ['missing sequence', { ...validPayload, sequence: undefined }, 'sequence must be an array'],
    ['fixture source', { ...validPayload, sourceMode: 'FIXTURE PLAYBACK' }, 'refuses fixture'],
    ['live source', { ...validPayload, sourceMode: 'LIVE' }, 'refuses fixture or LIVE'],
    ['bad event time', { ...validPayload, observations: [{ ...validPayload.observations[0], eventTime: '2026-09-01 11:00:00' }, validPayload.observations[1]] }, 'UTC timestamp'],
    ['bad OHLC', { ...validPayload, candles: [{ ...validPayload.candles[0], high: 98 }, validPayload.candles[1]] }, 'OHLC invariant'],
    ['observation clock precedes availability', { ...validPayload, observations: [{ ...validPayload.observations[0], observedAt: '2026-09-01T10:59:59.000Z' }, validPayload.observations[1]] }, 'must not precede availableTime'],
    ['missing entity', { ...validPayload, observations: [{ ...validPayload.observations[0], instrumentRef: undefined }, validPayload.observations[1]] }, 'instrumentRef is required'],
    ['missing license', { ...validPayload, license: undefined }, 'license/ToS'],
  ])('rejects %s without synthesizing metadata', (_name, payload, message) => {
    expect(() => normalizeOpenCliPayload(payload, config)).toThrow(message)
  })
  it('classifies invalid JSON and missing executables as graceful non-live failures', async () => {
    const invalidJson = await runOpenCli(process.execPath, ['-e', 'process.stdout.write("not-json")'])
    expect(invalidJson).toMatchObject({ status: 'fail', reason: 'OpenCLI returned invalid JSON' })
    const unavailable = await runOpenCli('opencli-does-not-exist', [])
    expect(unavailable).toMatchObject({ status: 'unavailable' })
    const unconfigured = await fetchOpenCliEnvelope({ env: {} })
    expect(unconfigured).toMatchObject({ status: 'unavailable', reason: 'OPENCLI_BIN is not configured' })
  })

  it('does not call OpenCLI unless bin, source, and accepted ToS are configured', async () => {
    const result = await fetchOpenCliEnvelope({ env: { OPENCLI_BIN: process.execPath, OPENCLI_SOURCE: 'sinafinance', OPENCLI_TOS_URL: 'https://example.invalid/tos', OPENCLI_TOS_ACCEPTED: '0' } })
    expect(result).toMatchObject({ status: 'unavailable', reason: 'OPENCLI_TOS_ACCEPTED=1 is required' })
  })
})
