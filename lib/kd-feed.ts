// kd-feed —— P0 fixture playback source（kd-protocol v0）
// 单一主时钟驱动全部 hot 面板的跳动：DOM / Tape / Footprint / Liquidity / OrderflowSummary。
// 面板禁止自带 setInterval —— 一律 subscribeLane / subscribeOrderflowSummary 订阅本模块。
// 全局状态（seq / clock / quality）供 SourceStatusBar 与 Evidence 面板消费。
// S1 换真源时：mode 变 'kd-core LIVE'，lane 生成器换成 WS 帧解码，订阅面 API 不变。
//
// ReplayControlBar 挂钟（issue #18）：mode 新增 'REPLAY' 分支——回放态下 StatusBar 必须显示
// REPLAY，绝不能伪装成 FIXTURE PLAYBACK（同为 fixture 数据源，但"回看历史"与"正常直播 fixture"
// 是两种不同状态，语义对齐 docs/ux/atas-capture/hotkeys-riskgate.md 状态模型的 replay 行）。
// playing 字段供 ReplayControlBar 播放/暂停按钮与 useHotkeys 的 replay.toggle 消费；退出回放
// （exitReplay）必须把 mode/playing 完全还原到进入前的 FIXTURE PLAYBACK 状态，不留残留。

export type FeedQuality = 'FIXTURE' | 'LIVE' | 'PARTIAL' | 'STALE'

export type FeedStatus = {
  mode: 'FIXTURE PLAYBACK' | 'REPLAY' | 'LIVE'
  protocol: 'kd-protocol v0'
  seq: number
  clock: number // 回放速率倍数
  quality: FeedQuality
  /** 是否处于 replay 态（mode==='REPLAY' 的布尔镜像，供不想比对字符串的调用方直接用） */
  replay: boolean
  /** replay 态下的播放/暂停；非 replay 态恒为 true（fixture 直播不存在"暂停"概念） */
  playing: boolean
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
  replay: false,
  playing: true,
}
/** Honest shell-level provenance: LIVE currently covers quotes only; kd-feed lanes remain fixture. */
export function formatFeedSourceLabel(feed: Pick<FeedStatus, 'mode' | 'quality'>): string {
  if (feed.mode === 'REPLAY') return 'REPLAY · SYNTHETIC FIXTURE'
  if (feed.mode === 'LIVE') {
    const quoteState = feed.quality === 'LIVE' ? 'LIVE' : 'STALE'
    return `PARTIAL · QUOTE ${quoteState} / FIXTURE LANES`
  }
  return 'SYNTHETIC FIXTURE'
}

const statusSubs = new Set<(s: FeedStatus) => void>()
const laneSubs = new Map<LaneKey, Set<LaneCb>>()
const laneGenerators = new Map<FeedLane, LaneGenerator>()
const summarySubs = new Map<string, Set<(s: OrderflowSummary) => void>>()

let timer: ReturnType<typeof setInterval> | null = null

/* ---------- 确定性快进注入缝（issue #10 P0.5 §6：clock/rng 注入） ----------
 * 目的：tests/visual 需要在毫秒级跑完"30 分钟 soak"量级的 tick，不能真等 30 分钟，
 * 也不能用真实 setInterval + Date.now() + Math.random()（不可复现，两次跑结果不同）。
 * 生产路径（ensureLoop）不受影响——只有显式调用 configureDeterministicFixture 才切换到
 * 注入的 now()/rng()；不调用则 now()==Date.now()、rng()==Math.random()，行为与改造前完全一致。
 */
let injectedNow: (() => number) | null = null
let injectedRand: (() => number) | null = null

/** 当前有效的时间源：注入优先，否则真实 Date.now()（生产路径默认） */
export function fixtureNow(): number {
  return injectedNow ? injectedNow() : Date.now()
}

/** 当前有效的随机源：注入优先，否则真实 Math.random()（生产路径默认） */
export function fixtureRandom(): number {
  return injectedRand ? injectedRand() : Math.random()
}

/**
 * 切换到确定性模式：固定 seed 派生 rng + 可控起始时刻，同一 seed+seq 序列重放必产生
 * 完全相同的帧（tests/visual 的核心前提）。传 null 清除注入，恢复真实 Date.now/Math.random。
 */
export function configureDeterministicFixture(opts: { seed: number; startMs?: number } | null): void {
  if (opts === null) {
    injectedNow = null
    injectedRand = null
    return
  }
  const rand = mulberry32(opts.seed)
  let virtualMs = opts.startMs ?? 0
  injectedRand = rand
  injectedNow = () => virtualMs
  // 供 advanceFixtureClock 内部推进虚拟时钟
  advanceVirtualClock = (deltaMs: number) => {
    virtualMs += deltaMs
  }
}

let advanceVirtualClock: (deltaMs: number) => void = () => {}

/**
 * 同步快进 N 个 tick，不经过 setInterval/真实时间——每步照 BASE_INTERVAL_MS 推进虚拟时钟
 * 并调用一次 tick()，用于 tests/visual 在毫秒级模拟"长时间 soak"（如 30 分钟 = 3600 步）。
 * 必须先调用 configureDeterministicFixture 进入确定性模式，否则虚拟时钟不生效（仍用真实 Date.now）。
 */
export function advanceFixtureClock(steps: number): void {
  for (let i = 0; i < steps; i++) {
    advanceVirtualClock(BASE_INTERVAL_MS)
    tick() // tick() 自己会把 status.seq += 1，这里不重复递增
  }
}

/** 清空全部 per-symbol 播放状态 + 全局 seq/订阅无关状态，供测试用例之间隔离 */
export function resetFixtureState(): void {
  states.clear()
  status.seq = 0
}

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

/**
 * 启动/复用底层 tick 定时器——replay 态下且当前暂停（!status.playing）时拒绝启动。
 * 这是 issue #18 修复的一个关键回归：subscribeLane/subscribeFeedStatus/subscribeOrderflowSummary
 * 三个冻结签名的订阅函数每次都无条件调用 ensureLoop()（面板挂载/重挂载/新增订阅都会触发），
 * 若 ensureLoop 只判断 `timer !== null` 就放行启动，pauseReplay() 清掉的定时器会被任何一次
 * 面板重渲染的订阅副作用悄悄重新拉起——外部表现为"点了暂停，SEQ 还在自己涨"。
 * enterReplay/playReplay/pauseReplay 仍是唯一改变 status.playing 的入口，本函数只负责
 * "是否允许开定时器"这一层判断，不重复维护第二份播放状态。
 */
function ensureLoop() {
  if (timer !== null || typeof window === 'undefined') return
  if (status.replay && !status.playing) return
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
  // 回放暂停时 timer 为 null，上面分支整个跳过——不广播的话倍速按钮高亮会停在旧档位
  notifyStatus()
}

/* ---------- ReplayControlBar 挂钟接口（issue #18） ----------
 * 单一主时钟原则：本节不建第二个 setInterval/时钟源——播放/暂停直接停开同一个 tick() 定时器，
 * 步进/快进到 seq 直接同步调用 tick()（与 advanceFixtureClock 同一手法：tick() 本身不关心
 * 时间来自哪里，lane 生成器读 fixtureNow()，注入态下确定性、生产态下退化为真实 Date.now()）。
 * 全部热面板订阅的仍是同一份 laneSubs/statusSubs，回放事件因此天然走同一条 lane 管线，
 * 面板零改动——满足 issue #18"回放事件进同一 lane 管线"的验收前提。
 */

/** 进入回放态前的 mode 快照，供 exitReplay 精确还原（当前只有两个 mode 值，但显式记录更稳健） */
let modeBeforeReplay: FeedStatus['mode'] = 'FIXTURE PLAYBACK'

/**
 * 进入 replay 态：StatusBar 立即切换显示 REPLAY，不伪装成 live/FIXTURE PLAYBACK。
 * 默认进入即暂停（playing:false）——回放是"用户主动翻看历史"的动作，不应该一进入就自己跑起来。
 */
export function enterReplay(): void {
  if (status.replay) return
  modeBeforeReplay = status.mode
  status.mode = 'REPLAY'
  status.replay = true
  status.playing = false
  if (timer !== null) {
    clearInterval(timer)
    timer = null
  }
  notifyStatus()
}

/** 退出回放：完全还原到进入前的状态（mode/replay/playing），不留 REPLAY 残留——验收标准"恢复 live-fixture 无残留" */
export function exitReplay(): void {
  if (!status.replay) return
  status.mode = modeBeforeReplay
  status.replay = false
  status.playing = true
  notifyStatus()
  ensureLoop()
}

/** 播放：仅在 replay 态下有意义；非 replay 态是 no-op（fixture 直播不存在"暂停"概念） */
export function playReplay(): void {
  if (!status.replay || status.playing) return
  status.playing = true
  notifyStatus()
  ensureLoop()
}

/** 暂停：停掉底层 tick 定时器，seq 冻结在当前位置，全部订阅方停止收帧直到 playReplay/step */
export function pauseReplay(): void {
  if (!status.replay || !status.playing) return
  status.playing = false
  if (timer !== null) {
    clearInterval(timer)
    timer = null
  }
  notifyStatus()
}

/** 播放/暂停切换（回放态热键 replay.toggle 消费）；非 replay 态是 no-op */
export function toggleReplayPlaying(): void {
  if (!status.replay) return
  if (status.playing) pauseReplay()
  else playReplay()
}

/**
 * 步进 N 个 tick（默认 1）：无论当前是否在播放都可调用，同步推进 seq 并广播新帧——
 * 用于"暂停时点一下步进"这种逐帧检视操作。steps<=0 视为 no-op。
 */
export function stepReplay(steps = 1): void {
  if (!status.replay || steps <= 0) return
  for (let i = 0; i < steps; i++) tick()
}

/**
 * 快进/快退到目标 seq：同步调用 tick() 差值次数，不经过 setInterval——与 advanceFixtureClock
 * 共享"同步跑多个 tick"的手法，唯一区别是这里以目标 seq 而非步数为参数，更贴近 ReplayControlBar
 * "拖进度条到某个 seq"的 UI 语义。target<=当前 seq 或 target 非正整数时是 no-op（kd-protocol v0
 * 的 seq 只能单调递增，回退到更早的 seq 需要 resetFixtureState 后重新播放，不在本函数职责内）。
 */
export function seekReplayToSeq(target: number): void {
  if (!status.replay) return
  if (!Number.isFinite(target) || target <= status.seq) return
  const steps = Math.floor(target - status.seq)
  for (let i = 0; i < steps; i++) tick()
}

/** 广播当前 status 快照给全部订阅方，不推进 seq（enterReplay/exitReplay/playReplay/pauseReplay 复用） */
function notifyStatus(): void {
  for (const cb of statusSubs) cb({ ...status })
}

/* ---------- 实时源接入缝（S1：A股新浪快照）----------
 * lib/live-source.ts 轮询 /api/aquote 后经 setLiveQuoteProvider 注入一个只读取函数：
 * 给定 symbol 返回实时 price/prevClose（有则 quote lane 用真价，无则退回 fixture）。
 * 本缝只接管 'quote' lane（watchlist/K线头/持仓盈亏的价格源）——tape/footprint/dom
 * 仍走 fixture 并各自诚实标 FIXTURE（新浪快照不含逐笔，DOM 5 档需 order-book 显式价渲染，
 * 分列后续切片）。setFeedLiveMode 只切 mode/quality，不碰 replay 态。 */
type LiveQuoteLookup = (symbol: string) => { price: number; prevClose: number } | null
let liveQuoteProvider: LiveQuoteLookup | null = null

export function setLiveQuoteProvider(fn: LiveQuoteLookup | null): void {
  liveQuoteProvider = fn
}

/** 切换实时/回放-无关的数据源模式与质量徽章。replay 态下为 no-op（回放优先，不被实时覆盖）。 */
export function setFeedLiveMode(on: boolean, quality: FeedQuality): void {
  if (status.replay) return
  status.mode = on ? 'LIVE' : 'FIXTURE PLAYBACK'
  status.quality = quality
  notifyStatus()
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
  liquidityStep: number // 'liquidity' lane 自己的推进计数——不可借用 step（见 tickLiquidity 注释）
  midAdvancedAtSeq: number // 本 symbol 的 st.mid 上一次被推进时的全局 seq（去重用，见 ensureMidAdvanced）
  pendingTapePrints: TradePrint[] // 本 seq 内 ensureMidAdvanced 生成的逐笔成交，供 tickTape 读取
}

const states = new Map<string, SymbolState>()

function seedBasePrice(symbol: string): number {
  // 必须对齐 Quote.price（当前实时价），不能用 prevClose（昨收）——
  // 面板首帧用 quote.price 做确定性种子（如 footprint.tsx genFootprintBars(symbol, quote.price, ...)、
  // tape.tsx genTrades(..., quote.price, ...)），若这里种子取 prevClose，kd-feed 内部 st.mid 会锚在
  // 昨收附近，首帧却锚在实时价附近，两者永不收敛（价格基准分叉：tape/footprint 慢慢被拉回 prevClose，
  // quote/K线仍在 price 附近，DOM 若锚 quote.price 则表现为与 tape/footprint 恒定几个点的价差）。
  const known = ALL_QUOTES.find((q) => q.symbol === symbol)
  if (known) return known.price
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
  const footprintBars = genFootprintBars(symbol, basePrice, tick, FOOTPRINT_BAR_COUNT, fixtureNow())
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
    liquidityStep: 0,
    midAdvancedAtSeq: -1,
    pendingTapePrints: [],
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

/**
 * 独立于任何 lane 是否被订阅，保证 st.mid 每个全局 seq 至多推进一次——
 * 修复真机 QA 实锤的"BTC-USDT 持仓现价死在入场 mark 不动"：positions-orders.tsx 只订阅
 * 'quote' lane（不订阅 'tape'/'dom'），而 st.mid 此前只在 tickTape 内部被动更新；
 * kd-feed 的 tick() 只调用有订阅者的 lane 生成器（见 tick() 的 `if (!subs.size) continue`），
 * 于是没有 tape 订阅的 symbol 的 st.mid 永远停在种子值——quote lane 表面在"发帧"（seq 递增、
 * price 字段有值），但那个值从未变化，视觉上等价于"没热"。
 * 用 status.seq 去重：同一 seq 内无论 tickTape/tickQuote 谁先跑，只推进一次，避免双倍步长。
 */
function ensureMidAdvanced(st: SymbolState, symbol: string): void {
  if (st.midAdvancedAtSeq === status.seq) return
  st.midAdvancedAtSeq = status.seq
  // 偏向随机游走 + 向会话 vwap 的软回归：防止 bias 长期钉在一侧时
  // mid 单边漂移把进行中足迹 bar 拉成远超历史 bar 波幅的巨柱
  const vwap = st.vwapVol > 0 ? st.vwapPriceVol / st.vwapVol : st.mid
  const pull = Math.max(-0.5, Math.min(0.5, (vwap - st.mid) / (st.tick * 40)))
  st.tapeBias = Math.max(-1, Math.min(1, st.tapeBias + (fixtureRandom() - 0.5) * 0.6 + pull * 0.25))
  const count =
    TAPE_PRINTS_PER_TICK_MIN +
    Math.floor(fixtureRandom() * (TAPE_PRINTS_PER_TICK_MAX - TAPE_PRINTS_PER_TICK_MIN + 1))
  const prints = genTrades(symbol + ':tape', st.mid, st.tick, st.tapeSeq, count, st.tapeBias, fixtureNow())
  st.tapeSeq += count

  for (const p of prints) {
    const signedSize = p.side === 'buy' ? p.size : -p.size
    st.cvd += signedSize
    st.vwapPriceVol += p.price * p.size
    st.vwapVol += p.size
    st.recentSides.push(p.side)
    if (st.recentSides.length > CVD_WINDOW) st.recentSides.shift()
  }
  if (prints.length > 0 && fixtureRandom() < 0.45) {
    // 用最后一笔成交价推进 mid，保证 dom/footprint/quote 与 tape 同源。
    // 只按 ~45% 概率跟随：500ms 一拍全跟会让 1 分钟随机游走波幅（~20 tick）
    // 远超 fixture 历史 bar（4-15 tick），进行中足迹 bar 视觉上永远撑满全图
    st.mid = prints[prints.length - 1].price
  }
  st.pendingTapePrints = prints
}

/** tape lane：每 tick 产出若干新逐笔成交，驱动 mid 演化，供 dom/footprint/quote 保持价格一致 */
function tickTape(symbol: string): TapeFrame {
  const st = ensureState(symbol)
  // ensureMidAdvanced 按 status.seq 去重：若同一 seq 内先被 tickQuote 触发过，这里直接拿到
  // 同一批已生成的 prints（缓存在 pendingTapePrints），不会二次生成出不同的逐笔成交。
  ensureMidAdvanced(st, symbol)
  return { prints: st.pendingTapePrints }
}

/** footprint lane：推进当前 bar，跨分钟滚动开新 bar */
function tickFootprint(symbol: string): FootprintFrame {
  const st = ensureState(symbol)
  const nowMin = Math.floor(fixtureNow() / 60000) * 60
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

  advanceFootprintBar(last, st.mid, st.tick, (fixtureNow() ^ st.footprintBars.length ^ st.step) >>> 0)
  return { bars: st.footprintBars }
}

/** quote lane：由 tape 演化出的 mid 派生，保证跨 lane 价格一致——
 * 必须自己调用 ensureMidAdvanced，不能假设 'tape' lane 也被订阅（真机 QA 实锤：
 * positions-orders.tsx 只订阅 quote lane，若这里只读 st.mid 不驱动它，价格会冻结在种子值，
 * 详见 ensureMidAdvanced 的函数注释）。 */
function tickQuote(symbol: string): QuoteFrame {
  // 实时源接管期间，A 股缺失报价也不得继续推进 fixture mid；保持上一真实/初始值，
  // 由面板通过 STALE/NO REAL DATA 暴露不可用状态。
  const live = liveQuoteProvider ? liveQuoteProvider(symbol) : null
  if (live) return { price: live.price, prevClose: live.prevClose }
  if (liveQuoteProvider && /^\d{6}\.(SS|SZ|BJ)$/i.test(symbol)) {
    const st = ensureState(symbol)
    const firstBar = st.footprintBars[0]
    return { price: st.mid, prevClose: firstBar ? firstBar.open : st.mid }
  }
  const st = ensureState(symbol)
  ensureMidAdvanced(st, symbol)
  const firstBar = st.footprintBars[0]
  return { price: st.mid, prevClose: firstBar ? firstBar.open : st.mid }
}

/** liquidity lane：独立的模拟盘口深度（供热力图逐列采样），随 mid 演化
 *
 * 用自己的 liquidityStep 计数器，不借用 st.step（st.step 只由 tickDom 递增）——
 * 借用会导致本 lane 在没有 'dom' lane 同时订阅同一 symbol 时（如只开流动性热力图面板，
 * 不开 DOM 面板），st.step 恒为 0，walkOrderBook 每 tick 拿到完全相同的 seed，
 * mulberry32 每次从同一状态重放同一段随机数，对 q 施加的乘法因子逐 tick 完全相同，
 * 长时间快进后指数复合增长到 Infinity（真实回归：tests/visual/heatmap-ringbuffer.test.ts
 * 曾在 30 分钟等效快进后断言 qty 有限时失败，根因即此）。 */
function tickLiquidity(symbol: string): LiquidityFrame {
  const st = ensureState(symbol)
  st.liquidityStep += 1
  const seed = (hashSeed(symbol) ^ (st.liquidityStep * 2654435761)) >>> 0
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
