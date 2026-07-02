// PlaybackSource —— 唯一数据源引擎。
//
// 单一内部循环驱动所有频道（面板绝不自建 setInterval）：
//   loop → 推进 clock（受 speed 影响）→ seq++ → 逐标的更新状态 → 分发订阅回调。
// 接口与真实 kd-core 对齐：未来替换为 WebSocket 源时保持 subscribe/emit 形态即可。

import type { Candle, NewsItem, Timeframe } from '@/lib/market-data'
import { INITIAL_NEWS, NEWS_POOL } from '@/lib/market-data'
import {
  DEFAULT_SYMBOL,
  getMeta,
  seedBook,
  seedCandles,
  seedTrades,
} from './fixtures'
import type {
  BookLevel,
  Channel,
  Handler,
  MessageFor,
  OrderbookMsg,
  QuoteMsg,
  SourceQuality,
  SourceStatusMsg,
  SubscriptionKey,
  TradePrint,
  TradesMsg,
  Unsubscribe,
} from './types'

interface SymbolState {
  meta: ReturnType<typeof getMeta>
  last: number
  open: number
  high: number
  low: number
  volume: number
  bids: BookLevel[]
  asks: BookLevel[]
  trades: TradePrint[]
  candles: Record<string, Candle[]> // timeframe → series
}

function keyOf(k: SubscriptionKey): string {
  return `${k.channel}|${k.symbol ?? '*'}|${k.timeframe ?? '*'}`
}

const BASE_INTERVAL = 650 // ms，基准循环间隔（speed=1）

export class PlaybackSource {
  private handlers = new Map<string, Set<Handler<Channel>>>()
  private symbols = new Map<string, SymbolState>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false

  private seq = 0
  private speed = 1
  private quality: SourceQuality = 'realtime'
  private clock = Date.now()
  private startedAt = Date.now()
  private tickCount = 0
  private lastRateStamp = Date.now()
  private lastRateSeq = 0
  private msgRate = 0

  private news: NewsItem[] = [...INITIAL_NEWS]
  private newsCursor = 0

  /* ---------- 订阅 ---------- */

  subscribe<C extends Channel>(
    key: SubscriptionKey & { channel: C },
    handler: Handler<C>,
  ): Unsubscribe {
    if (key.symbol) this.ensureSymbol(key.symbol)
    const k = keyOf(key)
    let set = this.handlers.get(k)
    if (!set) {
      set = new Set()
      this.handlers.set(k, set)
    }
    set.add(handler as Handler<Channel>)

    // 立即回放当前快照，避免面板空窗
    queueMicrotask(() => this.emitSnapshot(key, handler))

    return () => {
      const s = this.handlers.get(k)
      if (s) {
        s.delete(handler as Handler<Channel>)
        if (s.size === 0) this.handlers.delete(k)
      }
    }
  }

  /* ---------- 控制 ---------- */

  start() {
    if (this.running) return
    this.running = true
    this.startedAt = Date.now()
    this.loop()
  }

  stop() {
    this.running = false
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  setSpeed(mult: number) {
    this.speed = Math.max(0.25, Math.min(8, mult))
    this.publishStatus()
  }

  getSpeed() {
    return this.speed
  }

  setQuality(q: SourceQuality) {
    this.quality = q
    this.publishStatus()
  }

  isRunning() {
    return this.running
  }

  activeSymbols(): string[] {
    return [...this.symbols.keys()]
  }

  /* ---------- 内部：符号状态 ---------- */

  private ensureSymbol(symbol: string) {
    if (this.symbols.has(symbol)) return
    const meta = getMeta(symbol)
    const { bids, asks } = seedBook(symbol, meta.base)
    const trades = seedTrades(symbol, meta.base)
    this.symbols.set(symbol, {
      meta,
      last: meta.base,
      open: meta.base * 0.999,
      high: meta.base * 1.004,
      low: meta.base * 0.996,
      volume: meta.lotVol * 12000,
      bids,
      asks,
      trades,
      candles: {},
    })
  }

  private candlesFor(symbol: string, timeframe: Timeframe): Candle[] {
    const st = this.symbols.get(symbol)!
    if (!st.candles[timeframe]) {
      st.candles[timeframe] = seedCandles(symbol, timeframe)
    }
    return st.candles[timeframe]
  }

  /* ---------- 循环 ---------- */

  private loop = () => {
    if (!this.running) return
    this.tick()
    const interval = BASE_INTERVAL / this.speed
    this.timer = setTimeout(this.loop, interval)
  }

  private tick() {
    this.seq++
    this.tickCount++
    const stepMs = BASE_INTERVAL // 模拟时钟按基准步进（与真实时间解耦）
    this.clock += stepMs

    for (const [symbol, st] of this.symbols) {
      this.advanceSymbol(symbol, st)
    }

    // 资讯：约每 12 个 tick 推一条
    if (this.tickCount % 12 === 0) this.pushNews()

    // 消息速率统计
    const now = Date.now()
    if (now - this.lastRateStamp >= 1000) {
      this.msgRate = Math.round(
        ((this.seq - this.lastRateSeq) * 1000) / (now - this.lastRateStamp),
      )
      this.lastRateStamp = now
      this.lastRateSeq = this.seq
    }
    this.publishStatus()
  }

  private advanceSymbol(symbol: string, st: SymbolState) {
    const meta = st.meta
    // 价格随机游走
    const vol = meta.asset === 'perp' ? 0.0012 : 0.0009
    const drift = (Math.random() - 0.5) * 2 * vol
    const prevLast = st.last
    st.last = Math.max(meta.tick, st.last * (1 + drift))
    st.high = Math.max(st.high, st.last)
    st.low = Math.min(st.low, st.last)
    const tradedSize = Math.floor(meta.lotVol * (0.2 + Math.random() * 2.5))
    st.volume += tradedSize

    // 盘口重建（围绕最新价）
    const book = this.rebuildBook(symbol, st.last)
    st.bids = book.bids
    st.asks = book.asks

    // 逐笔成交
    const side: 'buy' | 'sell' = st.last >= prevLast ? 'buy' : 'sell'
    const print: TradePrint = {
      id: `${symbol}-${this.seq}`,
      ts: this.clock,
      price: +st.last.toFixed(meta.tick < 1 ? 2 : 1),
      size: tradedSize,
      side,
      aggressive: Math.random() > 0.35,
    }
    st.trades = [print, ...st.trades].slice(0, 200)

    // 分发 quote / orderbook / trades
    this.publishQuote(symbol, st, prevLast)
    this.publishBook(symbol, st)
    this.publishTrades(symbol, [print])

    // 分发 candle（更新已订阅的时间框最新一根）
    for (const tf of Object.keys(st.candles) as Timeframe[]) {
      this.publishCandle(symbol, st, tf)
    }
  }

  private rebuildBook(symbol: string, mid: number): { bids: BookLevel[]; asks: BookLevel[] } {
    const meta = getMeta(symbol)
    const bids: BookLevel[] = []
    const asks: BookLevel[] = []
    let cb = 0
    let ca = 0
    const dp = meta.tick < 1 ? 2 : 1
    for (let i = 0; i < 12; i++) {
      const bp = +(mid - (i + 1) * meta.tick * (1 + Math.floor(Math.random() * 3))).toFixed(dp)
      const ap = +(mid + (i + 1) * meta.tick * (1 + Math.floor(Math.random() * 3))).toFixed(dp)
      const bs = Math.floor(meta.lotVol * (0.4 + Math.random() * 3.2))
      const as = Math.floor(meta.lotVol * (0.4 + Math.random() * 3.2))
      cb += bs
      ca += as
      bids.push({ price: bp, size: bs, cumulative: cb })
      asks.push({ price: ap, size: as, cumulative: ca })
    }
    return { bids, asks }
  }

  /* ---------- 消息构建 & 分发 ---------- */

  private buildQuote(symbol: string, st: SymbolState): QuoteMsg {
    const meta = st.meta
    const bid = st.bids[0]?.price ?? st.last - meta.tick
    const ask = st.asks[0]?.price ?? st.last + meta.tick
    const change = st.last - meta.prevClose
    return {
      symbol,
      last: st.last,
      prevClose: meta.prevClose,
      open: st.open,
      high: st.high,
      low: st.low,
      bid,
      ask,
      bidSize: st.bids[0]?.size ?? 0,
      askSize: st.asks[0]?.size ?? 0,
      volume: st.volume,
      change,
      changePct: (change / meta.prevClose) * 100,
      ts: this.clock,
      seq: this.seq,
    }
  }

  private buildBook(symbol: string, st: SymbolState): OrderbookMsg {
    const bestBid = st.bids[0]?.price ?? 0
    const bestAsk = st.asks[0]?.price ?? 0
    const bidVol = st.bids.reduce((a, b) => a + b.size, 0)
    const askVol = st.asks.reduce((a, b) => a + b.size, 0)
    return {
      symbol,
      bids: st.bids,
      asks: st.asks,
      spread: +(bestAsk - bestBid).toFixed(4),
      midpoint: +((bestAsk + bestBid) / 2).toFixed(4),
      imbalance: bidVol + askVol > 0 ? +((bidVol - askVol) / (bidVol + askVol)).toFixed(3) : 0,
      seq: this.seq,
    }
  }

  private publishQuote(symbol: string, st: SymbolState, _prev: number) {
    this.dispatch({ channel: 'quote', symbol }, this.buildQuote(symbol, st))
  }

  private publishBook(symbol: string, st: SymbolState) {
    this.dispatch({ channel: 'orderbook.l2', symbol }, this.buildBook(symbol, st))
  }

  private publishTrades(symbol: string, prints: TradePrint[]) {
    const msg: TradesMsg = { symbol, prints, seq: this.seq }
    this.dispatch({ channel: 'trades', symbol }, msg)
  }

  private publishCandle(symbol: string, st: SymbolState, timeframe: Timeframe) {
    const series = this.candlesFor(symbol, timeframe)
    const lastCandle = series[series.length - 1]
    // 用最新价更新当前根的 close/high/low
    const updated: Candle = {
      ...lastCandle,
      close: +st.last.toFixed(st.meta.tick < 1 ? 2 : 1),
      high: Math.max(lastCandle.high, st.last),
      low: Math.min(lastCandle.low, st.last),
    }
    series[series.length - 1] = updated
    this.dispatch(
      { channel: 'candle', symbol, timeframe },
      {
        symbol,
        timeframe,
        candles: series,
        last: updated,
        appended: false,
        seq: this.seq,
      },
    )
  }

  private pushNews() {
    const tmpl = NEWS_POOL[this.newsCursor % NEWS_POOL.length]
    this.newsCursor++
    const now = new Date()
    const item: NewsItem = {
      id: `live-${this.seq}`,
      headline: tmpl.headline,
      source: tmpl.source,
      tag: tmpl.tag,
      time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
    }
    this.news = [item, ...this.news].slice(0, 60)
    this.dispatch({ channel: 'news' }, { items: this.news, latest: item, seq: this.seq })
  }

  private buildStatus(): SourceStatusMsg {
    return {
      mode: this.running ? 'fixture-playback' : 'paused',
      seq: this.seq,
      speed: this.speed,
      quality: this.quality,
      latencyMs: this.quality === 'realtime' ? 12 : this.quality === 'delayed' ? 850 : 2400,
      clock: this.clock,
      symbols: this.activeSymbols(),
      msgRate: this.msgRate,
      uptimeSec: Math.floor((Date.now() - this.startedAt) / 1000),
    }
  }

  private publishStatus() {
    this.dispatch({ channel: 'source.status' }, this.buildStatus())
  }

  private dispatch<C extends Channel>(key: SubscriptionKey & { channel: C }, msg: MessageFor<C>) {
    const set = this.handlers.get(keyOf(key))
    if (!set) return
    for (const h of set) (h as Handler<C>)(msg)
  }

  /* ---------- 快照回放（新订阅立即拿到当前值） ---------- */

  private emitSnapshot<C extends Channel>(
    key: SubscriptionKey & { channel: C },
    handler: Handler<C>,
  ) {
    if (key.channel === 'source.status') {
      ;(handler as Handler<'source.status'>)(this.buildStatus())
      return
    }
    if (key.channel === 'news') {
      ;(handler as Handler<'news'>)({ items: this.news, seq: this.seq })
      return
    }
    if (!key.symbol) return
    this.ensureSymbol(key.symbol)
    const st = this.symbols.get(key.symbol)!
    switch (key.channel) {
      case 'quote':
        ;(handler as Handler<'quote'>)(this.buildQuote(key.symbol, st))
        break
      case 'orderbook.l2':
        ;(handler as Handler<'orderbook.l2'>)(this.buildBook(key.symbol, st))
        break
      case 'trades':
        ;(handler as Handler<'trades'>)({
          symbol: key.symbol,
          prints: st.trades.slice(0, 40),
          seq: this.seq,
        })
        break
      case 'candle': {
        const tf = (key.timeframe ?? '1D') as Timeframe
        const series = this.candlesFor(key.symbol, tf)
        ;(handler as Handler<'candle'>)({
          symbol: key.symbol,
          timeframe: tf,
          candles: series,
          last: series[series.length - 1],
          appended: false,
          seq: this.seq,
        })
        break
      }
    }
  }
}

// 单例：整个应用共享一个数据源
let singleton: PlaybackSource | null = null
export function getPlaybackSource(): PlaybackSource {
  if (!singleton) {
    singleton = new PlaybackSource()
    // 预热默认标的
    singleton.subscribe({ channel: 'quote', symbol: DEFAULT_SYMBOL }, () => {})
  }
  return singleton
}
