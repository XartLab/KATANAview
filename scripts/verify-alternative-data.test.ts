import { describe, expect, it } from 'vitest'
import { validateShadowEnvelope, verifyShadowEndpoint } from './verify-alternative-data.mjs'

const valid = {
  sourceMode: 'LIVE', observedAt: '2026-09-01T12:00:00.000Z', sequence: [10, 11], freshnessSec: 3,
  provider: 'permitted-provider', dataset: 'news-and-bars',
  observations: [{ instrumentRef: { venue: 'NASDAQ', symbol: 'AAPL' }, eventTime: '2026-09-01T11:00:00.000Z', availableTime: '2026-09-01T11:01:00.000Z', effectiveTime: '2026-09-01T11:01:00.000Z', asOf: '2026-09-01T12:00:00.000Z' }],
  candles: [{ time: 1, open: 10, high: 12, low: 9, close: 11 }],
}
const response = (value: unknown, ok = true, status = 200): Response => ({ ok, status, json: async () => value }) as Response

describe('production shadow envelope', () => {
  it('accepts the vendor-neutral envelope and validates OHLC and event alignment', () => expect(validateShadowEnvelope(valid)).toBe(valid))
  it.each([
    ['missing provider', { ...valid, provider: '' }, 'provider is required'],
    ['negative freshness', { ...valid, freshnessSec: -1 }, 'freshnessSec must be a non-negative finite number'],
    ['non-monotonic sequence', { ...valid, sequence: [10, 10] }, 'sequence must be strictly increasing'],
    ['fixture source', { ...valid, sourceMode: 'FIXTURE PLAYBACK' }, 'FIXTURE PLAYBACK is not allowed'],
    ['bad event alignment', { ...valid, observations: [{ ...valid.observations[0], asOf: '2026-09-01T10:00:00.000Z' }] }, 'eventTime must not be later'],
    ['bad OHLC', { ...valid, candles: [{ ...valid.candles[0], high: 8 }] }, 'violates OHLC invariant'],
  ])('rejects %s', (_name, payload, message) => expect(() => validateShadowEnvelope(payload)).toThrow(message))

  it('classifies HTTP and JSON failures separately', async () => {
    expect(await verifyShadowEndpoint('https://source.invalid', async () => response({}, false, 503))).toMatchObject({ status: 'unavailable', writes: false })
    expect(await verifyShadowEndpoint('https://source.invalid', async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json') } }) as unknown as Response)).toMatchObject({ status: 'fail', writes: false, reason: 'source returned invalid JSON' })
    expect(await verifyShadowEndpoint('https://source.invalid', async () => response(valid))).toMatchObject({ status: 'pass', writes: false, observationCount: 1, candleCount: 1 })
  })
})
