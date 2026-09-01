/**
 * Server-only, read-only adapter for the OpenAlice UTA HTTP service.
 *
 * The UTA service binds to loopback (normally :47333). This module is the
 * boundary for account reads in KATANA: credentials never cross this boundary
 * and no browser storage or write endpoint is used.
 */

export type UtaReadStatus = 'LIVE' | 'UNAVAILABLE'

export type UtaReadError = {
  code: 'NOT_CONFIGURED' | 'NETWORK_ERROR' | 'TIMEOUT' | 'HTTP_ERROR' | 'INVALID_RESPONSE'
  message: string
}

export type UtaReadResult<T> = {
  status: UtaReadStatus
  data: T | null
  observedAt: string
  source: 'uta'
  error?: UtaReadError
}

/** A JSON-safe object from a UTA response; no broker SDK class leaks to UI. */
export type UtaCanonicalObject = Readonly<Record<string, unknown>>

/** JSON-safe canonical account summary returned by the UTA service. */
export type UtaAccountSummary = {
  id: string
  label?: string
  asVendor?: boolean
  capabilities?: UtaCanonicalObject
  health?: UtaCanonicalObject
}

export type UtaAccountRead = {
  accountId: string
  account: UtaCanonicalObject
}

export type UtaBalancesRead = {
  accountId: string
  /** UTA AccountInfo is kept as JSON-safe strings at this boundary. */
  balances: UtaCanonicalObject
}

export type UtaPositionsRead = {
  accountId: string
  positions: readonly UtaCanonicalObject[]
}

export type UtaOrdersRead = {
  accountId: string
  orders: readonly UtaCanonicalObject[]
}

export type UtaFillsRead = {
  accountId: string
  fills: readonly UtaCanonicalObject[]
}

export type UtaQuoteRead = {
  accountId: string
  symbol: string
  quote: UtaCanonicalObject
}

export type UtaHistoricalRead = {
  accountId: string
  bars: readonly UtaCanonicalObject[]
}

export type UtaHealthRead = {
  accountId?: string
  health: UtaCanonicalObject
}

export interface AliceUTAClient {
  listAccounts(): Promise<UtaReadResult<readonly UtaAccountSummary[]>>
  getAccount(accountId: string): Promise<UtaReadResult<UtaAccountRead>>
  getBalances(accountId: string): Promise<UtaReadResult<UtaBalancesRead>>
  getPositions(accountId: string, subAccountId?: string): Promise<UtaReadResult<UtaPositionsRead>>
  getOrders(accountId: string, orderIds?: readonly string[]): Promise<UtaReadResult<UtaOrdersRead>>
  getFills(accountId: string, limit?: number): Promise<UtaReadResult<UtaFillsRead>>
  getQuote(accountId: string, symbol: string): Promise<UtaReadResult<UtaQuoteRead>>
  getHistorical(accountId: string, input: { contract: unknown; params: unknown }): Promise<UtaReadResult<UtaHistoricalRead>>
  getHealth(accountId?: string): Promise<UtaReadResult<UtaHealthRead>>
  /** Every mutation is deliberately rejected; this adapter has no write path. */
  rejectWrite(operation: string): never
}

export type AliceUTAClientOptions = {
  /** Base URL of UTA, e.g. http://127.0.0.1:47333. */
  baseUrl?: string
  timeoutMs?: number
  fetchImpl?: typeof globalThis.fetch
  now?: () => Date
}

const DEFAULT_BASE_URL = 'http://127.0.0.1:47333'
const DEFAULT_TIMEOUT_MS = 10_000
const noStoreHeaders = { accept: 'application/json', 'cache-control': 'no-store' }

function unavailable<T>(error: UtaReadError, now: () => Date): UtaReadResult<T> {
  return { status: 'UNAVAILABLE', data: null, observedAt: now().toISOString(), source: 'uta', error }
}

function unavailableFrom<T>(result: UtaReadResult<unknown>, now: () => Date): UtaReadResult<T> {
  return unavailable(result.error ?? { code: 'NETWORK_ERROR', message: 'UTA request unavailable' }, now)
}

function configuredBaseUrl(value: string | undefined): string | null {
  const raw = value?.trim() || process.env['OPENALICE_UTA_URL']?.trim() || DEFAULT_BASE_URL
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password) return null
    url.search = ''
    url.hash = ''
    return url.toString().replace(/\/$/, '')
  } catch {
    return null
  }
}

function live<T>(data: T, now: () => Date): UtaReadResult<T> {
  return { status: 'LIVE', data, observedAt: now().toISOString(), source: 'uta' }
}

function isCanonicalObject(value: unknown): value is UtaCanonicalObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function asObject(value: unknown): UtaCanonicalObject | null {
  return isCanonicalObject(value) ? value : null
}

function asArray(value: unknown, key: string): readonly UtaCanonicalObject[] | null {
  if (!isCanonicalObject(value) || !(key in value)) return null
  const rows = value[key]
  if (!Array.isArray(rows) || !rows.every(isCanonicalObject)) return null
  return rows
}

function isAccountSummary(value: unknown): value is UtaAccountSummary {
  if (!value || typeof value !== 'object' || !('id' in value)) return false
  return typeof value.id === 'string'
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException) return error.name === 'AbortError'
  if (!error || typeof error !== 'object' || !('name' in error)) return false
  return error.name === 'AbortError'
}

export function createAliceUTAClient(options: AliceUTAClientOptions = {}): AliceUTAClient {
  const now = options.now ?? (() => new Date())
  const baseUrl = configuredBaseUrl(options.baseUrl)
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<UtaReadResult<T>> {
    if (!baseUrl) return unavailable({ code: 'NOT_CONFIGURED', message: 'UTA base URL is invalid' }, now)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: method === 'POST' ? { ...noStoreHeaders, 'content-type': 'application/json' } : noStoreHeaders,
        ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
        signal: controller.signal,
        cache: 'no-store',
      })
      const text = await response.text()
      let payload: unknown = null
      try { payload = text ? JSON.parse(text) : null } catch { /* handled below */ }
      if (!response.ok) {
        return unavailable({ code: 'HTTP_ERROR', message: `UTA request failed (HTTP ${response.status})` }, now)
      }
      if (payload === null && text.trim() !== '') {
        return unavailable({ code: 'INVALID_RESPONSE', message: 'UTA returned invalid JSON' }, now)
      }
      return live(payload as T, now)
    } catch (error) {
      const timedOut = isAbortError(error)
      return unavailable({
        code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: timedOut ? 'UTA request timed out' : 'UTA request failed',
      }, now)
    } finally {
      clearTimeout(timer)
    }
  }
  async function listAccounts(): Promise<UtaReadResult<readonly UtaAccountSummary[]>> {
    const result = await request<{ utas?: unknown }>('GET', '/api/trading/uta')
    if (result.status === 'UNAVAILABLE') return unavailableFrom(result, now)
    const rows = asArray(result.data, 'utas')
    if (!rows) return unavailable({ code: 'INVALID_RESPONSE', message: 'UTA account list is malformed' }, now)
    return live(rows.filter(isAccountSummary), now)
  }

  function accountPath(accountId: string, suffix: string): string {
    return `/api/trading/uta/${encodeURIComponent(accountId)}${suffix}`
  }

  async function getAccount(accountId: string): Promise<UtaReadResult<UtaAccountRead>> {
    const result = await request<unknown>('GET', accountPath(accountId, '/account'))
    if (result.status === 'UNAVAILABLE') return unavailableFrom(result, now)
    const account = asObject(result.data)
    return account ? live({ accountId, account }, now) : unavailable({ code: 'INVALID_RESPONSE', message: 'UTA account response is malformed' }, now)
  }

  async function getBalances(accountId: string): Promise<UtaReadResult<UtaBalancesRead>> {
    const result = await request<unknown>('GET', accountPath(accountId, '/account'))
    if (result.status === 'UNAVAILABLE') return unavailableFrom(result, now)
    const balances = asObject(result.data)
    return balances ? live({ accountId, balances }, now) : unavailable({ code: 'INVALID_RESPONSE', message: 'UTA balance response is malformed' }, now)
  }

  async function getPositions(accountId: string, subAccountId?: string): Promise<UtaReadResult<UtaPositionsRead>> {
    const suffix = `/positions${subAccountId ? `?subAccountId=${encodeURIComponent(subAccountId)}` : ''}`
    const result = await request<{ positions?: unknown }>('GET', accountPath(accountId, suffix))
    if (result.status === 'UNAVAILABLE') return unavailableFrom(result, now)
    const positions = asArray(result.data, 'positions')
    return positions ? live({ accountId, positions }, now) : unavailable({ code: 'INVALID_RESPONSE', message: 'UTA positions response is malformed' }, now)
  }

  async function getOrders(accountId: string, orderIds?: readonly string[]): Promise<UtaReadResult<UtaOrdersRead>> {
    const ids = orderIds?.filter(Boolean).join(',')
    const result = await request<{ orders?: unknown }>('GET', accountPath(accountId, `/orders${ids ? `?ids=${encodeURIComponent(ids)}` : ''}`))
    if (result.status === 'UNAVAILABLE') return unavailableFrom(result, now)
    const orders = asArray(result.data, 'orders')
    return orders ? live({ accountId, orders }, now) : unavailable({ code: 'INVALID_RESPONSE', message: 'UTA orders response is malformed' }, now)
  }

  async function getFills(accountId: string, limit?: number): Promise<UtaReadResult<UtaFillsRead>> {
    const query = limit === undefined ? '' : `?limit=${encodeURIComponent(String(limit))}`
    const result = await request<{ trades?: unknown }>('GET', accountPath(accountId, `/trade-history${query}`))
    if (result.status === 'UNAVAILABLE') return unavailableFrom(result, now)
    const fills = asArray(result.data, 'trades')
    return fills ? live({ accountId, fills }, now) : unavailable({ code: 'INVALID_RESPONSE', message: 'UTA trade history response is malformed' }, now)
  }

  async function getQuote(accountId: string, symbol: string): Promise<UtaReadResult<UtaQuoteRead>> {
    const normalized = symbol.trim()
    if (!normalized) return unavailable({ code: 'INVALID_RESPONSE', message: 'Quote symbol is required' }, now)
    const result = await request<unknown>('GET', accountPath(accountId, `/quote/${encodeURIComponent(normalized)}`))
    if (result.status === 'UNAVAILABLE') return unavailableFrom(result, now)
    const quote = asObject(result.data)
    return quote ? live({ accountId, symbol: normalized, quote }, now) : unavailable({ code: 'INVALID_RESPONSE', message: 'UTA quote response is malformed' }, now)
  }

  async function getHistorical(accountId: string, input: { contract: unknown; params: unknown }): Promise<UtaReadResult<UtaHistoricalRead>> {
    const result = await request<{ bars?: unknown }>('POST', accountPath(accountId, '/historical'), input)
    if (result.status === 'UNAVAILABLE') return unavailableFrom(result, now)
    const bars = asArray(result.data, 'bars')
    return bars ? live({ accountId, bars }, now) : unavailable({ code: 'INVALID_RESPONSE', message: 'UTA historical response is malformed' }, now)
  }
  async function getHealth(accountId?: string): Promise<UtaReadResult<UtaHealthRead>> {
    if (!accountId) {
      const result = await request<unknown>('GET', '/__uta/health')
      if (result.status === 'UNAVAILABLE') return unavailableFrom(result, now)
      const health = asObject(result.data)
      return health ? live({ health }, now) : unavailable({ code: 'INVALID_RESPONSE', message: 'UTA health response is malformed' }, now)
    }
    const result = await listAccounts()
    if (result.status === 'UNAVAILABLE') {
      return unavailableFrom(result, now)
    }
    const account = result.data?.find((item) => item.id === accountId)
    if (!account) return unavailable({ code: 'INVALID_RESPONSE', message: `UTA account "${accountId}" was not found` }, now)
    const health = account.health
    return health ? live({ accountId, health }, now) : unavailable({ code: 'INVALID_RESPONSE', message: 'UTA account health is missing' }, now)
  }

  return {
    listAccounts,
    getAccount,
    getBalances,
    getPositions,
    getOrders,
    getFills,
    getQuote,
    getHistorical,
    getHealth,
    rejectWrite(operation: string): never {
      throw new Error(`UTA read-only client rejects write operation: ${operation}`)
    },
  }
}

export const createUtaReadClient = createAliceUTAClient