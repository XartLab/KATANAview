// ATAS 风格订单流数据：盘口阶梯（DOM）+ 逐笔成交（Tape）
// 确定性种子生成，保证 SSR 与客户端首帧一致；跳动逻辑只在客户端 setInterval 内运行。

import { mulberry32 } from './market-data'
import type { FootprintBar, FootprintLevel, OrderBook } from '@/packages/ofc/src/types'

export type TradePrint = {
  id: number
  /** 展示时间，保留 HH:MM:SS 兼容现有 Tape/Footprint UI。 */
  time: string
  /** 真实成交事件的 Unix epoch（毫秒）；上游只给时分秒时保持缺失，不猜测日期。 */
  eventTime?: number
  price: number
  size: number
  side: 'buy' | 'sell' // 主动方向：buy = 打在卖一(主动买)，sell = 打在买一(主动卖)
  /** 原始提供方方向；0 表示 provider 无法判定主动方。 */
  direction?: -1 | 0 | 1
}

/** Provider-neutral level-2 snapshot. Quantities use the provider's native unit. */
export type L2Level = [price: number, size: number]

export type RealL2Provenance = string | null

export type RealL2Snapshot = {
  bids: L2Level[]
  asks: L2Level[]
  bestBid: number | null
  bestAsk: number | null
  spread: number | null
  /** Bid depth share across the supplied levels, expressed as 0..100%. */
  depthImbalancePct: number | null
  /** Epoch milliseconds from the provider event/snapshot, never client-observed time. */
  timestamp: number | null
  provenance: RealL2Provenance
}

export type RealL2Summary = Pick<
  RealL2Snapshot,
  'bestBid' | 'bestAsk' | 'spread' | 'depthImbalancePct' | 'timestamp' | 'provenance'
> & {
  bidDepth: number | null
  askDepth: number | null
}

export type RealL2SnapshotInput = {
  bids?: readonly (readonly [number, number])[]
  asks?: readonly (readonly [number, number])[]
  timestamp?: number | null
  provenance?: RealL2Provenance
}

function validL2Level(level: readonly [number, number]): level is L2Level {
  return Array.isArray(level) && Number.isFinite(level[0]) && level[0] > 0 && Number.isFinite(level[1]) && level[1] >= 0
}

/** Build a canonical best-first snapshot without inventing absent provider fields. */
export function createRealL2Snapshot(input: RealL2SnapshotInput): RealL2Snapshot {
  const bids = (input.bids ?? []).filter(validL2Level).map(([price, size]) => [price, size] as L2Level)
  const asks = (input.asks ?? []).filter(validL2Level).map(([price, size]) => [price, size] as L2Level)
  bids.sort((a, b) => b[0] - a[0])
  asks.sort((a, b) => a[0] - b[0])

  const bestBid = bids[0]?.[0] ?? null
  const bestAsk = asks[0]?.[0] ?? null
  const spread = bestBid !== null && bestAsk !== null ? +(bestAsk - bestBid).toFixed(6) : null
  const bidDepth = bids.reduce((sum, [, size]) => sum + size, 0)
  const askDepth = asks.reduce((sum, [, size]) => sum + size, 0)
  const totalDepth = bidDepth + askDepth
  return {
    bids,
    asks,
    bestBid,
    bestAsk,
    spread,
    depthImbalancePct: bids.length > 0 && asks.length > 0 && totalDepth > 0 ? (bidDepth / totalDepth) * 100 : null,
    timestamp: input.timestamp ?? null,
    provenance: input.provenance ?? null,
  }
}

export function summarizeRealL2(snapshot: RealL2Snapshot): RealL2Summary {
  const bidDepth = snapshot.bids.length > 0 ? snapshot.bids.reduce((sum, [, size]) => sum + size, 0) : null
  const askDepth = snapshot.asks.length > 0 ? snapshot.asks.reduce((sum, [, size]) => sum + size, 0) : null
  return {
    bestBid: snapshot.bestBid,
    bestAsk: snapshot.bestAsk,
    spread: snapshot.spread,
    depthImbalancePct: snapshot.depthImbalancePct,
    timestamp: snapshot.timestamp,
    provenance: snapshot.provenance,
    bidDepth,
    askDepth,
  }
}

/** Parse provider timestamps without treating a missing/ambiguous value as "now". */
export function parseL2Timestamp(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null
  if (typeof value !== 'string' || value.trim() === '') return null
  const text = value.trim()
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const numeric = Number(text)
    return Number.isFinite(numeric) && numeric >= 0 ? numeric : null
  }
  const sina = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/)
  if (sina) {
    const [, year, month, day, hour, minute, second] = sina
    return Date.UTC(+year, +month - 1, +day, +hour, +minute, +second) - 8 * 3600 * 1000
  }
  const parsed = Date.parse(text)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

/** Parse provider timestamps without assigning a wall-clock date to HH:MM:SS-only data. */
export function parseTradeEventTime(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value >= 1_000_000_000_000) return Math.trunc(value)
    if (value >= 1_000_000_000) return Math.trunc(value * 1000)
    return undefined
  }

  if (typeof value !== 'string' || !value.trim() || /^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value.trim())) return undefined
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : undefined
}
export const TDX_L2_PROVENANCE = 'tdxcli-rs /quote' as const
export const SINA_L2_PROVENANCE = 'Sina hq quote' as const

export type TdxL2Level = { price: number | string; volume: number | string }
export type TdxL2Payload = {
  bids?: readonly TdxL2Level[]
  asks?: readonly TdxL2Level[]
  ts?: number | string
}

function l2Number(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && value.trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Adapt TDX /quote's object levels without treating malformed levels as orders. */
export function mapTdxL2Snapshot(payload: TdxL2Payload): RealL2Snapshot {
  const map = (levels: readonly TdxL2Level[] | undefined): L2Level[] =>
    (levels ?? []).flatMap((level) => {
      const price = l2Number(level.price)
      const size = l2Number(level.volume)
      return price !== null && price > 0 && size !== null && size >= 0 ? [[price, size]] : []
    })
  return createRealL2Snapshot({
    bids: map(payload.bids),
    asks: map(payload.asks),
    timestamp: (() => {
      const numericTimestamp = l2Number(payload.ts)
      return numericTimestamp !== null && numericTimestamp >= 0 ? numericTimestamp : parseL2Timestamp(payload.ts)
    })(),
    provenance: TDX_L2_PROVENANCE,
  })
}

/** Adapt Sina's already normalized [price, lots] five-level quote. */
export function mapSinaL2Snapshot(quote: {
  bids: readonly (readonly [number, number])[]
  asks: readonly (readonly [number, number])[]
  ts?: string
}): RealL2Snapshot {
  return createRealL2Snapshot({
    bids: quote.bids,
    asks: quote.asks,
    timestamp: parseL2Timestamp(quote.ts),
    provenance: SINA_L2_PROVENANCE,
  })
}

export const adaptTdxL2Snapshot = mapTdxL2Snapshot
export const adaptSinaL2Snapshot = mapSinaL2Snapshot

function hashSeed(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** 依据价格量级推断最小报价单位（tick），使阶梯档距美观可读 */
export function inferTick(price: number): number {
  if (price >= 10000) return 1
  if (price >= 1000) return 0.1
  if (price >= 100) return 0.02
  if (price >= 10) return 0.01
  return 0.005
}

/** 将价格对齐到 tick 网格 */
export function alignToTick(price: number, tick: number): number {
  return Math.round(price / tick) * tick
}

export type DomLevel = {
  size: number    // 当前挂单量
  today: number   // 今日累计成交量（该价位）
  chg: number     // 挂单变化（正=新增，负=撤单）
}

/**
 * 生成某一侧 N 档的初始 DOM 层级数据：挂单越靠近盘口越厚；
 * today 为钟形分布（价值区内高量）；chg 初始为 0。
 */
export function seedDomLevels(seedKey: string, levels: number): DomLevel[] {
  const rand = mulberry32(hashSeed(seedKey))
  const rand2 = mulberry32(hashSeed(seedKey + ':today'))
  const base = 120 + Math.floor(rand() * 380)
  const todayBase = 3000 + Math.floor(rand2() * 12000)
  const out: DomLevel[] = new Array(levels)
  for (let i = 0; i < levels; i++) {
    const decay = Math.pow(0.86, i)
    let size = base * decay * (0.45 + rand() * 1.1)
    if (rand() < 0.14) size *= 2.6 + rand() * 2.4
    const todayDecay = Math.pow(0.78, i)
    const today = Math.max(1, Math.round(todayBase * todayDecay * (0.5 + rand2() * 1.2)))
    out[i] = { size: Math.max(1, Math.round(size)), today, chg: 0 }
  }
  return out
}

/** 挂单量随机游走：推进 size，顺带更新 chg 和 today */
export function walkDomLevels(levels: DomLevel[], seed: number, side: 'ask' | 'bid'): DomLevel[] {
  void side
  const rand = mulberry32(seed)
  return levels.map((lv) => {
    const prevSize = lv.size
    let nextSize = prevSize * (0.82 + rand() * 0.4)
    if (rand() < 0.05) nextSize = 20 + rand() * 900
    const size = Math.max(1, Math.round(nextSize))
    const chg = size - prevSize
    // 模拟成交：价格侧（ask=卖方）有时被小量吃掉加进 today
    const traded = rand() < 0.35 ? Math.round(1 + rand() * 30) : 0
    return { size, chg, today: lv.today + traded }
  })
}

// ─── 兼容旧调用（DOM 外的 walkSizes/seedSizes）─────────────────────────────

/**
 * 生成某一侧 N 档的初始挂单量：越靠近盘口越厚，向外衰减，并随机插入"大单墙"。
 * 返回整数手数数组，index 0 = 盘口第一档。
 */
export function seedSizes(seedKey: string, levels: number): number[] {
  return seedDomLevels(seedKey, levels).map((l) => l.size)
}

/** 挂单量随机游走：侵蚀/补充，偶发撤墙或新墙，保持整数与非负 */
export function walkSizes(sizes: number[], seed: number): number[] {
  const rand = mulberry32(seed)
  return sizes.map((s) => {
    let next = s * (0.82 + rand() * 0.4)
    if (rand() < 0.05) next = 20 + rand() * 900
    return Math.max(1, Math.round(next))
  })
}

/**
 * 生成成交量分布（Volume Profile）直方图：围绕某个"价值中枢(POC)"呈钟形，
 * 覆盖 asks(levels) + 盘口 + bids(levels) 全部价位，index 0 = 最高价档。
 */
export function seedProfile(seedKey: string, rows: number): number[] {
  const rand = mulberry32(hashSeed(seedKey + ':profile'))
  const poc = Math.floor(rows * (0.35 + rand() * 0.3)) // POC 所在行
  const width = rows * (0.22 + rand() * 0.14)
  const out: number[] = new Array(rows)
  for (let i = 0; i < rows; i++) {
    const d = (i - poc) / width
    const bell = Math.exp(-0.5 * d * d)
    out[i] = Math.max(1, Math.round(bell * (600 + rand() * 400) * (0.7 + rand() * 0.6)))
  }
  return out
}

// ===== Footprint 足迹图数据（对齐 lightweight-orderflow-charts 的 OrderFlowBar 契约） =====
// FootprintLevel/FootprintBar 的定义现由 @katana/ofc（订单流图引擎包）持有——引擎抽取为
// 独立 workspace 包时把这些类型一并带走，这里只重新导出，保证全仓只有一处定义、不会漂移。

export type { FootprintLevel, FootprintBar }

/** 依据 levels 重算 bar 的汇总字段（delta/total/poc） */
export function summarizeFootprintBar(bar: FootprintBar): FootprintBar {
  let bid = 0
  let ask = 0
  let trades = 0
  let hasTrades = false
  let pocPrice = bar.close
  let pocVolume = -1
  for (const lv of bar.levels) {
    bid += lv.bidVolume
    ask += lv.askVolume
    if (lv.trades !== undefined) {
      trades += lv.trades
      hasTrades = true
    }
    const tot = lv.bidVolume + lv.askVolume
    if (tot > pocVolume) {
      pocVolume = tot
      pocPrice = lv.price
    }
  }
  bar.bidVolume = bid
  bar.askVolume = ask
  bar.totalVolume = bid + ask
  bar.delta = ask - bid
  bar.pocPrice = pocPrice
  bar.pocVolume = pocVolume
  if (hasTrades) bar.trades = trades
  return bar
}

/**
 * 确定性生成一段 1 分钟足迹 K 线：
 * 价格随机游走；每根 bar 内的价位在 low..high 按 tick 划档，
 * 成交量围绕 bar 中枢呈钟形分布，买卖占比跟随 bar 方向倾斜，
 * 并偶发单档大失衡（吃单扫档），供失衡高亮展示。
 */
export function genFootprintBars(
  seedKey: string,
  basePrice: number,
  tick: number,
  count: number,
  // 可选注入当前时刻（ms）：测试/确定性快进模式传入虚拟时钟，缺省回退真实 Date.now()——
  // 生产路径不传参数，行为与改造前一致。
  nowMs: number = Date.now(),
): FootprintBar[] {
  const rand = mulberry32(hashSeed(seedKey + ':fp'))
  // 以当前整分为终点往回推 count 根
  const nowMin = Math.floor(nowMs / 60000) * 60
  let close = alignToTick(basePrice * (0.996 + rand() * 0.008), tick)
  const bars: FootprintBar[] = []

  for (let b = 0; b < count; b++) {
    const time = nowMin - (count - 1 - b) * 60
    const open = close
    const drift = (rand() - 0.485) * 6 * tick
    close = alignToTick(open + drift, tick)
    const span = Math.max(2, Math.round(4 + rand() * 11)) // bar 覆盖的 tick 档数（与实时累积 bar 波幅同量级）
    const top = alignToTick(Math.max(open, close) + Math.ceil(rand() * 2) * tick, tick)
    const bottom = alignToTick(top - span * tick, tick)
    const high = top
    const low = bottom
    const up = close >= open

    // bar 内价位从高到低划档
    const levels: FootprintLevel[] = []
    const mid = (high + low) / 2
    const width = Math.max(1, span * 0.42)
    const barBase = 40 + rand() * 160 // 该 bar 的量级
    for (let i = 0; i <= span; i++) {
      const price = +(top - i * tick).toFixed(6)
      const d = (price - mid) / (width * tick)
      const bell = Math.exp(-0.5 * d * d)
      const tot = Math.max(2, Math.round(bell * barBase * (0.6 + rand() * 0.9)))
      // 买卖占比：阳线偏 ask（主动买），阴线偏 bid
      let askShare = up ? 0.54 + rand() * 0.18 : 0.28 + rand() * 0.18
      if (rand() < 0.1) askShare = rand() < 0.5 ? 0.88 : 0.12 // 单档强失衡
      const askVolume = Math.round(tot * askShare)
      const bidVolume = Math.max(0, tot - askVolume)
      // CERE-328：笔数 ≈ 量 / 平均单笔（3–9），驻留 ≈ 该档占 bar 的量比 × 60s（钟形中心档驻留最久）
      const trades = Math.max(1, Math.round(tot / (3 + rand() * 6)))
      const dwellMs = Math.round(Math.min(59_000, bell * 45_000 * (0.7 + rand() * 0.6)))
      levels.push({ price, bidVolume, askVolume, trades, dwellMs })
    }

    bars.push(
      summarizeFootprintBar({
        time,
        open,
        high,
        low,
        close,
        levels,
        totalVolume: 0,
        delta: 0,
        bidVolume: 0,
        askVolume: 0,
        pocPrice: close,
        pocVolume: 0,
      }),
    )
  }

  // 把整段序列平移锚定到 basePrice：让最后一根 close 落在当前价附近，
  // 避免实时推进时新价与历史脱节、把最后一根 bar 拉成贯穿全图的巨柱。
  const lastClose = bars[bars.length - 1].close
  const offset = alignToTick(basePrice, tick) - lastClose
  if (offset !== 0) {
    for (const bar of bars) {
      bar.open = +(bar.open + offset).toFixed(6)
      bar.high = +(bar.high + offset).toFixed(6)
      bar.low = +(bar.low + offset).toFixed(6)
      bar.close = +(bar.close + offset).toFixed(6)
      bar.pocPrice = +(bar.pocPrice + offset).toFixed(6)
      for (const lv of bar.levels) lv.price = +(lv.price + offset).toFixed(6)
    }
  }
  return bars
}

/**
 * 实时推进最后一根足迹 bar：把最新价并入 OHLC，
 * 并在成交价位追加带方向的量（价格上行按主动买记，下行按主动卖记）。
 * 返回同一对象（已重算汇总），供 series.update 使用。
 */
export function advanceFootprintBar(
  bar: FootprintBar,
  price: number,
  tick: number,
  seed: number,
): FootprintBar {
  const rand = mulberry32(seed)
  let p = alignToTick(price, tick)
  // 钳制单次推进步长（≤3 tick），防止模拟报价跳变把 bar 拉成贯穿全图的长柱
  const maxStep = 3 * tick
  if (p - bar.close > maxStep) p = alignToTick(bar.close + maxStep, tick)
  else if (bar.close - p > maxStep) p = alignToTick(bar.close - maxStep, tick)
  const buy = p >= bar.close // 价升视为主动买
  const from = bar.close
  bar.high = Math.max(bar.high, p)
  bar.low = Math.min(bar.low, p)
  bar.close = p

  // 从原 close 扫到新价，途经的每个价位都记量（模拟吃单扫档），不留空档
  const steps = Math.max(1, Math.round(Math.abs(p - from) / tick))
  const dir = p >= from ? 1 : -1
  for (let i = 1; i <= steps; i++) {
    const lp = alignToTick(from + dir * i * tick, tick)
    let lv = bar.levels.find((l) => Math.abs(l.price - lp) < tick / 2)
    if (!lv) {
      lv = { price: lp, bidVolume: 0, askVolume: 0, trades: 0, dwellMs: 0 }
      bar.levels.push(lv)
      bar.levels.sort((a, b) => b.price - a.price)
    }
    const size = 1 + Math.floor(rand() * 18)
    if (buy) lv.askVolume += size
    else lv.bidVolume += size
    // CERE-328：每次扫到该档记一笔；驻留按 fixture 节拍累加（200–1400ms/笔）
    lv.trades = (lv.trades ?? 0) + 1
    lv.dwellMs = (lv.dwellMs ?? 0) + 200 + Math.floor(rand() * 1200)
  }
  return summarizeFootprintBar(bar)
}

// ─── Heatmap orderbook sim ────────────────────────────────────────────────────
// OrderBook 定义同上迁往 @katana/ofc，这里只重新导出。

export type { OrderBook }

/** Seed a simulated orderbook centred on basePrice */
export function seedOrderBook(seedKey: string, basePrice: number, levels: number): OrderBook {
  const rand = mulberry32(hashSeed(seedKey + ':ob'))
  const tick = basePrice > 1000 ? 0.1 : basePrice > 100 ? 0.01 : basePrice > 10 ? 0.001 : 0.0001
  const base = Math.round(basePrice / tick) * tick

  const bids: [number, number][] = []
  const asks: [number, number][] = []
  for (let i = 0; i < levels; i++) {
    const decay = Math.pow(0.84, i)
    const bidQ = Math.max(1, Math.round((200 + rand() * 600) * decay))
    const askQ = Math.max(1, Math.round((200 + rand() * 600) * decay))
    bids.push([+(base - tick * (i + 1)).toFixed(6), bidQ])
    asks.push([+(base + tick * (i + 1)).toFixed(6), askQ])
  }
  return { bids, asks }
}

/** Walk the orderbook one step (random erosion + refill) */
export function walkOrderBook(ob: OrderBook, seed: number, price: number, tick: number): OrderBook {
  const rand = mulberry32(seed)
  const base = Math.round(price / tick) * tick

  const bids: [number, number][] = ob.bids.map(([, q], i) => {
    let next = q * (0.78 + rand() * 0.5)
    if (rand() < 0.07) next = 50 + rand() * 1200
    return [+(base - tick * (i + 1)).toFixed(6), Math.max(1, Math.round(next))]
  })
  const asks: [number, number][] = ob.asks.map(([, q], i) => {
    let next = q * (0.78 + rand() * 0.5)
    if (rand() < 0.07) next = 50 + rand() * 1200
    return [+(base + tick * (i + 1)).toFixed(6), Math.max(1, Math.round(next))]
  })
  return { bids, asks }
}

/**
 * 生成一批逐笔成交：价格贴近盘口(买一/卖一)，含少量深穿与大宗，
 * 方向带一点动量惯性，看起来更像真实的 Tape。
 */
export function genTrades(
  seedKey: string,
  mid: number,
  tick: number,
  seqStart: number,
  count: number,
  bias: number, // -1..1 近期买卖倾向
  // 可选注入当前时刻（ms）：确定性 fixture 传虚拟时钟，缺省回退真实 Date.now()——
  // 与同文件 genFootprintBars 的约定一致，生产路径不传参数，行为不变。
  // 漏接这个参数会让墙上时钟渗进输出：每笔成交的 HH:MM:SS 来自真实时间，
  // 同一 seed 连跑两遍只要跨过整秒就不再逐字段相等（CERE-477）。
  nowMs: number = Date.now(),
): TradePrint[] {
  const rand = mulberry32(hashSeed(seedKey) ^ (seqStart * 2654435761))
  const now = new Date(nowMs)
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes(),
  ).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`
  const base = alignToTick(mid, tick)
  const out: TradePrint[] = []
  for (let i = 0; i < count; i++) {
    const buy = rand() < 0.5 + bias * 0.28
    // 主动买多打在卖一及以上，主动卖打在买一及以下；偶尔深穿几档。
    // 买卖两侧必须对称（均为 1+depth 档）：早前卖侧少了基础 1 档，
    // 每笔期望漂移 +0.5 tick，500ms 一拍 = 每分钟单边上行 ~60 tick，
    // 表现为全市场永涨、进行中足迹 bar 长成贯穿全图的巨柱。
    const depth = rand() < 0.82 ? 0 : Math.floor(rand() * 3)
    const price = buy ? base + tick * (1 + depth) : base - tick * (1 + depth)
    let size = 1 + Math.floor(rand() * 24)
    if (rand() < 0.035) size = 320 + Math.floor(rand() * 900) // 大宗（超气泡阈值才算，稀疏才醒目）
    out.push({
      id: seqStart + i,
      time,
      price: +price.toFixed(tick < 0.01 ? 3 : tick < 1 ? 2 : 0),
      size,
      side: buy ? 'buy' : 'sell',
    })
  }
  return out
}
