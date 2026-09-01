import type {
  EventObservation,
  InstrumentRef,
  SlicePlan,
} from '@/types/alternative-data'
import { fixtureAlternativeDataProvider } from './alternative-data-slice'
import {
  fetchOpenCliEnvelope,
  readOpenCliConfig,
} from '@/scripts/opencli-alternative-data.mjs'

export const REAL_NEWS_PROVIDER_SCHEMA_VERSION = 'alternative-data.real-news-provider.v1' as const
export const RSS_MAX_BYTES = 512_000
export const RSS_TIMEOUT_MS = 8_000

/**
 * The allowlist is intentionally exact. A URL from an environment variable is
 * never treated as a permitted source merely because it uses HTTPS.
 */
export const PUBLIC_RSS_ALLOWLIST = Object.freeze({
  'https://rss.sina.com.cn/news/marquee/ddt.xml': Object.freeze({
    provider: 'Sina Finance RSS',
    dataset: 'sinafinance.news.rss',
  }),
})

export type NewsProviderMode = 'fixture' | 'opencli' | 'rss'
export type NewsProviderUnavailable = {
  status: 'unavailable'
  sourceMode: 'UNAVAILABLE'
  provider: string
  dataset: string
  reason: string
}
export type NewsProviderEnvelope = {
  schemaVersion: typeof REAL_NEWS_PROVIDER_SCHEMA_VERSION
  sourceMode: 'FIXTURE PLAYBACK' | 'OFFLINE PROVIDER'
  observedAt: string
  provider: string
  dataset: string
  sourceUri?: string
  asOf: string
  sequence: readonly number[]
  cursor: string
  freshnessSec: number
  instrumentMapping: {
    mode: 'provider-supplied' | 'explicit-feed-config'
    instrumentRef: InstrumentRef
    selector?: string
  }
  license?: { tosUrl: string; accepted: true }
  metadataNotes: readonly string[]
  observations: readonly EventObservation[]
}
export type NewsProviderPass = { status: 'pass'; envelope: NewsProviderEnvelope }
export type NewsProviderResult = NewsProviderPass | NewsProviderUnavailable

export type NewsProviderConfig =
  | { mode: 'fixture' }
  | { mode: 'opencli'; source: string; tosUrl: string; instrumentRef: InstrumentRef }
  | { mode: 'rss'; url: keyof typeof PUBLIC_RSS_ALLOWLIST; tosUrl: string; instrumentRef: InstrumentRef; selector: string }

export type NewsProviderFetchOptions = {
  env?: Record<string, string | undefined>
  now?: () => Date
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

type RssItem = {
  id: string
  title: string
  description: string
  eventTime: string
  link?: string
}

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const trimText = (value: unknown, label: string, max = 160): string => {
  if (!nonEmpty(value) || value.trim().length > max) throw new Error(`${label} is invalid`)
  return value.trim()
}
const isoUtc = (value: unknown, label: string): string => {
  const raw = trimText(value, label, 80)
  const parsed = Date.parse(raw)
  if (!Number.isFinite(parsed)) throw new Error(`${label} is invalid`)
  return new Date(parsed).toISOString()
}
const httpUrl = (value: unknown, label: string): string => {
  const raw = trimText(value, label, 500)
  let parsed: URL
  try { parsed = new URL(raw) } catch { throw new Error(`${label} is invalid`) }
  if (parsed.protocol !== 'https:') throw new Error(`${label} must use HTTPS`)
  return parsed.toString()
}

function unavailable(provider: string, dataset: string, reason: string): NewsProviderUnavailable {
  return { status: 'unavailable', sourceMode: 'UNAVAILABLE', provider, dataset, reason }
}

function readInstrument(env: Record<string, string | undefined>, prefix: 'NEWS_RSS' | 'NEWS_OPENCLI'): InstrumentRef | NewsProviderUnavailable {
  const venueValue = env[`${prefix}_INSTRUMENT_VENUE`]
  const symbolValue = env[`${prefix}_INSTRUMENT_SYMBOL`]
  const venue = typeof venueValue === 'string' ? venueValue.trim() : ''
  const symbol = typeof symbolValue === 'string' ? symbolValue.trim() : ''
  const provider = prefix === 'NEWS_RSS' ? 'Sina Finance RSS' : `OpenCLI ${env.OPENCLI_SOURCE ?? 'news'}`
  const dataset = prefix === 'NEWS_RSS' ? 'sinafinance.news.rss' : 'sinafinance.news'
  if (!venue || !symbol) return unavailable(provider, dataset, `${prefix}_INSTRUMENT_VENUE and ${prefix}_INSTRUMENT_SYMBOL are required; provider output has no safe instrument mapping`)
  if (venue.length > 40 || symbol.length > 80) return unavailable(provider, dataset, `${prefix} instrument mapping exceeds limits`)
  const assetClassValue = env[`${prefix}_INSTRUMENT_ASSET_CLASS`]
  const currencyValue = env[`${prefix}_INSTRUMENT_CURRENCY`]
  return { venue, symbol, ...(nonEmpty(assetClassValue) ? { assetClass: assetClassValue.trim() } : {}), ...(nonEmpty(currencyValue) ? { currency: currencyValue.trim() } : {}) }
}

export function readNewsProviderConfig(env: Record<string, string | undefined> = process.env): NewsProviderConfig | NewsProviderUnavailable {
  const mode = (env.ALTERNATIVE_DATA_NEWS_PROVIDER?.trim().toLowerCase() || 'fixture') as NewsProviderMode
  if (mode === 'fixture') return { mode: 'fixture' }
  if (mode === 'opencli') {
    const openCli = readOpenCliConfig(env as NodeJS.ProcessEnv)
    const source = typeof openCli.source === 'string' ? openCli.source : env.OPENCLI_SOURCE
    const tosUrl = typeof openCli.tosUrl === 'string' ? openCli.tosUrl : env.OPENCLI_TOS_URL
    if (openCli.status !== 'ready' || !source || !tosUrl) return unavailable('OpenCLI Sina Finance news', 'sinafinance.news', openCli.reason ?? 'OpenCLI source or ToS metadata is unavailable')
    const instrument = readInstrument(env, 'NEWS_OPENCLI')
    if ('status' in instrument) return instrument
    return { mode: 'opencli', source, tosUrl, instrumentRef: instrument }
  }
  if (mode === 'rss') {
    const url = env.NEWS_RSS_URL?.trim() ?? ''
    const source = (PUBLIC_RSS_ALLOWLIST as Record<string, { provider: string; dataset: string }>)[url]
    if (!source) return unavailable('Public RSS', 'news.rss', 'NEWS_RSS_URL is not an exact URL in the HTTPS RSS allowlist')
    const tosUrl = env.NEWS_RSS_TOS_URL
    if (!nonEmpty(tosUrl) || !/^https:\/\//i.test(tosUrl)) return unavailable(source.provider, source.dataset, 'NEWS_RSS_TOS_URL must be an HTTPS URL')
    if (env.NEWS_RSS_TOS_ACCEPTED !== '1') return unavailable(source.provider, source.dataset, 'NEWS_RSS_TOS_ACCEPTED=1 is required')
    const instrument = readInstrument(env, 'NEWS_RSS')
    if ('status' in instrument) return instrument
    const selector = env.NEWS_RSS_INSTRUMENT_MATCH?.trim() ?? ''
    if (!selector || selector.length > 120) return unavailable(source.provider, source.dataset, 'NEWS_RSS_INSTRUMENT_MATCH is required; broad RSS headlines cannot be mapped safely')
    return { mode: 'rss', url: url as keyof typeof PUBLIC_RSS_ALLOWLIST, tosUrl: httpUrl(tosUrl, 'NEWS_RSS_TOS_URL'), instrumentRef: instrument, selector }
  }
  return unavailable('news provider', 'news', 'ALTERNATIVE_DATA_NEWS_PROVIDER must be fixture, opencli, or rss')
}


function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_match, code: string) => {
      const radix = code.toLowerCase().startsWith('x') ? 16 : 10
      const number = Number.parseInt(code.slice(radix === 16 ? 1 : 0), radix)
      return Number.isFinite(number) ? String.fromCodePoint(Math.min(number, 0x10ffff)) : ''
    })
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&apos;/gi, "'")
}
function textFromXml(value: string): string {
  return decodeXml(value).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}
function xmlTag(block: string, names: readonly string[]): string | undefined {
  for (const name of names) {
    const match = block.match(new RegExp(`<(?:(?:[A-Za-z0-9_-]+):)?${name}\\b[^>]*>([\\s\\S]*?)<\\/(?:(?:[A-Za-z0-9_-]+):)?${name}>`, 'i'))
    if (match?.[1]) return textFromXml(match[1])
  }
  return undefined
}
function xmlLink(block: string): string | undefined {
  const value = xmlTag(block, ['link'])
  if (value) return value
  const href = block.match(/<link\b[^>]*\bhref=["']([^"']+)["']/i)?.[1]
  return href ? decodeXml(href).trim() : undefined
}

export function parseRssItems(xml: string): readonly RssItem[] {
  if (typeof xml !== 'string' || xml.length === 0 || new TextEncoder().encode(xml).byteLength > RSS_MAX_BYTES) throw new Error('RSS response exceeds size limit')
  if (/<\!DOCTYPE|<\!ENTITY/i.test(xml)) throw new Error('RSS response contains forbidden XML declarations')
  const blocks = [...xml.matchAll(/<(?:item|entry)\b[^>]*>[\s\S]*?<\/(?:item|entry)>/gi)].map((match) => match[0])
  const items: RssItem[] = []
  for (const [index, block] of blocks.entries()) {
    const id = xmlTag(block, ['guid', 'id'])
    const title = xmlTag(block, ['title'])
    const description = xmlTag(block, ['description', 'summary', 'content', 'encoded']) ?? ''
    const date = xmlTag(block, ['pubDate', 'published', 'updated', 'date'])
    if (!id || !title || !date) continue
    let eventTime: string
    try { eventTime = isoUtc(date, `RSS item ${index} date`) } catch { continue }
    items.push({ id: id.slice(0, 240), title: title.slice(0, 500), description: description.slice(0, 4_000), eventTime, ...(xmlLink(block) ? { link: xmlLink(block) } : {}) })
  }
  return items
}

function checkPlanInstrument(plan: SlicePlan, instrumentRef: InstrumentRef): string | undefined {
  if (plan.instrumentRef.venue !== instrumentRef.venue || plan.instrumentRef.symbol !== instrumentRef.symbol) return 'configured provider instrument mapping does not match the requested plan instrument'
  return undefined
}

function envelopeFromObservations(input: Omit<NewsProviderEnvelope, 'schemaVersion'>): NewsProviderEnvelope {
  if (!input.observations.length || !input.sequence.length || !input.cursor || !Number.isFinite(input.freshnessSec) || input.freshnessSec < 0) throw new Error('provider envelope is missing strict freshness, sequence, cursor, or observations metadata')
  return { schemaVersion: REAL_NEWS_PROVIDER_SCHEMA_VERSION, ...input }
}

async function fetchRss(config: Extract<NewsProviderConfig, { mode: 'rss' }>, plan: SlicePlan, options: NewsProviderFetchOptions): Promise<NewsProviderResult> {
  const now = options.now ?? (() => new Date())
  const observedAt = now().toISOString()
  const asOf = observedAt
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? RSS_TIMEOUT_MS, 100), 60_000)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(config.url, { headers: { Accept: 'application/rss+xml, application/atom+xml, text/xml' }, signal: controller.signal })
    if (!response.ok) return unavailable('Sina Finance RSS', 'sinafinance.news.rss', `RSS source returned HTTP ${response.status}`)
    const body = await response.text()
    const rows = parseRssItems(body)
    const selected = rows.filter((row) => `${row.title} ${row.description}`.toLocaleLowerCase().includes(config.selector.toLocaleLowerCase()))
    if (!selected.length) return unavailable('Sina Finance RSS', 'sinafinance.news.rss', 'no RSS item matched the explicit instrument selector')
    const sorted = [...selected].sort((a, b) => a.eventTime.localeCompare(b.eventTime) || a.id.localeCompare(b.id))
    const observations: EventObservation[] = sorted.map((row, index) => {
      const freshnessSec = Number(((Date.parse(observedAt) - Date.parse(row.eventTime)) / 1000).toFixed(3))
      if (!Number.isFinite(freshnessSec) || freshnessSec < 0) throw new Error(`RSS item ${row.id} freshness is invalid`)
      return {
        schemaVersion: 'alternative-data.event-observation.v1',
        id: `rss:${row.id}`,
        instrumentRef: { ...config.instrumentRef },
        eventTime: row.eventTime,
        availableTime: observedAt,
        effectiveTime: row.eventTime,
        asOf,
        timezone: 'UTC',
        observedAt,
        sequence: index + 1,
        cursor: row.id,
        freshnessSec,
        category: 'news',
        direction: 'neutral',
        impact: 0,
        source: { provider: 'Sina Finance RSS', dataset: 'sinafinance.news.rss', uri: config.url },
        revision: 0,
        withdrawal: false,
        quality: { status: 'complete', flags: [] },
        headline: row.title,
      }
    })
    return { status: 'pass', envelope: envelopeFromObservations({ sourceMode: 'OFFLINE PROVIDER', observedAt, provider: 'Sina Finance RSS', dataset: 'sinafinance.news.rss', sourceUri: config.url, asOf, sequence: observations.map((row) => row.sequence ?? 0), cursor: observations.at(-1)?.cursor ?? '', freshnessSec: Math.max(...observations.map((row) => row.freshnessSec ?? 0)), instrumentMapping: { mode: 'explicit-feed-config', instrumentRef: { ...config.instrumentRef }, selector: config.selector }, license: { tosUrl: config.tosUrl, accepted: true }, metadataNotes: ['sequence is derived from ascending feed event order; feed did not provide a sequence field', 'cursor is the RSS guid/id', 'freshnessSec is observedAt minus eventTime', 'sourceMode is OFFLINE PROVIDER; this adapter does not claim LIVE'], observations }) }
  } catch (error) {
    return unavailable('Sina Finance RSS', 'sinafinance.news.rss', error instanceof Error ? error.message : String(error))
  } finally {
    clearTimeout(timeout)
  }
}

async function fetchOpenCli(config: Extract<NewsProviderConfig, { mode: 'opencli' }>, plan: SlicePlan, options: NewsProviderFetchOptions): Promise<NewsProviderResult> {
  const mappingError = checkPlanInstrument(plan, config.instrumentRef)
  if (mappingError) return unavailable(`OpenCLI ${config.source}`, 'sinafinance.news', mappingError)
  const result = await fetchOpenCliEnvelope({ env: options.env ?? process.env, commandOptions: { limit: Math.min(plan.maxObservations, 50) } })
  if (result.status !== 'pass') return unavailable(`OpenCLI ${config.source}`, 'sinafinance.news', result.reason)
  const envelope = result.envelope as { provider: string; dataset: string; observedAt: string; asOf: string; sequence: readonly number[]; cursor: string; freshnessSec: number; license: { tosUrl: string; accepted: true }; observations: readonly EventObservation[] }
  if (!envelope.observations.length) return unavailable(envelope.provider, envelope.dataset, 'OpenCLI returned no news observations with strict metadata')
  if (envelope.observations.some((row) => row.instrumentRef.venue !== plan.instrumentRef.venue || row.instrumentRef.symbol !== plan.instrumentRef.symbol)) return unavailable(envelope.provider, envelope.dataset, 'OpenCLI observations have no consistent safe instrument mapping')
  return { status: 'pass', envelope: envelopeFromObservations({ sourceMode: 'OFFLINE PROVIDER', observedAt: envelope.observedAt, provider: envelope.provider, dataset: envelope.dataset, asOf: envelope.asOf, sequence: envelope.sequence, cursor: envelope.cursor, freshnessSec: envelope.freshnessSec, instrumentMapping: { mode: 'provider-supplied', instrumentRef: { ...plan.instrumentRef } }, license: envelope.license, metadataNotes: ['OpenCLI sourceMode is kept OFFLINE PROVIDER; generic CLI output is never promoted to LIVE', 'sequence, cursor, freshnessSec and instrumentRef were validated from the provider envelope'], observations: envelope.observations }) }
}

export async function fetchConfiguredNewsProvider(plan: SlicePlan, options: NewsProviderFetchOptions = {}): Promise<NewsProviderResult> {
  const config = readNewsProviderConfig(options.env ?? process.env)
  if ('status' in config) return config
  if (config.mode === 'fixture') {
    const observations = fixtureAlternativeDataProvider(plan)
    return { status: 'pass', envelope: envelopeFromObservations({
      sourceMode: 'FIXTURE PLAYBACK',
      observedAt: plan.asOf,
      provider: 'INITIAL_NEWS fixture provider',
      dataset: 'initial-news',
      asOf: plan.asOf,
      sequence: observations.map((row) => row.sequence ?? 0),
      cursor: observations.at(-1)?.cursor ?? '',
      freshnessSec: Math.max(...observations.map((row) => row.freshnessSec ?? 0)),
      instrumentMapping: { mode: 'provider-supplied', instrumentRef: { ...plan.instrumentRef } },
      metadataNotes: ['fixture mode is the default and is not a real-data claim'],
      observations,
    }) }
  }
  if (config.mode === 'rss') {
    const mappingError = checkPlanInstrument(plan, config.instrumentRef)
    if (mappingError) return unavailable('Sina Finance RSS', 'sinafinance.news.rss', mappingError)
    return fetchRss(config, plan, options)
  }
  return fetchOpenCli(config, plan, options)
}

export function asAlternativeDataProvider(result: NewsProviderResult): readonly EventObservation[] {
  return result.status === 'pass' ? result.envelope.observations : []
}

export type { RssItem }
