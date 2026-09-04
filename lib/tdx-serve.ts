// tdxcli-rs serve（常驻 TDX→HTTP 服务，默认 127.0.0.1:7788）的映射层。
// 把 serve 的 /quote 响应映射成 KATANAview 的 LiveQuote，供 /api/aquote 作为 A股主源
// （新浪为兜底源）。TDX 相比新浪多给全市场 5500+ 只 + 真逐笔（/trade），报价字段
// price/prevClose/OHLC 已与新浪交叉核对一致。
//
// ⚠️ 已知：tdx-net 的五档盘口解析存在乱序 bug（bids/asks 价位打乱，SH/SZ 均中招），
// 故本层映射深度但报价路径（P2）不消费深度；真 DOM 五档（P4）须先修 tdx-net wire 解析。

import type { DepthLevel, LiveQuote } from './sina-quote'
import { parseTradeEventTime } from './orderflow-data'
import type { Quote } from './market-data'

const TDX_SERVE_URL =
  (globalThis as typeof globalThis & { process?: { env?: { TDX_SERVE_URL?: string } } }).process?.env?.TDX_SERVE_URL ??
  'http://127.0.0.1:7788'

type TdxLevel = { price: string | number; volume: number }
type TdxQuote = {
  code: string
  name: string
  market: 'sh' | 'sz' | 'bj' | string
  price: string | number
  prevClose: string | number
  open: string | number
  high: string | number
  low: string | number
  volume: number
  amount?: string | number
  bids?: TdxLevel[]
  asks?: TdxLevel[]
  ts?: number
}

function n(x: string | number | undefined): number {
  if (x === undefined) return 0
  const v = typeof x === 'number' ? x : Number(x)
  return Number.isFinite(v) ? v : 0
}

function marketSuffix(market: string): string {
  return market === 'sh' ? '.SS' : market === 'sz' ? '.SZ' : market === 'bj' ? '.BJ' : ''
}

function mapLevels(levels: TdxLevel[] | undefined): DepthLevel[] {
  if (!levels) return []
  return levels
    .map((l): DepthLevel => [n(l.price), Math.round(n(l.volume))])
    .filter((l) => l[0] > 0)
}

/** TDX serve 单条 → LiveQuote（symbol 用 KATANAview 格式 600519.SS）。 */
export function mapTdxQuote(q: TdxQuote): LiveQuote {
  return {
    symbol: q.code + marketSuffix(q.market),
    name: q.name ?? '',
    price: n(q.price),
    prevClose: n(q.prevClose),
    open: n(q.open),
    high: n(q.high),
    low: n(q.low),
    volume: n(q.volume),
    amount: n(q.amount),
    bids: mapLevels(q.bids),
    asks: mapLevels(q.asks),
    ts: q.ts ? new Date(q.ts).toISOString() : '',
  }
}

/**
 * 向 tdxcli-rs serve 拉一批报价。symbols 用 KATANAview 格式（600519.SS），
 * 转成 TDX code（去后缀）传给 serve 的 /quote?codes=。serve 不可达/超时抛错，
 * 由调用方（/api/aquote）回落新浪。
 */
export async function fetchTdxQuotes(symbols: string[]): Promise<LiveQuote[]> {
  const codes = symbols
    .map((s) => s.replace(/\.(SS|SZ|BJ)$/i, ''))
    .filter((c) => /^\d{6}$/.test(c))
  if (codes.length === 0) return []
  const res = await fetch(`${TDX_SERVE_URL}/quote?codes=${codes.join(',')}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(6000),
  })
  if (!res.ok) throw new Error(`tdx serve ${res.status}`)
  const data = (await res.json()) as TdxQuote[]
  return data.map(mapTdxQuote)
}

function marketName(market: string): string {
  return market === 'sh' ? 'SSE' : market === 'sz' ? 'SZSE' : market === 'bj' ? 'BSE' : market
}

/** 全市场/报价板用 Quote：保留真实成交额，供 A 股行情摘要展示。 */
export function mapTdxToQuote(q: TdxQuote): Quote {
  return {
    symbol: q.code + marketSuffix(q.market),
    name: q.name ?? '',
    market: marketName(q.market),
    price: n(q.price),
    prevClose: n(q.prevClose),
    open: n(q.open),
    high: n(q.high),
    low: n(q.low),
    volume: n(q.volume),
    amount: n(q.amount),
    universe: 'cn',
  }
}

/** 全市场快照：serve /allquotes → Quote[]（~5200 只）。serve 不可达抛错。 */
export async function fetchTdxAllQuotes(): Promise<Quote[]> {
  const res = await fetch(`${TDX_SERVE_URL}/allquotes`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
  })
  if (!res.ok) throw new Error(`tdx allquotes ${res.status}`)
  const data = (await res.json()) as TdxQuote[]
  return data.map(mapTdxToQuote).filter((q) => q.price > 0)
}
export type TdxTick = { time: string; eventTime?: number; price: number; volume: number; direction: number }

/** 逐笔成交：serve /trade?code= → tick[]（最近~300 笔，direction 1买/-1卖/0中性）。 */
export async function fetchTdxTrades(symbol: string): Promise<TdxTick[]> {
  const code = symbol.replace(/\.(SS|SZ|BJ)$/i, '')
  if (!/^\d{6}$/.test(code)) return []
  const res = await fetch(`${TDX_SERVE_URL}/trade?code=${code}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(6000),
  })
  if (!res.ok) throw new Error(`tdx trade ${res.status}`)
  const data = (await res.json()) as { items?: unknown[] } | unknown[]
  const items = (Array.isArray(data) ? data : (data.items ?? [])) as Array<Record<string, unknown>>
  return items.map((t) => {
    const eventTime = parseTradeEventTime(t.eventTime ?? t.timestamp ?? t.ts ?? t.time)
    return {
      time: String(t.time ?? ''),
      ...(eventTime === undefined ? {} : { eventTime }),
      price: n(t.price as string | number),
      volume: Math.round(n(t.volume as string | number)),
      direction: Math.trunc(n(t.direction as string | number)),
    }
  })
}

/** serve 健康探测（/health）；不可达返回 null，供 /api/aquote 决定是否回落新浪。 */
export async function tdxServeHealth(): Promise<{ ok: boolean; universe_size: number; market_open: boolean } | null> {
  try {
    const res = await fetch(`${TDX_SERVE_URL}/health`, { cache: 'no-store', signal: AbortSignal.timeout(2000) })
    if (!res.ok) return null
    return (await res.json()) as { ok: boolean; universe_size: number; market_open: boolean }
  } catch {
    return null
  }
}
