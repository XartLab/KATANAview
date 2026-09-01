const endpoint = process.env.ALTERNATIVE_DATA_SHADOW_URL

const result = (status, details = {}) => ({ status, writes: false, sourceMode: status === 'unavailable' ? 'UNAVAILABLE' : 'LIVE SHADOW', ...details })
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const utcMs = (value) => typeof value === 'string' && /Z$/.test(value) ? Date.parse(value) : Number.NaN
const requiredString = (value, label) => {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} is required`)
}

export function validateShadowEnvelope(payload) {
  if (!isRecord(payload)) throw new Error('shadow envelope must be an object')
  if (payload.sourceMode === 'FIXTURE PLAYBACK') throw new Error('sourceMode FIXTURE PLAYBACK is not allowed')
  requiredString(payload.sourceMode, 'sourceMode')
  requiredString(payload.observedAt, 'observedAt')
  if (!Number.isFinite(utcMs(payload.observedAt))) throw new Error('observedAt must be a UTC timestamp ending in Z')
  requiredString(payload.provider, 'provider')
  requiredString(payload.dataset, 'dataset')
  if (!Number.isFinite(payload.freshnessSec) || payload.freshnessSec < 0) throw new Error('freshnessSec must be a non-negative finite number')
  const sequence = Array.isArray(payload.sequence) ? payload.sequence : [payload.sequence]
  if (sequence.length === 0 || sequence.some((value) => !Number.isInteger(value) || value < 0)) throw new Error('sequence must contain non-negative integers')
  for (let index = 1; index < sequence.length; index += 1) if (sequence[index] <= sequence[index - 1]) throw new Error('sequence must be strictly increasing')

  const observations = payload.observations
  if (observations !== undefined) {
    if (!Array.isArray(observations)) throw new Error('observations must be an array')
    const instrumentKey = (value) => {
      if (!isRecord(value) || typeof value.venue !== 'string' || typeof value.symbol !== 'string' || !value.venue || !value.symbol) throw new Error('observation instrumentRef is invalid')
      return `${value.venue}:${value.symbol}`
    }
    let expectedInstrument
    for (const observation of observations) {
      if (!isRecord(observation)) throw new Error('observation must be an object')
      const key = instrumentKey(observation.instrumentRef)
      expectedInstrument ??= key
      if (key !== expectedInstrument) throw new Error('observation instrumentRef must be consistent')
      for (const field of ['eventTime', 'availableTime', 'effectiveTime', 'asOf']) {
        if (!Number.isFinite(utcMs(observation[field]))) throw new Error(`observation ${field} must be a UTC timestamp ending in Z`)
      }
      const event = utcMs(observation.eventTime)
      if (event > utcMs(observation.availableTime) || event > utcMs(observation.effectiveTime) || event > utcMs(observation.asOf)) throw new Error('observation eventTime must not be later than availableTime, effectiveTime, or asOf')
    }
  }

  if (payload.candles !== undefined) {
    if (!Array.isArray(payload.candles)) throw new Error('candles must be an array')
    for (const candle of payload.candles) {
      if (!isRecord(candle)) throw new Error('candle must be an object')
      const values = ['open', 'high', 'low', 'close'].map((field) => candle[field])
      if (values.some((value) => typeof value !== 'number' || !Number.isFinite(value))) throw new Error('candle OHLC values must be finite numbers')
      const [open, high, low, close] = values
      if (high < Math.max(open, close, low) || low > Math.min(open, close, high) || high < low) throw new Error('candle violates OHLC invariant')
    }
  }
  return payload
}

export async function verifyShadowEndpoint(url, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(url, { headers: { Accept: 'application/json' } })
    if (!response.ok) return result('unavailable', { reason: `source returned HTTP ${response.status}`, source: url })
    let payload
    try { payload = await response.json() } catch { return result('fail', { reason: 'source returned invalid JSON', source: url }) }
    try { validateShadowEnvelope(payload) } catch (error) { return result('fail', { reason: error instanceof Error ? error.message : String(error), source: url }) }
    return result('pass', { source: url, provider: payload.provider, dataset: payload.dataset, observedAt: payload.observedAt, sequence: payload.sequence, freshnessSec: payload.freshnessSec, observationCount: payload.observations?.length ?? 0, candleCount: payload.candles?.length ?? 0 })
  } catch (error) {
    return result('unavailable', { reason: error instanceof Error ? error.message : String(error), source: url })
  }
}

if (import.meta.url.endsWith('/scripts/verify-alternative-data.mjs')) {
  if (!endpoint) {
    console.log(JSON.stringify(result('unavailable', { reason: 'ALTERNATIVE_DATA_SHADOW_URL is not configured; credentials or source permission are required for production verification' })))
  } else {
    const output = await verifyShadowEndpoint(endpoint)
    console.log(JSON.stringify(output))
    if (output.status === 'fail') process.exitCode = 2
  }
}
