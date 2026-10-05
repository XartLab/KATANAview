import type { Bar, Datafeed } from '@katanaview/chart'
import type { Instrument, Quote24h } from './instruments'
import { aggregateBars, createLiveAggregator, type BucketRule } from './resample'

// 币安公开行情（不需要账号，只读）：现货走官方的纯行情域名 data-api.binance.vision / data-stream.binance.vision，
// U 本位永续走 fapi / fstream。品种身份 = 代码@binance，永续代码照 TradingView 加 .P（BTCUSDT.P）。

export type BinanceProduct = 'spot' | 'perp'

export const BINANCE_ENDPOINTS = {
  spot: { rest: 'https://data-api.binance.vision/api/v3', ws: 'wss://data-stream.binance.vision/ws', maxLimit: 1000 },
  perp: { rest: 'https://fapi.binance.com/fapi/v1', ws: 'wss://fstream.binance.com/ws', maxLimit: 1500 },
} as const

const num = (value: unknown, what: string): number => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  if (!Number.isFinite(parsed)) throw new Error(`币安报文格式不对：${what}`)
  return parsed
}

function apiError(payload: unknown): Error | null {
  if (payload && typeof payload === 'object' && !Array.isArray(payload) && 'msg' in payload) return new Error(String((payload as { msg: unknown }).msg))
  return null
}

export function parseKlines(payload: unknown): Bar[] {
  const error = apiError(payload)
  if (error) throw error
  if (!Array.isArray(payload)) throw new Error('币安报文格式不对：K 线不是数组')
  return payload.map((row, index) => {
    if (!Array.isArray(row) || row.length < 6) throw new Error(`币安报文格式不对：第 ${index} 根 K 线`)
    return { time: num(row[0], 'openTime'), open: num(row[1], 'open'), high: num(row[2], 'high'), low: num(row[3], 'low'), close: num(row[4], 'close'), volume: num(row[5], 'volume'), ...(row.length > 9 ? { buyVolume: num(row[9], 'takerBuyBase') } : {}) }
  })
}

export function parseKlineEvent(payload: unknown): Bar | null {
  if (!payload || typeof payload !== 'object') return null
  const event = payload as { e?: unknown; k?: Record<string, unknown> }
  if (event.e !== 'kline' || !event.k) return null
  const k = event.k
  return { time: num(k.t, 'k.t'), open: num(k.o, 'k.o'), high: num(k.h, 'k.h'), low: num(k.l, 'k.l'), close: num(k.c, 'k.c'), volume: num(k.v, 'k.v'), ...(k.V !== undefined ? { buyVolume: num(k.V, 'k.V') } : {}) }
}

const decimalsOf = (tick: string) => {
  const trimmed = tick.includes('.') ? tick.replace(/0+$/, '') : tick
  const dot = trimmed.indexOf('.')
  return dot < 0 ? 0 : trimmed.length - dot - 1
}

export function parseExchangeInfo(payload: unknown, product: BinanceProduct): Instrument[] {
  const error = apiError(payload)
  if (error) throw error
  const symbols = (payload as { symbols?: unknown })?.symbols
  if (!Array.isArray(symbols)) throw new Error('币安报文格式不对：exchangeInfo 没有 symbols')
  const out: Instrument[] = []
  for (const item of symbols as Record<string, unknown>[]) {
    if (item.status !== 'TRADING') continue
    if (product === 'perp' && item.contractType !== 'PERPETUAL') continue
    const symbol = String(item.symbol)
    const filters = Array.isArray(item.filters) ? item.filters as Record<string, unknown>[] : []
    const tick = filters.find((filter) => filter.filterType === 'PRICE_FILTER')?.tickSize
    const code = product === 'perp' ? `${symbol}.P` : symbol
    out.push({ ref: `${code}@binance`, code, symbol, venue: 'binance', category: 'crypto', product, base: String(item.baseAsset), quote: String(item.quoteAsset), precision: typeof tick === 'string' ? decimalsOf(tick) : 2 })
  }
  return out
}

export function parseTickers(payload: unknown): Map<string, Quote24h> {
  const error = apiError(payload)
  if (error) throw error
  if (!Array.isArray(payload)) throw new Error('币安报文格式不对：ticker 不是数组')
  const out = new Map<string, Quote24h>()
  for (const item of payload as Record<string, unknown>[]) {
    const last = Number(item.lastPrice)
    if (!Number.isFinite(last)) continue
    out.set(String(item.symbol), { last, changePercent: Number(item.priceChangePercent) || 0, quoteVolume: Number(item.quoteVolume) || 0 })
  }
  return out
}

export function resolveBinanceRef(ref: string): { symbol: string; product: BinanceProduct } | null {
  const at = ref.lastIndexOf('@')
  if (at <= 0 || ref.slice(at + 1) !== 'binance') return null
  const code = ref.slice(0, at)
  return code.endsWith('.P') ? { symbol: code.slice(0, -2), product: 'perp' } : { symbol: code, product: 'spot' }
}

const NATIVE: Record<string, string> = {
  M1: '1m', M3: '3m', M5: '5m', M15: '15m', M30: '30m', H1: '1h', H2: '2h', H4: '4h', H6: '6h', H8: '8h', H12: '12h', D: '1d', D3: '3d', W: '1w', MN: '1M',
}
const SYNTHETIC: Record<string, { interval: string; rule: BucketRule; factor: number }> = {
  M2: { interval: '1m', rule: { kind: 'minutes', size: 2 }, factor: 2 },
  M10: { interval: '5m', rule: { kind: 'minutes', size: 10 }, factor: 2 },
  M45: { interval: '15m', rule: { kind: 'minutes', size: 45 }, factor: 3 },
  MN3: { interval: '1M', rule: { kind: 'months', size: 3 }, factor: 3 },
  Y: { interval: '1M', rule: { kind: 'months', size: 12 }, factor: 12 },
}

export function binanceInterval(timeframe: string, product: BinanceProduct): { interval: string; rule: BucketRule | null; factor: number } | null {
  if (timeframe === 'S1') return product === 'spot' ? { interval: '1s', rule: null, factor: 1 } : null
  if (NATIVE[timeframe]) return { interval: NATIVE[timeframe], rule: null, factor: 1 }
  return SYNTHETIC[timeframe] ?? null
}

export type BinanceDeps = { fetch: typeof fetch; WebSocket: typeof WebSocket }

const defaultDeps = (): BinanceDeps => ({ fetch: (...args) => globalThis.fetch(...args), WebSocket: globalThis.WebSocket })

async function getJson(deps: BinanceDeps, url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await deps.fetch(url, signal ? { signal } : undefined)
  if (!response.ok) {
    let detail = ''
    try { detail = ((await response.json()) as { msg?: string }).msg ?? '' } catch { /* 没有正文 */ }
    throw new Error(`币安 HTTP ${response.status}${detail ? `：${detail}` : ''}`)
  }
  return response.json()
}

function resolve(ref: string, timeframe: string) {
  const target = resolveBinanceRef(ref)
  if (!target) throw new Error(`不是币安品种：${ref}`)
  const interval = binanceInterval(timeframe, target.product)
  if (!interval) throw new Error(`币安${target.product === 'perp' ? '永续' : '现货'}不提供这个周期`)
  return { ...target, ...interval, endpoint: BINANCE_ENDPOINTS[target.product] }
}

const RECONNECT_DELAYS = [1000, 2000, 5000, 10_000]

export function createBinanceFeed(deps: BinanceDeps = defaultDeps()): Datafeed {
  return {
    async getBars({ symbol, interval, end, limit, signal }) {
      const target = resolve(symbol, interval)
      const count = Math.min(target.endpoint.maxLimit, limit * target.factor)
      const url = `${target.endpoint.rest}/klines?symbol=${target.symbol}&interval=${target.interval}&limit=${count}${end !== undefined ? `&endTime=${end}` : ''}`
      const bars = parseKlines(await getJson(deps, url, signal))
      return target.rule ? aggregateBars(bars, target.rule) : bars
    },
    subscribeBars({ symbol, interval }, onBar, onStatus) {
      const target = resolve(symbol, interval)
      const aggregate = target.rule ? createLiveAggregator(target.rule) : null
      const url = `${target.endpoint.ws}/${target.symbol.toLowerCase()}@kline_${target.interval}`
      let socket: WebSocket | null = null
      let stopped = false
      let attempt = 0
      let timer: ReturnType<typeof setTimeout> | null = null
      const connect = () => {
        socket = new deps.WebSocket(url)
        socket.onopen = () => { attempt = 0; onStatus?.(true) }
        socket.onmessage = (event: MessageEvent) => {
          let bar: Bar | null = null
          try { bar = parseKlineEvent(JSON.parse(String(event.data))) } catch { return }
          if (bar) onBar(aggregate ? aggregate(bar) : bar)
        }
        socket.onclose = () => {
          if (stopped) return
          onStatus?.(false, '实时连接断开，正在重连')
          timer = setTimeout(connect, RECONNECT_DELAYS[Math.min(attempt++, RECONNECT_DELAYS.length - 1)])
        }
        socket.onerror = () => socket?.close()
      }
      connect()
      return () => {
        stopped = true
        if (timer) clearTimeout(timer)
        socket?.close()
      }
    },
  }
}

/** 币安品种目录：现货 + U 本位永续的交易对与 24 小时行情。 */
export async function loadBinanceDirectory(deps: BinanceDeps = defaultDeps(), signal?: AbortSignal): Promise<{ instruments: Instrument[]; quotes: Map<string, Quote24h> }> {
  const [spotInfo, perpInfo, spotTickers, perpTickers] = await Promise.all([
    getJson(deps, `${BINANCE_ENDPOINTS.spot.rest}/exchangeInfo`, signal),
    getJson(deps, `${BINANCE_ENDPOINTS.perp.rest}/exchangeInfo`, signal),
    getJson(deps, `${BINANCE_ENDPOINTS.spot.rest}/ticker/24hr`, signal),
    getJson(deps, `${BINANCE_ENDPOINTS.perp.rest}/ticker/24hr`, signal),
  ])
  const instruments = [...parseExchangeInfo(spotInfo, 'spot'), ...parseExchangeInfo(perpInfo, 'perp')]
  const quotes = new Map<string, Quote24h>()
  for (const [symbol, quote] of parseTickers(spotTickers)) quotes.set(`${symbol}@binance`, quote)
  for (const [symbol, quote] of parseTickers(perpTickers)) quotes.set(`${symbol}.P@binance`, quote)
  return { instruments, quotes }
}
