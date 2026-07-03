// kd-feed —— P0 fixture playback source（kd-protocol v0）
// 单一主时钟驱动全部 hot 面板的跳动：DOM / Tape / Footprint / Liquidity / OrderflowSummary。
// 面板禁止自带 setInterval —— 一律 subscribeLane / subscribeOrderflowSummary 订阅本模块。
// 全局状态（seq / clock / quality）供 SourceStatusBar 与 Evidence 面板消费。
// S1 换真源时：mode 变 'kd-core LIVE'，lane 生成器换成 WS 帧解码，订阅面 API 不变。

export type FeedQuality = 'FIXTURE' | 'LIVE' | 'PARTIAL' | 'STALE'

export type FeedStatus = {
  mode: 'FIXTURE PLAYBACK'
  protocol: 'kd-protocol v0'
  seq: number
  clock: number // 回放速率倍数
  quality: FeedQuality
}

export type FeedLane = 'dom' | 'tape' | 'footprint' | 'liquidity' | 'quote'

export type OrderflowSummary = {
  spread: number
  bidImbalancePct: number // 买盘占比 0-100
  delta: number // 当根 bar 主动买卖差
  cvd: number // 会话累计 volume delta
  aggressorBuyPct: number // 滚动窗口主动买占比 0-100
  poc: number
  vwap: number
}

type LaneKey = `${string}::${FeedLane}`
type LaneCb = (frame: unknown, seq: number) => void
type LaneGenerator = (symbol: string, seq: number) => unknown

const BASE_INTERVAL_MS = 500

const status: FeedStatus = {
  mode: 'FIXTURE PLAYBACK',
  protocol: 'kd-protocol v0',
  seq: 0,
  clock: 1.0,
  quality: 'FIXTURE',
}

const statusSubs = new Set<(s: FeedStatus) => void>()
const laneSubs = new Map<LaneKey, Set<LaneCb>>()
const laneGenerators = new Map<FeedLane, LaneGenerator>()
const summarySubs = new Map<string, Set<(s: OrderflowSummary) => void>>()

let timer: ReturnType<typeof setInterval> | null = null

function tick() {
  status.seq += 1
  for (const cb of statusSubs) cb({ ...status })
  for (const [key, subs] of laneSubs) {
    if (!subs.size) continue
    const [symbol, lane] = key.split('::') as [string, FeedLane]
    const gen = laneGenerators.get(lane)
    if (!gen) continue
    const frame = gen(symbol, status.seq)
    if (frame === undefined) continue
    for (const cb of subs) cb(frame, status.seq)
  }
  for (const [symbol, subs] of summarySubs) {
    if (!subs.size) continue
    const s = computeSummary(symbol, status.seq)
    if (!s) continue
    for (const cb of subs) cb(s)
  }
}

function ensureLoop() {
  if (timer !== null || typeof window === 'undefined') return
  timer = setInterval(tick, BASE_INTERVAL_MS / status.clock)
}

function stopLoopIfIdle() {
  const hasSubs =
    statusSubs.size > 0 ||
    summarySubs.size > 0 ||
    [...laneSubs.values()].some((s) => s.size > 0)
  if (!hasSubs && timer !== null) {
    clearInterval(timer)
    timer = null
  }
}

/* ---------- 订阅面（面板/Chrome 消费,签名冻结） ---------- */

export function getFeedStatus(): FeedStatus {
  return { ...status }
}

export function subscribeFeedStatus(cb: (s: FeedStatus) => void): () => void {
  statusSubs.add(cb)
  ensureLoop()
  cb({ ...status })
  return () => {
    statusSubs.delete(cb)
    stopLoopIfIdle()
  }
}

export function subscribeLane(
  symbol: string,
  lane: FeedLane,
  cb: LaneCb,
): () => void {
  const key: LaneKey = `${symbol}::${lane}`
  let subs = laneSubs.get(key)
  if (!subs) {
    subs = new Set()
    laneSubs.set(key, subs)
  }
  subs.add(cb)
  ensureLoop()
  return () => {
    subs.delete(cb)
    stopLoopIfIdle()
  }
}

export function subscribeOrderflowSummary(
  symbol: string,
  cb: (s: OrderflowSummary) => void,
): () => void {
  let subs = summarySubs.get(symbol)
  if (!subs) {
    subs = new Set()
    summarySubs.set(symbol, subs)
  }
  subs.add(cb)
  ensureLoop()
  return () => {
    subs.delete(cb)
    stopLoopIfIdle()
  }
}

export function setClockSpeed(x: number) {
  status.clock = Math.max(0.1, Math.min(10, x))
  if (timer !== null) {
    clearInterval(timer)
    timer = null
    ensureLoop()
  }
}

/* ---------- 生成面（kd-feed 内部实现挂载点,由 lane 实现方填充） ---------- */

// lane 生成器注册：'dom' | 'tape' | 'footprint' | 'liquidity' 各自把
// lib/orderflow-data.ts 的 walk/gen 系列包成 (symbol, seq) => frame。
export function registerLaneGenerator(lane: FeedLane, gen: LaneGenerator) {
  laneGenerators.set(lane, gen)
}

// OrderflowSummary 聚合实现挂载点（由 lane 实现方替换）。
let computeSummary: (symbol: string, seq: number) => OrderflowSummary | null = () => null

export function registerSummaryComputer(
  fn: (symbol: string, seq: number) => OrderflowSummary | null,
) {
  computeSummary = fn
}

/* =====================================================================
 * lane 生成器实现 —— 每标的一份确定性播放状态（Map keyed symbol）
 * 首帧种子与各面板初始渲染保持同源，跳动只在这里发生一次。
 * S1 换真源时：把下面的 ensureState/tick* 换成 WS 帧解码，订阅面 API 不变。
 * =================================================================== */

import { ALL_QUOTES, hashSeed, mulberry32 } from './market-data'
import {
  advanceFootprintBar,
  alignToTick,
  genFootprintBars,
  genTrades,
  inferTick,
  seedDomLevels,
  seedOrderBook,
  walkDomLevels,
  walkOrderBook,
  type DomLevel,
  type FootprintBar,
  type OrderBook,
  type TradePrint,
} from './orderflow-data'

const FOOTPRINT_BAR_COUNT = 48
const TAPE_PRINTS_PER_TICK_MIN = 1
const TAPE_PRINTS_PER_TICK_MAX = 4
const CVD_WINDOW = 50 // aggressorBuyPct 滚动窗口（近 N 笔）

export type DomFrame = {
  askLevels: DomLevel[]
  bidLevels: DomLevel[]
  spread: number
  mid: number
}

export type TapeFrame = {
  prints: TradePrint[] // 本 tick 新增的成交（追加到面板自身滚动缓冲）
}

export type FootprintFrame = {
  bars: FootprintBar[] // 完整 bar 数组（当前可见窗口），最后一根为进行中 bar
}

export type QuoteFrame = {
  price: number
  prevClose: number
}

export type LiquidityFrame = {
  book: OrderBook
  tick: number
  mid: number
}

type SymbolState = {
  tick: number
  mid: number // 当前中间价，由 tape/dom 演化驱动，dom/tape/footprint/quote 共享保持价格一致
  askLevels: DomLevel[]
  bidLevels: DomLevel[]
  footprintBars: FootprintBar[]
  footprintBarMinute: number // 当前进行中 bar 所属的整分时间戳
  tapeSeq: number
  tapeBias: number // 主动买卖惯性游走 -1..1
  recentSides: ('buy' | 'sell')[] // 滚动窗口，供 aggressorBuyPct 计算
  cvd: number // 会话累计 volume delta
  vwapPriceVol: number // Σ(price*size)
  vwapVol: number // Σ(size)
  liquidityBook: OrderBook
  step: number
}

const states = new Map<string, SymbolState>()

function seedBasePrice(symbol: string): number {
  // 优先对齐全站行情宇宙的 prevClose（DOM/Tape/Footprint 与自选股/报价条同量级）；
  // 宇宙外符号才回落到确定性随机基准价。
  const known = ALL_QUOTES.find((q) => q.symbol === symbol)
  if (known) return known.prevClose
  const rand = mulberry32(hashSeed(symbol + ':base-price'))
  return 8 + rand() * 480
}

function ensureState(symbol: string): SymbolState {
  let st = states.get(symbol)
  if (st) return st

  const basePrice = seedBasePrice(symbol)
  const tick = inferTick(basePrice)
  const askLevels = seedDomLevels(symbol + ':ask', 14)
  const bidLevels = seedDomLevels(symbol + ':bid', 14)
  const footprintBars = genFootprintBars(symbol, basePrice, tick, FOOTPRINT_BAR_COUNT)
  const lastBar = footprintBars[footprintBars.length - 1]

  st = {
    tick,
    mid: lastBar.close,
    askLevels,
    bidLevels,
    footprintBars,
    footprintBarMinute: lastBar.time,
    tapeSeq: 0,
    tapeBias: 0,
    recentSides: [],
    cvd: 0,
    vwapPriceVol: lastBar.close * 1, // 避免除零，首帧即计入一个名义单位
    vwapVol: 1,
    liquidityBook: seedOrderBook(symbol, basePrice, 30),
    step: 0,
  }
  states.set(symbol, st)
  return st
}

/** dom lane：挂单随机游走，spread/mid 随 tick 推进 */
function tickDom(symbol: string): DomFrame {
  const st = ensureState(symbol)
  st.step += 1
  const s = st.step
  const symHash = hashSeed(symbol)
  st.askLevels = walkDomLevels(st.askLevels, (symHash ^ (s * 40503)) >>> 0, 'ask')
  st.bidLevels = walkDomLevels(st.bidLevels, (symHash ^ (s * 19349)) >>> 0, 'bid')
  const base = alignToTick(st.mid, st.tick)
  return {
    askLevels: st.askLevels,
    bidLevels: st.bidLevels,
    spread: +(st.tick).toFixed(6),
    mid: base,
  }
}

/** tape lane：每 tick 产出若干新逐笔成交，驱动 mid 演化，供 dom/footprint/quote 保持价格一致 */
function tickTape(symbol: string): TapeFrame {
  const st = ensureState(symbol)
  // 偏向随机游走 + 向会话 vwap 的软回归：防止 bias 长期钉在一侧时
  // mid 单边漂移把进行中足迹 bar 拉成远超历史 bar 波幅的巨柱
  const vwap = st.vwapPriceVol / st.vwapVol
  const pull = Math.max(-0.5, Math.min(0.5, (vwap - st.mid) / (st.tick * 40)))
  st.tapeBias = Math.max(-1, Math.min(1, st.tapeBias + (Math.random() - 0.5) * 0.6 + pull * 0.25))
  const count =
    TAPE_PRINTS_PER_TICK_MIN +
    Math.floor(Math.random() * (TAPE_PRINTS_PER_TICK_MAX - TAPE_PRINTS_PER_TICK_MIN + 1))
  const prints = genTrades(
    symbol + ':tape',
    st.mid,
    st.tick,
    st.tapeSeq,
    count,
    st.tapeBias,
  )
  st.tapeSeq += count

  for (const p of prints) {
    const signedSize = p.side === 'buy' ? p.size : -p.size
    st.cvd += signedSize
    st.vwapPriceVol += p.price * p.size
    st.vwapVol += p.size
    st.recentSides.push(p.side)
    if (st.recentSides.length > CVD_WINDOW) st.recentSides.shift()
  }
  if (prints.length > 0 && Math.random() < 0.45) {
    // 用最后一笔成交价推进 mid，保证 dom/footprint/quote 与 tape 同源。
    // 只按 ~45% 概率跟随：500ms 一拍全跟会让 1 分钟随机游走波幅（~20 tick）
    // 远超 fixture 历史 bar（4-15 tick），进行中足迹 bar 视觉上永远撑满全图
    st.mid = prints[prints.length - 1].price
  }
  return { prints }
}

/** footprint lane：推进当前 bar，跨分钟滚动开新 bar */
function tickFootprint(symbol: string): FootprintFrame {
  const st = ensureState(symbol)
  const nowMin = Math.floor(Date.now() / 60000) * 60
  let last = st.footprintBars[st.footprintBars.length - 1]

  if (nowMin > st.footprintBarMinute) {
    const p = alignToTick(st.mid, st.tick)
    last = {
      time: nowMin,
      open: p,
      high: p,
      low: p,
      close: p,
      levels: [],
      totalVolume: 0,
      delta: 0,
      bidVolume: 0,
      askVolume: 0,
      pocPrice: p,
      pocVolume: 0,
    }
    st.footprintBars.push(last)
    st.footprintBarMinute = nowMin
    // 保持窗口不过度增长
    if (st.footprintBars.length > FOOTPRINT_BAR_COUNT * 2) {
      st.footprintBars.splice(0, st.footprintBars.length - FOOTPRINT_BAR_COUNT)
    }
  }

  advanceFootprintBar(last, st.mid, st.tick, (Date.now() ^ st.footprintBars.length ^ st.step) >>> 0)
  return { bars: st.footprintBars }
}

/** quote lane：由 tape/dom 演化出的 mid 派生，保证跨 lane 价格一致 */
function tickQuote(symbol: string): QuoteFrame {
  const st = ensureState(symbol)
  const firstBar = st.footprintBars[0]
  return { price: st.mid, prevClose: firstBar ? firstBar.open : st.mid }
}

/** liquidity lane：独立的模拟盘口深度（供热力图逐列采样），随 mid 演化 */
function tickLiquidity(symbol: string): LiquidityFrame {
  const st = ensureState(symbol)
  const seed = (hashSeed(symbol) ^ (st.step * 2654435761)) >>> 0
  st.liquidityBook = walkOrderBook(st.liquidityBook, seed, st.mid, st.tick)
  return { book: st.liquidityBook, tick: st.tick, mid: st.mid }
}

registerLaneGenerator('dom', (symbol) => tickDom(symbol))
registerLaneGenerator('tape', (symbol) => tickTape(symbol))
registerLaneGenerator('footprint', (symbol) => tickFootprint(symbol))
registerLaneGenerator('quote', (symbol) => tickQuote(symbol))
registerLaneGenerator('liquidity', (symbol) => tickLiquidity(symbol))

/** OrderflowSummary：复用同一份 per-symbol state，不重新采样，保证与各 lane 帧一致 */
function computeOrderflowSummary(symbol: string): OrderflowSummary | null {
  const st = states.get(symbol)
  if (!st) return null

  const bidSum = st.bidLevels.reduce((x, l) => x + l.size, 0)
  const askSum = st.askLevels.reduce((x, l) => x + l.size, 0)
  const bidImbalancePct = bidSum + askSum > 0 ? (bidSum / (bidSum + askSum)) * 100 : 50

  const lastBar = st.footprintBars[st.footprintBars.length - 1]
  const delta = lastBar ? lastBar.delta : 0

  let poc = st.mid
  let pocVolume = -1
  for (const bar of st.footprintBars) {
    if (bar.pocVolume > pocVolume) {
      pocVolume = bar.pocVolume
      poc = bar.pocPrice
    }
  }

  const buyCount = st.recentSides.filter((s) => s === 'buy').length
  const aggressorBuyPct =
    st.recentSides.length > 0 ? (buyCount / st.recentSides.length) * 100 : 50

  const vwap = st.vwapVol > 0 ? st.vwapPriceVol / st.vwapVol : st.mid

  return {
    spread: +st.tick.toFixed(6),
    bidImbalancePct,
    delta,
    cvd: st.cvd,
    aggressorBuyPct,
    poc,
    vwap,
  }
}

registerSummaryComputer((symbol) => computeOrderflowSummary(symbol))
