// 服务端 Binance 历史数据代理的纯逻辑层（Phase 3.2 历史 Bar Replay）。
//
// 与 alternative-data-market 的 createBinanceKlineSource（timeframe→interval 映射、asOf 单次查询）
// 不同，本模块面向"回放"：任意 binance interval + startTime/endTime 范围查询，按需分批拉取，
// 并把 aggTrades 解成可聚合进足迹图的事件。浏览器永远只打我们自己的 /api/klines、/api/agg-trades
// 两个端点；这里只在服务端进程内被 route.ts 消费。
//
// 铁律：
//   1. 纯数据 + 可注入 fetch —— 无 React、无 DOM，单测喂 mock fetch 即可确定性验证；
//   2. 严格校验，绝不把 Binance 的脏行透传给前端（对齐 parseBinanceKlines 的严格度）；
//   3. 有界：每批 ≤1000、总批次数 ≤ MAX_BATCHES、aggTrades 总量 ≤ MAX_AGG_TRADES，超限即截断并标记。

import type { Candle } from './market-data'
import { parseBinanceKlines } from './alternative-data-market'
import { normalizeCryptoSymbol, toBinanceSymbol, type FetchLike } from './market-data-real-sources'

export const BINANCE_KLINE_HISTORY_URL = 'https://fapi.binance.com/fapi/v1/klines'
export const BINANCE_AGG_TRADES_URL = 'https://fapi.binance.com/fapi/v1/aggTrades'
export const HISTORICAL_KLINES_SOURCE = 'binance-usds-m-futures'
export const HISTORICAL_AGGTRADES_SOURCE = 'binance-usds-m-futures'

/** 回放支持的 interval 白名单——同一批次的"每根 bar 毫秒跨度"，用于把 bars 数换算成时间范围。 */
export const REPLAY_INTERVALS = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
} as const

export type ReplayInterval = keyof typeof REPLAY_INTERVALS

export type HistoricalDataStatus = 'LIVE' | 'UNAVAILABLE'

/** Binance 聚合成交（aggTrade）——aggTrades 端点的单行，含主动方标记（m=true 主动卖）。 */
export type AggTrade = {
  id: number
  /** 成交时刻（UTC 秒） */
  time: number
  price: number
  qty: number
  side: 'buy' | 'sell'
  firstTradeId: number
  lastTradeId: number
}

/** 一次 aggTrades 批量拉取（1000/req 内）的严格解析结果 */
export type AggTradeBatch = {
  trades: AggTrade[]
  /** 本批第一笔聚合 id；用于游标续拉 */
  fromId: number | null
  toId: number | null
}

export type KlinesRangeResult = {
  status: HistoricalDataStatus
  symbol: string
  interval: ReplayInterval
  candles: readonly Candle[]
  fetchedAt: string
  source: typeof HISTORICAL_KLINES_SOURCE
  error?: string
}

export type AggTradesRangeResult = {
  status: HistoricalDataStatus
  symbol: string
  trades: readonly AggTrade[]
  fetchedAt: string
  source: typeof HISTORICAL_AGGTRADES_SOURCE
  /** 命中 MAX_AGG_TRADES 截断时为 true——足迹将不完整，前端需诚实标注 */
  truncated: boolean
  error?: string
}

export type FetchOptions = {
  fetchImpl?: FetchLike
  timeoutMs?: number
  /** aggTrades 截断上限（默认 MAX_AGG_TRADES；测试可调小以确定性验证截断路径） */
  maxAggTrades?: number
}

const MAX_BATCH_SIZE = 1000
const MAX_BATCHES = 50
const MAX_AGG_TRADES = 20_000
const DEFAULT_TIMEOUT_MS = 8_000

function numberAt(value: unknown, label: string, positive = false): number {
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`${label} is invalid`)
  const output = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(output) || (positive && output <= 0)) throw new Error(`${label} is invalid`)
  return output
}

function integerAt(value: unknown, label: string): number {
  const output = numberAt(value, label)
  if (!Number.isInteger(output) || output < 0) throw new Error(`${label} is invalid`)
  return output
}

function isReplayInterval(value: string): value is ReplayInterval {
  return Object.prototype.hasOwnProperty.call(REPLAY_INTERVALS, value)
}

export function validateReplayInterval(value: string | null): ReplayInterval | null {
  return value !== null && isReplayInterval(value) ? value : null
}

/** 把 KATANAview 的 'BTC-USDT' 归一化到 Binance 交换代码；不支持/无法识别返回 null（前端显示 UNSUPPORTED）。 */
export function resolveExchangeSymbol(symbol: string): { canonical: string; exchange: string } | null {
  const canonical = normalizeCryptoSymbol(symbol)
  if (!canonical) return null
  const exchange = toBinanceSymbol(canonical)
  if (!exchange) return null
  return { canonical, exchange }
}

async function fetchJson(
  url: string,
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeoutSignal = new Promise<Response>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error('request timeout'))
      }, timeoutMs)
    })
    const response = await Promise.race([
      fetchImpl(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      }),
      timeoutSignal,
    ])
    if (!response.ok) throw new Error(`upstream HTTP ${response.status}`)
    return response.json()
  } finally {
    clearTimeout(timer)
  }
}

/** 把 bars 数量换算成本批次应当拉取的时间范围（毫秒）。 */
export function intervalSpanMs(interval: ReplayInterval, bars: number): number {
  return REPLAY_INTERVALS[interval] * bars
}

/** 拉取一段 klines 范围（升序），按 1000/批自动分批。空范围返回空数组（LIVE，无烛不视为失败）。 */
export async function fetchKlinesRange(
  input: {
    symbol: string
    interval: ReplayInterval
    /** 毫秒 */
    startTime: number
    /** 毫秒 */
    endTime: number
    limit?: number
  },
  options: FetchOptions = {},
): Promise<KlinesRangeResult> {
  const resolved = resolveExchangeSymbol(input.symbol)
  if (!resolved) {
    return {
      status: 'UNAVAILABLE',
      symbol: input.symbol,
      interval: input.interval,
      candles: [],
      fetchedAt: new Date().toISOString(),
      source: HISTORICAL_KLINES_SOURCE,
      error: 'unsupported kline symbol',
    }
  }
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = Math.max(1, Math.floor(options.timeoutMs ?? DEFAULT_TIMEOUT_MS))
  const batchLimit = Math.max(1, Math.min(MAX_BATCH_SIZE, Math.floor(input.limit ?? MAX_BATCH_SIZE)))
  const endpoint = process.env.BINANCE_KLINE_HISTORY_URL ?? BINANCE_KLINE_HISTORY_URL

  const candles: Candle[] = []
  let from = Math.min(input.startTime, input.endTime)
  const end = Math.max(input.startTime, input.endTime)
  let batches = 0
  while (from <= end && batches < MAX_BATCHES) {
    const batchStart = from
    const url = `${endpoint}?symbol=${encodeURIComponent(resolved.exchange)}&interval=${encodeURIComponent(input.interval)}&startTime=${encodeURIComponent(String(from))}&endTime=${encodeURIComponent(String(end))}&limit=${batchLimit}`
    let payload: unknown
    try {
      payload = await fetchJson(url, fetchImpl, timeoutMs)
    } catch (error) {
      return {
        status: 'UNAVAILABLE',
        symbol: input.symbol,
        interval: input.interval,
        candles,
        fetchedAt: new Date().toISOString(),
        source: HISTORICAL_KLINES_SOURCE,
        error: error instanceof Error ? error.message : 'kline request failed',
      }
    }
    // 空载荷 = 该范围已无更多数据（正常分页终点）。parseBinanceKlines 会把空数组判为错误，
    // 所以必须在解析前拦截——否则翻页尾批会误报 UNAVAILABLE。
    if (Array.isArray(payload) && payload.length === 0) break
    let parsed: Candle[]
    try {
      parsed = parseBinanceKlines(payload, input.symbol)
    } catch (error) {
      return {
        status: 'UNAVAILABLE',
        symbol: input.symbol,
        interval: input.interval,
        candles,
        fetchedAt: new Date().toISOString(),
        source: HISTORICAL_KLINES_SOURCE,
        error: error instanceof Error ? error.message : 'invalid kline payload',
      }
    }
    if (parsed.length === 0) break
    candles.push(...parsed)
    const lastTimeMs = parsed[parsed.length - 1].time * 1000
    // 进度检测：下一批起点必须严格推进。lastTimeMs==batchStart（秒级截断撞上本批起点）不算无进展——
    // 密集成交会把一批挤在同一秒内，这种必须继续拉，否则早停。
    const nextFrom = lastTimeMs + 1
    if (lastTimeMs >= end || nextFrom <= batchStart) break // 已达终点或 Binance 无更新数据
    from = nextFrom
    batches += 1
  }

  return {
    status: 'LIVE',
    symbol: input.symbol,
    interval: input.interval,
    candles,
    fetchedAt: new Date().toISOString(),
    source: HISTORICAL_KLINES_SOURCE,
  }
}

/** 严格解析单批 aggTrades 载荷（Binance `aggTrades` 数组行：a,p,q,f,l,T,m,M）。 */
export function parseBinanceAggTrades(payload: unknown): AggTradeBatch {
  if (!Array.isArray(payload)) throw new Error('invalid aggTrades payload')
  const trades: AggTrade[] = []
  let fromId: number | null = null
  let toId: number | null = null
  payload.forEach((row, index) => {
    if (!Array.isArray(row) || row.length < 7) throw new Error(`invalid aggTrade row ${index}`)
    const id = integerAt(row[0], `aggTrade[${index}].aggregateTradeId`)
    const price = numberAt(row[1], `aggTrade[${index}].price`, true)
    const qty = numberAt(row[2], `aggTrade[${index}].quantity`, true)
    const firstTradeId = integerAt(row[3], `aggTrade[${index}].firstTradeId`)
    const lastTradeId = integerAt(row[4], `aggTrade[${index}].lastTradeId`)
    const timeMs = numberAt(row[5], `aggTrade[${index}].time`, true)
    const buyerIsMaker = typeof row[6] === 'boolean' ? row[6] : null
    if (buyerIsMaker === null) throw new Error(`aggTrade[${index}].buyerIsMaker is invalid`)
    trades.push({
      id,
      time: Math.floor(timeMs / 1000),
      price,
      qty,
      side: buyerIsMaker ? 'sell' : 'buy',
      firstTradeId,
      lastTradeId,
    })
    if (fromId === null || id < fromId) fromId = id
    if (toId === null || id > toId) toId = id
  })
  trades.sort((a, b) => a.id - b.id)
  return { trades, fromId, toId }
}

/** 拉取一段 aggTrades 范围（升序），按 1000/批自动分批；命中 MAX_AGG_TRADES 即截断并置 truncated。 */
export async function fetchAggTradesRange(
  input: {
    symbol: string
    /** 毫秒 */
    startTime: number
    /** 毫秒 */
    endTime: number
    limit?: number
  },
  options: FetchOptions = {},
): Promise<AggTradesRangeResult> {
  const resolved = resolveExchangeSymbol(input.symbol)
  if (!resolved) {
    return {
      status: 'UNAVAILABLE',
      symbol: input.symbol,
      trades: [],
      fetchedAt: new Date().toISOString(),
      source: HISTORICAL_AGGTRADES_SOURCE,
      truncated: false,
      error: 'unsupported aggTrades symbol',
    }
  }
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = Math.max(1, Math.floor(options.timeoutMs ?? DEFAULT_TIMEOUT_MS))
  const maxAggTrades = Math.max(1, Math.floor(options.maxAggTrades ?? MAX_AGG_TRADES))
  const batchLimit = Math.max(1, Math.min(MAX_BATCH_SIZE, Math.floor(input.limit ?? MAX_BATCH_SIZE)))
  const endpoint = process.env.BINANCE_AGG_TRADES_URL ?? BINANCE_AGG_TRADES_URL

  const trades: AggTrade[] = []
  let from = Math.min(input.startTime, input.endTime)
  const end = Math.max(input.startTime, input.endTime)
  let truncated = false
  let batches = 0
  while (from <= end && batches < MAX_BATCHES) {
    if (trades.length + batchLimit > maxAggTrades) {
      truncated = true
      break
    }
    const batchStart = from
    const url = `${endpoint}?symbol=${encodeURIComponent(resolved.exchange)}&startTime=${encodeURIComponent(String(from))}&endTime=${encodeURIComponent(String(end))}&limit=${batchLimit}`
    let payload: unknown
    try {
      payload = await fetchJson(url, fetchImpl, timeoutMs)
    } catch (error) {
      return {
        status: 'UNAVAILABLE',
        symbol: input.symbol,
        trades,
        fetchedAt: new Date().toISOString(),
        source: HISTORICAL_AGGTRADES_SOURCE,
        truncated,
        error: error instanceof Error ? error.message : 'aggTrades request failed',
      }
    }
    let parsed: AggTradeBatch
    try {
      parsed = parseBinanceAggTrades(payload)
    } catch (error) {
      return {
        status: 'UNAVAILABLE',
        symbol: input.symbol,
        trades,
        fetchedAt: new Date().toISOString(),
        source: HISTORICAL_AGGTRADES_SOURCE,
        truncated,
        error: error instanceof Error ? error.message : 'invalid aggTrades payload',
      }
    }
    if (parsed.trades.length === 0) break
    trades.push(...parsed.trades)
    const lastTimeMs = parsed.trades[parsed.trades.length - 1].time * 1000
    // 进度检测同 klines：密集批次可能整批挤在同一秒，nextFrom 必须严格推进才继续
    const nextFrom = lastTimeMs + 1
    if (lastTimeMs >= end || nextFrom <= batchStart) break
    from = nextFrom
    batches += 1
  }

  return {
    status: 'LIVE',
    symbol: input.symbol,
    trades,
    fetchedAt: new Date().toISOString(),
    source: HISTORICAL_AGGTRADES_SOURCE,
    truncated,
  }
}
