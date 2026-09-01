import { execFile } from 'node:child_process'

export const OPENCLI_ALLOWED_COMMANDS = Object.freeze(['news', 'klines'])
export const OPENCLI_SCHEMA_VERSION = 'alternative-data.provider-envelope.v1'
export const EVENT_SCHEMA_VERSION = 'alternative-data.event-observation.v1'
export const DEFAULT_OPENCLI_TIMEOUT_MS = 8_000
export const DEFAULT_OPENCLI_MAX_OUTPUT_BYTES = 512_000

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/
const KLINE_INTERVALS = new Set(['1m', '5m', '15m', '1h', '4h', '1d', '1w', '1M'])
const NEWS_TYPES = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const finite = (value) => typeof value === 'number' && Number.isFinite(value)
const nonEmpty = (value) => typeof value === 'string' && value.trim() !== ''
const utc = (value, label) => {
  if (!nonEmpty(value) || !ISO_UTC.test(value) || !Number.isFinite(Date.parse(value))) throw new Error(`${label} must be a UTC timestamp ending in Z`)
  return new Date(Date.parse(value)).toISOString()
}
const integer = (value, label, min = 0) => {
  if (!Number.isInteger(value) || value < min) throw new Error(`${label} must be an integer >= ${min}`)
  return value
}

export function buildOpenCliArgv(command, options = {}) {
  if (!OPENCLI_ALLOWED_COMMANDS.includes(command)) throw new Error('OpenCLI command is not allowed')
  if (command === 'news') {
    const limit = integer(options.limit ?? 20, 'news limit', 1)
    if (limit > 50) throw new Error('news limit exceeds 50')
    const type = integer(options.type ?? 0, 'news type')
    if (!NEWS_TYPES.has(type)) throw new Error('news type is not allowed')
    return ['sinafinance', 'news', '--limit', String(limit), '--type', String(type), '--format', 'json']
  }
  const symbol = typeof options.symbol === 'string' ? options.symbol.trim().toUpperCase() : ''
  if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new Error('klines symbol is invalid')
  const interval = options.interval ?? '1d'
  if (!KLINE_INTERVALS.has(interval)) throw new Error('klines interval is not allowed')
  const limit = integer(options.limit ?? 10, 'klines limit', 1)
  if (limit > 1000) throw new Error('klines limit exceeds 1000')
  return ['binance', 'klines', symbol, '--interval', interval, '--limit', String(limit), '--format', 'json']
}

export function readOpenCliConfig(env = process.env) {
  const bin = typeof env.OPENCLI_BIN === 'string' ? env.OPENCLI_BIN.trim() : ''
  const tosUrl = typeof env.OPENCLI_TOS_URL === 'string' ? env.OPENCLI_TOS_URL.trim() : ''
  const accepted = env.OPENCLI_TOS_ACCEPTED === '1'
  const source = typeof env.OPENCLI_SOURCE === 'string' ? env.OPENCLI_SOURCE.trim() : ''
  const command = typeof env.OPENCLI_COMMAND === 'string' ? env.OPENCLI_COMMAND.trim() : 'news'
  if (!bin) return { status: 'unavailable', reason: 'OPENCLI_BIN is not configured' }
  if (!source) return { status: 'unavailable', reason: 'OPENCLI_SOURCE is not configured' }
  if (!/^https?:\/\//i.test(tosUrl)) return { status: 'unavailable', reason: 'OPENCLI_TOS_URL is not configured' }
  if (!accepted) return { status: 'unavailable', reason: 'OPENCLI_TOS_ACCEPTED=1 is required' }
  if (!OPENCLI_ALLOWED_COMMANDS.includes(command)) return { status: 'fail', reason: 'OPENCLI_COMMAND is not allowed' }
  return { status: 'ready', bin, source, tosUrl, accepted, command }
}

function metadata(payload, config) {
  if (!isRecord(payload)) throw new Error('OpenCLI JSON payload must be an object')
  if (payload.sourceMode === 'FIXTURE PLAYBACK' || payload.sourceMode === 'LIVE') throw new Error('OpenCLI bridge refuses fixture or LIVE sourceMode')
  const sourceMode = payload.sourceMode ?? 'OFFLINE PROVIDER'
  if (sourceMode !== 'OFFLINE PROVIDER' && sourceMode !== 'LIVE SHADOW') throw new Error('OpenCLI sourceMode must be OFFLINE PROVIDER or LIVE SHADOW')
  const provider = payload.provider ?? `OpenCLI ${config.source}`
  const dataset = payload.dataset
  if (!nonEmpty(provider) || !nonEmpty(dataset)) throw new Error('provider and dataset are required')
  const asOf = utc(payload.asOf, 'asOf')
  const observedAt = utc(payload.observedAt, 'observedAt')
  if (!finite(payload.freshnessSec) || payload.freshnessSec < 0) throw new Error('freshnessSec must be a non-negative finite number')
  if (!Array.isArray(payload.sequence) || payload.sequence.length === 0 || payload.sequence.some((value) => !Number.isInteger(value) || value < 0)) throw new Error('sequence must be an array of non-negative integers')
  for (let index = 1; index < payload.sequence.length; index += 1) if (payload.sequence[index] <= payload.sequence[index - 1]) throw new Error('sequence must be strictly increasing')
  if (!nonEmpty(payload.cursor)) throw new Error('cursor is required')
  const license = isRecord(payload.license) ? payload.license : null
  if (!license || license.tosUrl !== config.tosUrl || license.accepted !== true) throw new Error('explicit accepted license/ToS metadata is required')
  return { sourceMode, provider: String(provider), dataset: String(dataset), asOf, observedAt, freshnessSec: payload.freshnessSec, sequence: [...payload.sequence], cursor: payload.cursor, license: { tosUrl: config.tosUrl, accepted: true } }
}

function instrumentRef(value) {
  if (!isRecord(value) || !nonEmpty(value.venue) || !nonEmpty(value.symbol)) throw new Error('observation instrumentRef is required')
  return { venue: value.venue.trim(), symbol: value.symbol.trim(), ...(nonEmpty(value.assetClass) ? { assetClass: value.assetClass.trim() } : {}), ...(nonEmpty(value.currency) ? { currency: value.currency.trim() } : {}) }
}

function observationFromRow(row, meta, index) {
  if (!isRecord(row)) throw new Error('news observation must be an object')
  const id = row.id
  if (!nonEmpty(id)) throw new Error('observation id is required')
  const instrument = instrumentRef(row.instrumentRef)
  const eventTime = utc(row.eventTime ?? row.time, `observation ${id} eventTime`)
  const availableTime = utc(row.availableTime, `observation ${id} availableTime`)
  const effectiveTime = utc(row.effectiveTime, `observation ${id} effectiveTime`)
  const asOf = utc(row.asOf ?? meta.asOf, `observation ${id} asOf`)
  const observedAt = utc(row.observedAt ?? meta.observedAt, `observation ${id} observedAt`)
  if (Date.parse(observedAt) < Date.parse(availableTime)) throw new Error(`observation ${id} observedAt must not precede availableTime`)
  if (Date.parse(eventTime) > Date.parse(availableTime) || Date.parse(eventTime) > Date.parse(effectiveTime) || Date.parse(eventTime) > Date.parse(asOf)) throw new Error(`observation ${id} eventTime must not be later than availableTime, effectiveTime, or asOf`)
  const sequence = integer(row.sequence, `observation ${id} sequence`)
  if (sequence !== meta.sequence[index]) throw new Error(`observation ${id} sequence does not match envelope order`)
  if (!nonEmpty(row.cursor)) throw new Error(`observation ${id} cursor is required`)
  if (!finite(row.freshnessSec) || row.freshnessSec < 0) throw new Error(`observation ${id} freshnessSec must be non-negative`)
  if (!nonEmpty(row.category) || !['bullish', 'bearish', 'neutral'].includes(row.direction) || !finite(row.impact) || row.impact < -1 || row.impact > 1) throw new Error(`observation ${id} direction/category/impact is invalid`)
  return {
    schemaVersion: EVENT_SCHEMA_VERSION,
    id: id.trim(), instrumentRef: instrument, eventTime, availableTime, effectiveTime, asOf, timezone: 'UTC', observedAt, sequence, cursor: row.cursor, freshnessSec: row.freshnessSec,
    category: row.category.trim(), direction: row.direction, impact: row.impact,
    source: { provider: meta.provider, dataset: meta.dataset }, revision: integer(row.revision ?? 0, `observation ${id} revision`), withdrawal: row.withdrawal === true,
    quality: isRecord(row.quality) ? { status: row.quality.status ?? 'complete', flags: Array.isArray(row.quality.flags) ? row.quality.flags : [] } : { status: 'complete', flags: [] },
    ...(nonEmpty(row.headline ?? row.content) ? { headline: String(row.headline ?? row.content).trim() } : {}),
  }
}

function seconds(value, label) {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) throw new Error(`${label} must be a finite timestamp`)
  const sec = n > 1_000_000_000_000 ? Math.floor(n / 1000) : Math.floor(n)
  if (sec < 0) throw new Error(`${label} must be non-negative`)
  return sec
}

function candleFromRow(row, index) {
  const values = Array.isArray(row) ? { time: row[0], open: row[1], high: row[2], low: row[3], close: row[4], volume: row[5] } : row
  if (!isRecord(values)) throw new Error(`kline ${index} must be an object or six-element array`)
  const candle = { time: seconds(values.time ?? values.openTime ?? values.open_time, `kline ${index} time`), open: Number(values.open), high: Number(values.high), low: Number(values.low), close: Number(values.close), volume: Number(values.volume ?? 0) }
  if ([candle.open, candle.high, candle.low, candle.close, candle.volume].some((value) => !Number.isFinite(value))) throw new Error(`kline ${index} OHLC values must be finite numbers`)
  if (candle.high < Math.max(candle.open, candle.low, candle.close) || candle.low > Math.min(candle.open, candle.high, candle.close) || candle.high < candle.low) throw new Error(`kline ${index} violates OHLC invariant`)
  return candle
}

export function normalizeOpenCliPayload(payload, config = { source: 'configured', tosUrl: 'https://invalid.local/tos' }) {
  const meta = metadata(payload, config)
  const rows = payload.observations ?? payload.news
  const observationRows = Array.isArray(rows) ? rows : []
  const candleRows = payload.candles ?? payload.klines
  if (observationRows.length === 0 && !Array.isArray(candleRows)) throw new Error('observations or candles/klines are required')
  if (observationRows.length > 0 && observationRows.length !== meta.sequence.length) throw new Error('sequence length must equal observation count')
  if (observationRows.length === 0 && (!Array.isArray(candleRows) || candleRows.length !== meta.sequence.length)) throw new Error('sequence length must equal kline count')
  const observations = observationRows.map((row, index) => observationFromRow(row, meta, index))
  const candles = !Array.isArray(candleRows) || candleRows.length === 0 ? [] : candleRows.map(candleFromRow)
  for (let index = 1; index < candles.length; index += 1) if (candles[index].time <= candles[index - 1].time) throw new Error('candles must be strictly increasing')
  return { schemaVersion: OPENCLI_SCHEMA_VERSION, sourceMode: meta.sourceMode, observedAt: meta.observedAt, provider: meta.provider, dataset: meta.dataset, asOf: meta.asOf, sequence: meta.sequence, cursor: meta.cursor, freshnessSec: meta.freshnessSec, license: meta.license, observations, candles }
}

export function runOpenCli(bin, args, options = {}) {
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? DEFAULT_OPENCLI_TIMEOUT_MS, 100), 60_000)
  const maxOutputBytes = Math.min(Math.max(options.maxOutputBytes ?? DEFAULT_OPENCLI_MAX_OUTPUT_BYTES, 1_024), 4_000_000)
  return new Promise((resolve) => {
    execFile(bin, args, { shell: false, windowsHide: true, timeout: timeoutMs, maxBuffer: maxOutputBytes, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) {
        const code = error.code
        const reason = code === 'ENOENT' ? 'OpenCLI executable is unavailable' : code === 'ETIMEDOUT' || error.killed ? 'OpenCLI command timed out' : code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'OpenCLI output exceeds limit' : `OpenCLI command failed${typeof code === 'number' ? ` (${code})` : ''}`
        resolve({ status: code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'fail' : 'unavailable', reason, stderr: String(stderr ?? '').slice(0, 2_000) })
        return
      }
      let payload
      try { payload = JSON.parse(stdout) } catch { resolve({ status: 'fail', reason: 'OpenCLI returned invalid JSON' }); return }
      resolve({ status: 'pass', payload })
    })
  })
}

export async function fetchOpenCliEnvelope(options = {}) {
  const env = options.env ?? process.env
  const config = readOpenCliConfig(env)
  if (config.status !== 'ready') return config
  let args
  try { args = buildOpenCliArgv(config.command, options.commandOptions ?? {}) } catch (error) { return { status: 'fail', reason: error instanceof Error ? error.message : String(error) } }
  const result = await runOpenCli(config.bin, args, options)
  if (result.status !== 'pass') return result
  try {
    const payload = { ...result.payload, sourceMode: 'OFFLINE PROVIDER', provider: result.payload.provider ?? `OpenCLI ${config.source}`, license: { ...(result.payload.license ?? {}), tosUrl: config.tosUrl, accepted: true } }
    return { status: 'pass', envelope: normalizeOpenCliPayload(payload, config), argv: args }
  } catch (error) { return { status: 'fail', reason: error instanceof Error ? error.message : String(error), argv: args } }
}

async function main() {
  const result = await fetchOpenCliEnvelope()
  console.log(JSON.stringify({ status: result.status, writes: false, sourceMode: result.status === 'pass' ? 'OFFLINE PROVIDER' : 'UNAVAILABLE', ...(result.reason ? { reason: result.reason } : {}), ...(result.argv ? { argv: result.argv } : {}), ...(result.envelope ? { provider: result.envelope.provider, dataset: result.envelope.dataset, observationCount: result.envelope.observations.length, candleCount: result.envelope.candles.length } : {}) }))
  if (result.status === 'fail') process.exitCode = 2
}

if (import.meta.url.endsWith('/scripts/opencli-alternative-data.mjs')) await main()
