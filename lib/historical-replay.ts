// 历史 Bar Replay 会话（Phase 3.2）——独立于 kd-feed 的 seq 回放，两套时钟不混。
//
// kd-feed 的 enterReplay/stepReplay 是"回看 fixture 合成历史"，本模块回放**真实历史 bar**
// （klines + aggTrades，经我们自己的 /api/klines、/api/agg-trades 代理端点拿到，浏览器不直连 Binance）。
//
// 设计（镜像 lib/kd-feed.ts 的状态存储模式）：
//   - 模块级单例 store + subscribe/notify，面板用 subscribeHistoricalReplay 订阅、用
//     getHistoricalReplayState 取快照；不持有自己的定时器语义（play 用 setInterval，测试用 fake timers）；
//   - 全部 read 路径返回 copy（candles/aggTrades 切片是新的数组），写入路径显式 notify；
//   - 证据链诚实：aggTrades 命中服务端截断（aggTradesTruncated）时，面板必须标注"足迹不完整"；
//     klines 只有 OHLC 时，足迹回退为"空档位" bar（levels 为空数组，不伪造 bid/ask 量）。
//   - startHistoricalReplay 接受 fetchImpl 注入，单测喂 mock fetch 即可确定性验证。

import type { Candle } from './market-data'
import {
  intervalSpanMs,
  resolveExchangeSymbol,
  validateReplayInterval,
  type ReplayInterval,
} from './historical-klines'
import type { AggTrade } from './historical-klines'
import type { FootprintBar, TradePrint } from './orderflow-data'
import { aggregateTradesToFootprintBars } from './orderflow-live'

export type HistoricalReplayStatus = 'idle' | 'loading' | 'ready' | 'playing' | 'error'

export type HistoricalReplayState = {
  status: HistoricalReplayStatus
  /** KATANAview 规范代码（'BTC-USDT'） */
  symbol: string
  exchangeSymbol: string | null
  interval: ReplayInterval | null
  candles: readonly Candle[]
  aggTrades: readonly AggTrade[]
  /** 服务端 aggTrades 截断标记——足迹将不完整 */
  aggTradesTruncated: boolean
  /** 当前可见窗口的**末尾** bar 下标（含） */
  cursor: number
  /** 窗口条数（加载时传入；seek/播放不改变它） */
  windowBars: number
  /** 播放步进间隔（毫秒） */
  speedMs: number
  source: 'binance-usds-m-futures'
  /** 单调版本号——React 订阅方靠它触发重渲染 */
  sequence: number
  error?: string
}

export type HistoricalReplayInput = {
  symbol: string
  interval: ReplayInterval
  /** 窗口条数（1..1000，服务端也会校验） */
  windowBars?: number
  /** 回放范围的末端（毫秒），默认现在 */
  endTimeMs?: number
  /** 播放步进间隔（毫秒），默认 1000 */
  speedMs?: number
  fetchImpl?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
}

const DEFAULT_WINDOW_BARS = 200
const DEFAULT_SPEED_MS = 1000
const KLINE_ENDPOINT = '/api/klines'
const AGG_TRADES_ENDPOINT = '/api/agg-trades'

function idleState(): HistoricalReplayState {
  return {
    status: 'idle',
    symbol: '',
    exchangeSymbol: null,
    interval: null,
    candles: [],
    aggTrades: [],
    aggTradesTruncated: false,
    cursor: -1,
    windowBars: DEFAULT_WINDOW_BARS,
    speedMs: DEFAULT_SPEED_MS,
    source: 'binance-usds-m-futures',
    sequence: 0,
  }
}

let state: HistoricalReplayState = idleState()
const subs = new Set<(s: HistoricalReplayState) => void>()
let playTimer: ReturnType<typeof setInterval> | null = null

function notify(): void {
  state = { ...state, sequence: state.sequence + 1 }
  for (const cb of subs) cb(state)
}

function clearPlayTimer(): void {
  if (playTimer !== null) {
    clearInterval(playTimer)
    playTimer = null
  }
}

export function getHistoricalReplayState(): HistoricalReplayState {
  return state
}

/** 面板/控制条订阅回放状态；返回退订函数。 */
export function subscribeHistoricalReplay(cb: (s: HistoricalReplayState) => void): () => void {
  subs.add(cb)
  return () => {
    subs.delete(cb)
  }
}

/** 拉取 klines + aggTrades（均走我们自己的端点），成功置 ready 并停在首个窗口。 */
export async function startHistoricalReplay(input: HistoricalReplayInput): Promise<void> {
  const interval = validateReplayInterval(input.interval)
  const resolved = resolveExchangeSymbol(input.symbol)
  if (!interval || !resolved) {
    state = { ...idleState(), status: 'error', symbol: input.symbol, error: !interval ? `unsupported interval ${input.interval}` : `unsupported symbol ${input.symbol}` }
    notify()
    return
  }
  const windowBars = Math.max(1, Math.min(1000, Math.floor(input.windowBars ?? DEFAULT_WINDOW_BARS)))
  const speedMs = Math.max(50, Math.floor(input.speedMs ?? DEFAULT_SPEED_MS))
  const fetchImpl = input.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))
  const endTimeMs = input.endTimeMs ?? Date.now()
  const startTimeMs = endTimeMs - intervalSpanMs(interval, windowBars)

  state = {
    ...idleState(),
    status: 'loading',
    symbol: resolved.canonical,
    exchangeSymbol: resolved.exchange,
    interval,
    windowBars,
    speedMs,
  }
  notify()

  try {
    const klinesResponse = await fetchImpl(
      `${KLINE_ENDPOINT}?symbol=${encodeURIComponent(input.symbol)}&interval=${encodeURIComponent(interval)}&bars=${windowBars}&endTime=${encodeURIComponent(String(endTimeMs))}`,
      { cache: 'no-store', headers: { accept: 'application/json' } },
    )
    if (!klinesResponse.ok) {
      let detail = `klines HTTP ${klinesResponse.status}`
      try {
        const errorBody = (await klinesResponse.json()) as { error?: string; status?: string }
        detail = `${errorBody?.status ?? 'HTTP'}${errorBody?.error ? `: ${errorBody.error}` : ''}`
      } catch {
        // 保底用 HTTP 码
      }
      throw new Error(detail)
    }
    const klinesBody = (await klinesResponse.json()) as {
      candles?: unknown
      status?: string
      error?: string
    }
    if (klinesBody.status !== 'LIVE') throw new Error(klinesBody.error ?? 'klines unavailable')
    if (!Array.isArray(klinesBody.candles)) throw new Error('invalid klines response')
    const candles = klinesBody.candles as Candle[]

    let aggTrades: AggTrade[] = []
    let aggTradesTruncated = false
    const aggResponse = await fetchImpl(
      `${AGG_TRADES_ENDPOINT}?symbol=${encodeURIComponent(input.symbol)}&startTime=${encodeURIComponent(String(startTimeMs))}&endTime=${encodeURIComponent(String(endTimeMs))}&limit=1000`,
      { cache: 'no-store', headers: { accept: 'application/json' } },
    )
    if (aggResponse.ok) {
      const aggBody = (await aggResponse.json()) as { trades?: unknown; truncated?: boolean }
      if (Array.isArray(aggBody.trades)) {
        aggTrades = aggBody.trades as AggTrade[]
        aggTradesTruncated = Boolean(aggBody.truncated)
      }
    }
    // aggTrades 失败不阻断 klines 回放——足迹侧诚实留空即可

    if (candles.length === 0) {
      state = { ...idleState(), status: 'error', symbol: input.symbol, interval, windowBars, speedMs, error: 'no klines returned for range' }
      notify()
      return
    }
    const sortedCandles = [...candles].sort((a, b) => a.time - b.time)
    const cursor = Math.min(windowBars, sortedCandles.length) - 1
    state = {
      ...state,
      status: 'ready',
      candles: sortedCandles,
      aggTrades: [...aggTrades].sort((a, b) => a.time - b.time),
      aggTradesTruncated,
      cursor,
    }
    notify()
  } catch (error) {
    clearPlayTimer()
    state = {
      ...idleState(),
      status: 'error',
      symbol: input.symbol,
      interval,
      windowBars,
      speedMs,
      error: error instanceof Error ? error.message : 'historical replay failed',
    }
    notify()
  }
}

function advanceCursor(delta: number): void {
  if (state.status !== 'ready' && state.status !== 'playing') return
  if (state.candles.length === 0) return
  const maxCursor = state.candles.length - 1
  const next = Math.max(0, Math.min(maxCursor, state.cursor + delta))
  if (next === state.cursor) {
    // 已到末尾：停止播放，停留在 ready
    if (state.status === 'playing') {
      clearPlayTimer()
      state = { ...state, status: 'ready' }
      notify()
    }
    return
  }
  const reachedEnd = next >= maxCursor
  state = { ...state, cursor: next }
  if (reachedEnd) {
    clearPlayTimer()
    state = { ...state, status: 'ready' }
  }
  notify()
}

export function playHistoricalReplay(): void {
  if (state.status !== 'ready' && state.status !== 'playing') return
  if (state.candles.length === 0 || state.cursor >= state.candles.length - 1) return
  clearPlayTimer()
  state = { ...state, status: 'playing' }
  notify()
  playTimer = setInterval(() => advanceCursor(1), state.speedMs)
}

export function pauseHistoricalReplay(): void {
  if (state.status !== 'playing') return
  clearPlayTimer()
  state = { ...state, status: 'ready' }
  notify()
}

/** 运行中调整播放步进间隔（毫秒）。不重启会话、不动游标；播放中会按新间隔重排定时器。 */
export function setHistoricalReplaySpeed(speedMs: number): void {
  if (state.status !== 'ready' && state.status !== 'playing') return
  const clamped = Math.max(50, Math.floor(speedMs))
  if (clamped === state.speedMs) return
  state = { ...state, speedMs: clamped }
  if (state.status === 'playing') {
    clearPlayTimer()
    playTimer = setInterval(() => advanceCursor(1), clamped)
  }
  notify()
}

export function stepHistoricalReplay(steps = 1): void {
  const n = Math.max(-9999, Math.min(9999, Math.floor(steps)))
  clearPlayTimer()
  if (state.status === 'playing') state = { ...state, status: 'ready' }
  advanceCursor(n)
}

/** 把游标移到进度百分比位置（0..100），停止播放。 */
export function seekHistoricalReplayPct(pct: number): void {
  if (state.candles.length === 0) return
  const clamped = Math.max(0, Math.min(100, pct))
  clearPlayTimer()
  if (state.status === 'playing') state = { ...state, status: 'ready' }
  const target = Math.round((clamped / 100) * (state.candles.length - 1))
  state = { ...state, cursor: target }
  notify()
}

export function exitHistoricalReplay(): void {
  clearPlayTimer()
  state = idleState()
  notify()
}

/** 供测试在用例之间隔离全局回放状态。 */
export function resetHistoricalReplayForTest(): void {
  clearPlayTimer()
  state = idleState()
}

/* ---------- 派生只读视图（全部返回 copy） ---------- */

/** 当前可见窗口的 bar 下标区间 [windowStart, cursor]。 */
export function replayWindowRange(s: HistoricalReplayState): { start: number; end: number } {
  if (s.candles.length === 0) return { start: 0, end: -1 }
  const end = Math.max(0, Math.min(s.candles.length - 1, s.cursor))
  const start = Math.max(0, end + 1 - s.windowBars)
  return { start, end }
}

/** 可见窗口的 K 线（价格图用）——返回深拷贝，调用方改动不影响内部状态。 */
export function replayWindowCandles(s: HistoricalReplayState): Candle[] {
  const { start, end } = replayWindowRange(s)
  return end < start ? [] : s.candles.slice(start, end + 1).map((c) => ({ ...c }))
}

/** AggTrade → 与 live 成交同构的 TradePrint（供 aggregateTradesToFootprintBars 复用）。 */
export function aggTradeToPrint(t: AggTrade): TradePrint {
  return {
    id: t.id,
    time: new Date(t.time * 1000).toISOString().slice(11, 19),
    eventTime: t.time * 1000,
    price: t.price,
    size: t.qty,
    side: t.side,
    direction: t.side === 'buy' ? 1 : -1,
  }
}

/** klines 只有 OHLC——映射成"空档位"足迹 bar（levels 空数组，不伪造 bid/ask 量）。 */
export function klinesToFootprintBars(candles: readonly Candle[]): FootprintBar[] {
  return candles.map((c) => ({
    time: c.time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    levels: [],
    totalVolume: c.volume,
    delta: 0,
    bidVolume: 0,
    askVolume: 0,
    pocPrice: c.close,
    pocVolume: 0,
  }))
}

/**
 * 可见窗口的足迹 bar（订单流图用）：优先 aggTrades 聚合（1 分钟粒度，plan 文档化局限）；
 * 无 aggTrades 时回退空档位 klines。tick 对齐传入价的推断 tick。
 */
export function replayWindowFootprintBars(s: HistoricalReplayState, tick: number): FootprintBar[] {
  const { start, end } = replayWindowRange(s)
  if (end < start) return []
  const candles = s.candles.slice(start, end + 1)
  if (s.aggTrades.length === 0 || candles.length === 0) return klinesToFootprintBars(candles)
  const fromTime = candles[0].time
  const toTime = candles[candles.length - 1].time
  const prints: TradePrint[] = []
  for (const t of s.aggTrades) {
    if (t.time >= fromTime && t.time <= toTime) prints.push(aggTradeToPrint(t))
  }
  if (prints.length === 0) return klinesToFootprintBars(candles)
  // aggregateTradesToFootprintBars 期望 newest-first（live 适配器语义），历史数据升序 → 反转为 new-first
  prints.reverse()
  const bars = aggregateTradesToFootprintBars(prints, tick, Date.now(), s.windowBars)
  return bars.length > 0 ? bars : klinesToFootprintBars(candles)
}
