// SPDX-License-Identifier: AGPL-3.0-only
import { PRICE_VOLUME, SPREAD, type Bar } from '../model/types'
import type { Trade } from './datafeed'
import { orderTally, resumeOrders, type Order, type OrderTally } from './order-tally'
import { sideInferrer } from './trade-side'

// 逐笔建柱（#101）：时间柱与六种非时间柱，每根柱同时累出价位明细与柱内 Delta 的高低。足迹、集群统计、成交量分布、
// Delta 一类指标都从这里取数，用同一份聚合，几处的数字才对得上（KATANAview 定的规则）。
// 柱的定义照 ATAS 的图表周期（Chart Periods and Types，2026-10-08 读自 help.atas.net）：
// - Tick：每 N 笔成交一根。
// - Volume：成交量攒到 N 收一根。一笔成交不拆开（ATAS 没写拆不拆；拆开的话一笔会在两根柱里各算一笔），所以柱的量可能略超 N。
// - Delta：柱内 Delta（主动买量减主动卖量）的绝对值到 N 收一根。
// - Range：最高最低之差到 N 个最小价位收一根；下一笔跳空、放进来会超过 N 时，它开下一根。
// - Renko：砖高 N 个最小价位，顺着走一块砖、反转要两块砖；带影线（形成时到过的最高最低）。砖的开收是砖的边，不是成交价。
//   一笔跳过几块砖时，这一笔连同之前攒的成交归第一块，其余几块是空砖（没有成交）。砖从 N 的整数倍起算。
// - Reversal：从开盘往一个方向走出 Probe 个最小价位之后，从那个方向的极值回撤 Value 个最小价位，收一根。
// - Trades（Order Flow 图型）：一笔一根；merge 时同一毫秒、同一方向、连着的几笔合成一根（跟磁带、ATAS 的 Cumulative trades 一样，
//   方向不明的不合），下一笔合不进来时收柱。
// 收柱的那一笔算在这根柱里，下一笔开新柱。
// - Line break / Kagi / Point & figure（#212）：价格型的柱，也从逐笔建，来源是每一笔的成交价（TradingView 的 Source 默认 Close，
//   逐笔上的「收盘价」就是成交价）。收柱的那一笔归哪根见 shapeOf：转向的那一笔开下一根，不是收上一根。三种的建法写在 shapeOf 上。
// 每个 UTC 日开头断开（照 NinjaTrader 的 Break at EOD）：前一天最后那根到日末就收，Renko 的砖重新起算。这样一天的柱只取决于
// 这一天的成交，多加载几天、往左补历史、实时接着算，同一天的柱都一样。
// Renko、Kagi、P&F 的格子也可以按价格百分比定（percent，盖过 ticks）：每个 UTC 日用当天第一笔的价格换成整数个最小价位，整天不变。
// TradingView 的 Percentage (LTP) 跟着最新价重算；那样同一天的柱会随加载到哪而变，跟上面的「按日定」冲突，所以不照它。
// 价格一律换成第几个最小价位的整数来算，没有浮点误差；方向不明的成交算进量与笔数，不进主动买卖，不动 Delta（不猜方向）——
// 除非开了 inferSide：数据源没给方向的成交先按买卖价、再按价格变动补推方向（trade-side.ts），补推只在这里发生，足迹、Delta、CVD 等指标读到的都是同一份。

export type TradeBarRule =
  /** ms 是桶长，桶从每个 UTC 日 0 点起算。 */
  | { type: 'time'; ms: number }
  | { type: 'tick'; trades: number }
  | { type: 'volume'; volume: number }
  | { type: 'delta'; delta: number }
  | { type: 'range'; ticks: number }
  | { type: 'renko'; ticks: number; percent?: number }
  | { type: 'reversal'; probe: number; value: number }
  | { type: 'trades'; merge: boolean }
  /** 新价线：每 ms 毫秒一根时间柱，它的收盘价高过前 lines 根线的最高、低于它们的最低才画新线（TradingView 常用 3 线）。 */
  | { type: 'lineBreak'; lines: number; ms: number }
  /** 卡吉图：价格从当前这条线的极值回头 ticks 个最小价位，换方向画新线。 */
  | { type: 'kagi'; ticks: number; percent?: number }
  /** 点数图：格子 ticks 个最小价位高，价格反向走 reversal 格换一列。 */
  | { type: 'pointFigure'; ticks: number; reversal: number; percent?: number }

/**
 * 正在形成的那根还差多少收柱（照 ATAS 开源的 Bar Timer，Technical/BarTimer.cs，2026-10-09 读）：Tick 差几笔、Volume 差多少量、
 * Delta 的绝对值差多少；Range、Renko 差几个最小价位（往上、往下收柱里近的那个，跟 ATAS 一样）；Reversal 过了 Probe 之后差几个最小价位
 * 回撤到收柱，没过 Probe 时不知道（ATAS 写 N/A）。
 */
export type BarProgress = { unit: 'trades' | 'volume' | 'delta' | 'ticks'; left: number }

export type TradeBars = {
  /** 建出的柱，时间升序（几根可以同一毫秒开）；最后一根可能还在形成。每次 push 之后是新的一份。 */
  readonly bars: readonly Bar[]
  /** 正在形成的那根还差多少收柱；没有正在形成的柱（刚收完、还没有成交）、时间柱与一笔一根时是 null。 */
  progress(): BarProgress | null
  /** 加一批逐笔（时间升序，接在上一批后面；比上一笔早的跳过）。返回这批改到的第一根柱的序号（一张主动单跨过收柱时，
   * 是它开始的那根收完的柱：只有 orderSizes、bigOrders 变），这批没有成交时是 bars.length。 */
  push(trades: readonly Trade[]): number
  /**
   * 从别处建好的时间柱接着建（数据源从存着的逐笔建的，getTradeBars）：整份换成 bars，最后一根当作还在形成，时间早于它最后一笔的成交不再收。
   * order 是最后一根里可能还没推完的那张主动单（RecordedBars 的 edge.order）：同一毫秒接着来的几笔并进它。
   * 只给时间柱用；bars 空着就是从头开始。
   */
  resume(bars: readonly Bar[], order: Order | null): void
  /** 只留最后 keep 根（Order Flow 一笔一根，实时一直往下建时丢掉最早的）。 */
  trim(keep: number): void
}

const DAY = 86_400_000

type Cell = { volume: number; trades: number; buy: number; sell: number }

/** 价格型柱（Line break、Kagi、Point & figure）的一条线 / 一列，价格以最小价位计。 */
type Line = {
  open: number
  high: number
  low: number
  close: number
  box?: number
  /** Kagi：这条线收在阳线（粗）上；turn 是这条线从中间换粗细的价位（没换就没有）。 */
  yang?: boolean
  turn?: number
}
/**
 * 价格型柱的状态机，一个 UTC 日一份。push 吃一笔成交的价格，返回这一笔对柱的影响：
 * idle 还没有第一根（先攒着，第一根出来时它们都算进第一根）；start 第一根出来；turn 转向，这一笔开下一根；same 还在当前这根里。
 * line 是当前这根；left 是当前价离开下一根还差几个最小价位。
 */
type Shape = {
  reset(): void
  push(tick: number): 'idle' | 'start' | 'turn' | 'same'
  line(): Line
  left(last: number): number
}

/** 正在形成的柱（总是最后一根）；价格以最小价位计。 */
type Forming = {
  time: number
  /** 最后一笔成交的时间与方向（Trades 合并用）。 */
  last: number
  side: Trade['side']
  day: number
  bucket: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  buy: number
  sell: number
  trades: number
  delta: number
  maxDelta: number
  minDelta: number
  cells: Map<number, Cell>
  /** 按成交前买一卖一分的段，平铺（见 Spreads）。 */
  spreads: number[]
  /** 每一笔主动单的大小（见 order-tally.ts）。 */
  orders: OrderTally
  /** 价格型柱：第一根出来之前这根不进 bars（攒着的成交都算进第一根）。别的柱总是 true。 */
  shown: boolean
  /** Point & figure：一格的高度（最小价位数），画 X / O 要用。 */
  box?: number
  /** Kagi：阳线（粗）与换粗细的价位（最小价位），见 Line。 */
  yang?: boolean
  turn?: number
}

/** 最小价位的小数位数（0.25 是 2 位，0.1 是 1 位）。 */
function decimalsOf(step: number): number {
  for (let places = 0; places < 12; places++)
    if (Math.abs(Math.round(step * 10 ** places) - step * 10 ** places) < 1e-9) return places
  return 12
}

/**
 * 三种价格型柱的建法（只参考行为，不抄代码）。来源与读取日期 2026-10-15：
 * - Line break（TradingView 帮助中心 Introduction to line break charts）：「收盘价高过前 N 根线的最高价才画新的上涨线，低于前 N 根线的最低价才画新的
 *   下跌线」，N（Number of lines）常用 3；收盘价还在前 N 根线的范围里不画新线。页面没写新线从哪开始：照通行画法，新线从上一根线实体的边开始
 *   （上涨线从上一根的实体顶、下跌线从实体底），所以顺着走是接着上一根的收，反转是从上一根的开（待核对：TradingView 实图）。
 *   第一根线以第一个收盘价为参照。Line break 没有格子大小，线有多大全看收盘价取自多细的数据：逐笔上每动一跳就是一根线（实测一天超过两万根），
 *   所以它的来源是「每 ms 毫秒一根时间柱的收盘价」（TradingView 里就是图上当前周期的收盘价），见 lbStep。
 * - Kagi（Learn to use Kagi charts）：从第一笔收盘价画起，价格顺着走就延长当前这条线，反向走够「反转量」才换方向：先画一条水平线接到
 *   上一条线的极值，再往反方向画到新价。Traditional 方法的反转量是一个固定价格幅度，这里是 N 个最小价位。页面没写第一条线怎么定：
 *   从第一笔价格走出一个反转量的那个方向（待核对）。TradingView 页面把上涨线叫阳线、下跌线叫阴线，粗细按它这条分（见 render/price-charts.ts）。
 * - Point & figure（Learn using point and figure charts）：X 列是涨、O 列是跌，一格一个字母，格子大小固定；顺着走够一格加一格，
 *   反向走够「格子大小 × 反转格数」才换列；X、O 列交替。页面没写格子怎么对齐、新列从哪一格开始：格子对齐在格子大小的整数倍上
 *   （价格落在 [i×格, (i+1)×格) 的第 i 格），换列时新列从旧列顶（底）往里缩一格开始，第一列把第一笔所在的格算进去（通行画法，待核对）。
 *   Source 取每一笔成交价（TradingView 默认 Close）；没有 One step back building、没有 High/Low 来源。
 * 价格都是最小价位的整数，没有浮点误差。
 */
function shapeOf(rule: TradeBarRule): Shape | null {
  if (rule.type === 'kagi') {
    const reversal = rule.ticks
    let ref: number | null = null
    let dir = 0
    let start = 0
    let end = 0
    // 阴阳：现在这条线的末端是阳（粗）还是阴（细）；turn 是这条线中途换粗细的价位。
    let yang = false
    let turn: number | null = null
    // 前一个肩（上一条上涨线的顶）与前一个腰（上一条下跌线的底），线换方向时记下刚结束那条的端点。
    let shoulder: number | null = null
    let waist: number | null = null
    // 往上超过前肩变阳、往下跌破前腰变阴，从那个价位起换；没突破就保持（一条线里最多换一次）。
    const breakout = () => {
      if (dir > 0 && !yang && shoulder !== null && end > shoulder) {
        yang = true
        turn = shoulder
      } else if (dir < 0 && yang && waist !== null && end < waist) {
        yang = false
        turn = waist
      }
    }
    return {
      reset() {
        ref = null
        dir = 0
        shoulder = null
        waist = null
      },
      push(tick) {
        if (dir === 0) {
          if (ref === null) ref = tick
          if (tick >= ref + reversal) dir = 1
          else if (tick <= ref - reversal) dir = -1
          else return 'idle'
          start = ref
          end = tick
          // 第一条线的阴阳：TradingView 页面没写，照第一条线的方向定（往上阳、往下阴，待核对）。
          yang = dir > 0
          turn = null
          return 'start'
        }
        if (dir * (tick - end) > 0) {
          end = tick
          breakout()
          return 'same'
        }
        if (dir * (end - tick) >= reversal) {
          if (dir > 0) shoulder = end
          else waist = end
          dir = -dir
          start = end
          end = tick
          turn = null
          breakout()
          return 'turn'
        }
        return 'same'
      },
      line() {
        const line: Line = { open: start, close: end, high: Math.max(start, end), low: Math.min(start, end), yang }
        if (turn !== null) line.turn = turn
        return line
      },
      left(last) {
        if (dir === 0) return ref === null ? reversal : Math.min(ref + reversal - last, last - (ref - reversal))
        return reversal - dir * (end - last)
      },
    }
  }
  if (rule.type === 'pointFigure') {
    const size = rule.ticks
    const reversal = rule.reversal
    let ref: number | null = null
    let dir = 0
    let low = 0
    let high = 0
    return {
      reset() {
        ref = null
        dir = 0
      },
      push(tick) {
        const box = Math.floor(tick / size)
        if (dir === 0) {
          if (ref === null) ref = box
          if (box >= ref + 1) {
            dir = 1
            low = ref
            high = box
          } else if (box <= ref - 1) {
            dir = -1
            high = ref
            low = box
          } else return 'idle'
          return 'start'
        }
        if (dir === 1) {
          if (box > high) high = box
          else if (box <= high - reversal) {
            dir = -1
            high -= 1
            low = box
            return 'turn'
          }
          return 'same'
        }
        if (box < low) low = box
        else if (box >= low + reversal) {
          dir = 1
          low += 1
          high = box
          return 'turn'
        }
        return 'same'
      },
      line() {
        const bottom = low * size
        const top = (high + 1) * size
        return dir > 0
          ? { open: bottom, close: top, high: top, low: bottom, box: size }
          : { open: top, close: bottom, high: top, low: bottom, box: size }
      },
      left(last) {
        if (dir === 0) {
          const box = ref ?? 0
          return Math.min((box + 1) * size - last, last - (box * size - 1))
        }
        // 向上的列：价格落到第 high − reversal 格或更低换列，即成交价 ≤ (high − reversal + 1) × 格 − 1。
        return dir > 0 ? last - ((high - reversal + 1) * size - 1) : (low + reversal) * size - last
      },
    }
  }
  return null
}

/** Line break 的状态：最近 lines 根线的开收（最老的在前），以及第一根线出来了没有。 */
type LbState = { lines: readonly { open: number; close: number }[]; started: boolean }
const LB_EMPTY: LbState = { lines: [], started: false }
const lbTop = (line: { open: number; close: number }) => Math.max(line.open, line.close)
const lbBottom = (line: { open: number; close: number }) => Math.min(line.open, line.close)
const lbRange = (state: LbState) => ({
  high: Math.max(...state.lines.map(lbTop)),
  low: Math.min(...state.lines.map(lbBottom)),
})

/**
 * Line break 吃一个收盘价（最小价位的整数），返回新状态和这一个收盘价对柱的影响（意思同 Shape.push）。纯函数：当前这根时间柱还没收，
 * 它的收盘价是暂定的，用同一个状态反复试。还没有线时放一根没有高度的线当参照，它在第一根线的范围里，不改变后面的判断。
 */
function lbStep(
  state: LbState,
  tick: number,
  count: number,
): { state: LbState; move: 'idle' | 'start' | 'turn' | 'same' } {
  const lines = state.lines.length === 0 ? [{ open: tick, close: tick }] : state.lines
  const { high, low } = lbRange({ lines, started: state.started })
  const prev = lines[lines.length - 1]
  const open = tick > high ? lbTop(prev) : tick < low ? lbBottom(prev) : null
  if (open === null) return { state: { lines, started: state.started }, move: state.started ? 'same' : 'idle' }
  return {
    state: { lines: [...lines, { open, close: tick }].slice(-count), started: true },
    move: state.started ? 'turn' : 'start',
  }
}

const lbLine = (state: LbState): Line => {
  const last = state.lines[state.lines.length - 1]
  return { open: last.open, close: last.close, high: lbTop(last), low: lbBottom(last) }
}

/** inferSide：数据源没给主动方向的成交补推方向（默认关，照 TradingView）；每个 UTC 日各起一份推断状态。 */
export type TradeBarOptions = { inferSide?: boolean }

export function tradeBars(given: TradeBarRule, tickSize: number, options: TradeBarOptions = {}): TradeBars {
  // 按百分比定格子时，ticks 每天换一次（见 step 里的换日）。
  let rule = given
  const places = decimalsOf(tickSize)
  const price = (tick: number) => Number((tick * tickSize).toFixed(places))
  const roundPrice = (value: number) => price(Math.round(value / tickSize))
  let bars: Bar[] = []
  let forming: Forming | null = null
  let lastTime = -Infinity
  let day: number | null = null
  // Renko：上一块砖的收（最小价位）与方向；这一天还没有砖时 dir 是 0、last 是起算的整数倍。
  let last = 0
  let dir = 0
  // Line break / Kagi / Point & figure：当前这根线（列）的状态机；最后一笔的价格（还差多少换线用）。
  let shape = shapeOf(rule)
  let lastTick = 0
  // bars 末尾有几根是 push 放的快照（正在形成的那根；Line break 还有一根暂定的）。
  let tailCount = 0
  // Line break：已收的线的状态；当前这根时间柱里还没收的成交，以及它的开头。
  let lb: LbState = LB_EMPTY
  let pending: Trade[] = []
  let pendingBucket = 0
  let infer = options.inferSide === true ? sideInferrer() : null
  // 一张主动单跨过收柱（后面几笔同一毫秒、同一方向）：整张记在它开始的那根里，不按收柱的地方拆小，换哪种柱大小都一样。
  // tally 是那根收完的柱的单，at 是它的序号；grown 是又并进了几笔、那根还没换成新的。
  let carry: { tally: OrderTally; at: number; grown: boolean } | null = null
  /** 这批里换过的最早那根收完的柱。 */
  let touched = Infinity
  const settleCarry = () => {
    if (!carry?.grown) return
    bars[carry.at] = { ...bars[carry.at], ...carry.tally.snapshot() }
    touched = Math.min(touched, carry.at)
    carry.grown = false
  }

  const priceVolumes = (cells: Map<number, Cell>) => {
    const ticks = [...cells.keys()].sort((a, b) => a - b)
    const rows = new Float64Array(ticks.length * PRICE_VOLUME.stride)
    let at = 0
    for (const tick of ticks) {
      const cell = cells.get(tick)!
      rows[at + PRICE_VOLUME.price] = price(tick)
      rows[at + PRICE_VOLUME.volume] = cell.volume
      rows[at + PRICE_VOLUME.trades] = cell.trades
      rows[at + PRICE_VOLUME.buyVolume] = cell.buy
      rows[at + PRICE_VOLUME.sellVolume] = cell.sell
      at += PRICE_VOLUME.stride
    }
    return rows
  }

  const snapshot = (bar: Forming): Bar => ({
    time: bar.time,
    open: price(bar.open),
    high: price(bar.high),
    low: price(bar.low),
    close: price(bar.close),
    volume: bar.volume,
    buyVolume: bar.buy,
    priceVolumes: priceVolumes(bar.cells),
    ...(bar.spreads.length === 0 ? {} : { spreads: Float64Array.from(bar.spreads) }),
    ...bar.orders.snapshot(),
    maxDelta: bar.maxDelta,
    minDelta: bar.minDelta,
    lastTime: bar.last,
    ...(bar.box === undefined ? {} : { box: price(bar.box) }),
    ...(bar.yang === undefined ? {} : { yang: bar.yang }),
    ...(bar.turn === undefined ? {} : { turn: price(bar.turn) }),
  })

  const open = (trade: Trade, tick: number, bucket: number): Forming => ({
    time: rule.type === 'time' ? bucket : trade.time,
    last: trade.time,
    side: trade.side,
    day: day!,
    bucket,
    open: tick,
    high: tick,
    low: tick,
    close: tick,
    volume: 0,
    buy: 0,
    sell: 0,
    trades: 0,
    delta: 0,
    maxDelta: -Infinity,
    minDelta: Infinity,
    cells: new Map(),
    spreads: [],
    orders: orderTally(roundPrice),
    shown: shape === null && rule.type !== 'lineBreak',
  })

  const close = () => {
    const { orders } = forming!
    bars.push(snapshot(forming!))
    if (orders.unfinished()) carry = { tally: orders, at: bars.length - 1, grown: false }
    forming = null
  }

  const tickOf = (trade: Trade) => Math.round(trade.price / tickSize)
  const copy = (bar: Forming): Forming => ({
    ...bar,
    cells: new Map([...bar.cells].map(([tick, cell]) => [tick, { ...cell }])),
    spreads: [...bar.spreads],
    orders: bar.orders.clone(),
  })
  /** 价格型柱：这一根的开高低收就是线（列）本身，不是成交价。 */
  const applyLine = (bar: Forming, line: Line) => {
    bar.open = line.open
    bar.high = line.high
    bar.low = line.low
    bar.close = line.close
    bar.box = line.box
    bar.yang = line.yang
    bar.turn = line.turn
  }

  const add = (bar: Forming, trade: Trade, tick: number) => {
    bar.high = Math.max(bar.high, tick)
    bar.low = Math.min(bar.low, tick)
    bar.close = tick
    bar.last = trade.time
    bar.volume += trade.amount
    bar.trades += 1
    let cell = bar.cells.get(tick)
    if (!cell) {
      cell = { volume: 0, trades: 0, buy: 0, sell: 0 }
      bar.cells.set(tick, cell)
    }
    cell.volume += trade.amount
    cell.trades += 1
    if (trade.side === 'buy') {
      bar.buy += trade.amount
      cell.buy += trade.amount
      bar.delta += trade.amount
    }
    if (trade.side === 'sell') {
      bar.sell += trade.amount
      cell.sell += trade.amount
      bar.delta -= trade.amount
    }
    bar.maxDelta = Math.max(bar.maxDelta, bar.delta)
    bar.minDelta = Math.min(bar.minDelta, bar.delta)
    addSpread(bar, trade)
    if (carry?.tally.continues(trade.time, trade.side)) carry.grown = true
    else {
      settleCarry()
      carry = null
    }
    const orders = carry?.tally ?? bar.orders
    orders.add(trade.time, trade.side, trade.price, trade.amount)
  }

  /** 价差分段（照 ATAS Spread Volumes）：买一或卖一跟上一段不同就开新段，主动买记在卖一、主动卖记在买一。 */
  const addSpread = (bar: Forming, trade: Trade) => {
    const quote = trade.before
    if (!quote || trade.side === 'unknown') return
    // ATAS 的 TradeDirection.Between：价格在买一卖一中间的那笔不算。
    if (trade.price > quote.bid && trade.price < quote.ask) return
    const spreads = bar.spreads
    const at = spreads.length - SPREAD.stride
    if (at < 0 || spreads[at + SPREAD.bid] !== quote.bid || spreads[at + SPREAD.ask] !== quote.ask)
      spreads.push(quote.bid, quote.ask, 0, 0)
    const last = spreads.length - SPREAD.stride
    spreads[last + (trade.side === 'buy' ? SPREAD.buyVolume : SPREAD.sellVolume)] += trade.amount
  }

  /** Renko：这一笔之后够几块砖就收几块；第一块是正在形成的那根（带着成交），其余是空砖。 */
  const bricks = (trade: Trade, tick: number, size: number) => {
    for (let first = true; ; first = false) {
      const up = dir < 0 ? last + size : last
      const down = dir > 0 ? last - size : last
      let from: number
      let to: number
      if (tick >= up + size) {
        from = up
        to = up + size
        dir = 1
      } else if (tick <= down - size) {
        from = down
        to = down - size
        dir = -1
      } else return
      last = to
      if (first) {
        const bar = forming!
        bar.open = from
        bar.close = to
        bar.high = Math.max(bar.high, from, to)
        bar.low = Math.min(bar.low, from, to)
        close()
      } else {
        bars.push({
          time: trade.time,
          open: price(from),
          high: price(Math.max(from, to)),
          low: price(Math.min(from, to)),
          close: price(to),
          volume: 0,
          buyVolume: 0,
          priceVolumes: new Float64Array(0),
          maxDelta: 0,
          minDelta: 0,
          lastTime: trade.time,
        })
      }
    }
  }

  /**
   * Line break：那根时间柱收了，用它的收盘价定要不要画新线，它里面的成交归新线（画了）或当前这根（没画）。
   * 第一根线出来之前的成交攒在一根还不显示的柱里，第一根出来时都算进它。
   */
  const settle = () => {
    if (rule.type !== 'lineBreak' || pending.length === 0) return
    const { state, move } = lbStep(lb, tickOf(pending[pending.length - 1]), rule.lines)
    lb = state
    if (move === 'turn' && forming) close()
    const bar = (forming ??= open(pending[0], tickOf(pending[0]), 0))
    for (const trade of pending) add(bar, trade, tickOf(trade))
    if (move !== 'idle') bar.shown = true
    if (bar.shown) applyLine(bar, lbLine(lb))
    pending = []
  }

  /** Line break 末尾要放的快照：当前这根，以及还没收的那根时间柱按它现在的收盘价会画出的暂定线（TradingView 的 Projection 柱）。 */
  const tailBars = (): Bar[] => {
    if (rule.type !== 'lineBreak' || pending.length === 0) return forming?.shown ? [snapshot(forming)] : []
    const { state, move } = lbStep(lb, tickOf(pending[pending.length - 1]), rule.lines)
    const grown = (base: Forming | null, line: LbState) => {
      const bar = base ? copy(base) : open(pending[0], tickOf(pending[0]), 0)
      for (const trade of pending) add(bar, trade, tickOf(trade))
      applyLine(bar, lbLine(line))
      return snapshot(bar)
    }
    if (move === 'turn') return [snapshot(forming!), grown(null, state)]
    if (move === 'start') return [grown(forming, state)]
    return forming?.shown ? [grown(forming, lb)] : []
  }

  const step = (raw: Trade) => {
    const tick = tickOf(raw)
    const today = Math.floor(raw.time / DAY)
    if (today !== day) {
      settle()
      // 价格型柱在第一根出来之前攒着的成交，到日末还没有第一根就不进任何柱。
      if (forming?.shown) close()
      else forming = null
      day = today
      if ((given.type === 'renko' || given.type === 'kagi' || given.type === 'pointFigure') && given.percent) {
        rule = { ...given, ticks: Math.max(1, Math.round((tick * given.percent) / 100)) }
        shape = shapeOf(rule)
      }
      last = rule.type === 'renko' ? Math.round(tick / rule.ticks) * rule.ticks : 0
      dir = 0
      shape?.reset()
      lb = LB_EMPTY
      if (infer) infer = sideInferrer()
    }
    const trade = infer ? infer(raw) : raw
    lastTick = tick
    if (rule.type === 'lineBreak') {
      const bucket = Math.floor(trade.time / rule.ms) * rule.ms
      if (pending.length > 0 && bucket !== pendingBucket) settle()
      pendingBucket = bucket
      pending.push(trade)
      return
    }
    // 时间柱的桶从当日 0 点起算（不整除一天的周期，当天最后一根截短，次日重新起算），跟数据源的 K 线桶一样。
    const bucket = rule.type === 'time' ? today * DAY + Math.floor((trade.time - today * DAY) / rule.ms) * rule.ms : 0
    if (forming && rule.type === 'time' && forming.bucket !== bucket) close()
    if (forming && rule.type === 'range' && Math.max(forming.high, tick) - Math.min(forming.low, tick) > rule.ticks)
      close()
    if (
      forming &&
      rule.type === 'trades' &&
      !(rule.merge && trade.side !== 'unknown' && forming.side === trade.side && forming.last === trade.time)
    )
      close()
    // 价格型柱：转向的那一笔开下一根（先收当前这根）；第一根出来之前攒在一根还不显示的柱里。
    const move = shape?.push(tick)
    if (move === 'turn' && forming) close()
    const bar = (forming ??= open(trade, tick, bucket))
    if (shape) bar.shown = move !== 'idle' || bar.shown
    add(bar, trade, tick)
    if (shape && bar.shown) applyLine(bar, shape.line())
    switch (rule.type) {
      case 'tick':
        if (bar.trades >= rule.trades) close()
        break
      case 'volume':
        if (bar.volume >= rule.volume) close()
        break
      case 'delta':
        if (Math.abs(bar.delta) >= rule.delta) close()
        break
      case 'range':
        if (bar.high - bar.low >= rule.ticks) close()
        break
      case 'reversal':
        if (
          (bar.high - bar.open >= rule.probe && bar.high - tick >= rule.value) ||
          (bar.open - bar.low >= rule.probe && tick - bar.low >= rule.value)
        )
          close()
        break
      case 'renko':
        bricks(trade, tick, rule.ticks)
        break
      case 'time':
      case 'trades':
      case 'kagi':
      case 'pointFigure':
        break
    }
  }

  return {
    get bars() {
      return bars
    },
    push(trades) {
      // 正在形成的那根总在最后：先拿掉它上一次的快照，收柱时、这批算完时再放回去。
      bars = tailCount > 0 ? bars.slice(0, -tailCount) : [...bars]
      const from = bars.length
      touched = from
      let changed = false
      for (const trade of trades) {
        if (trade.time < lastTime) continue
        lastTime = trade.time
        changed = true
        step(trade)
      }
      settleCarry()
      const tail = tailBars()
      tailCount = tail.length
      bars.push(...tail)
      return changed ? touched : bars.length
    },
    resume(given, order) {
      if (rule.type !== 'time') throw new Error('only time bars can be resumed')
      bars = [...given]
      const last = bars.at(-1)
      tailCount = last ? 1 : 0
      forming = null
      carry = null
      lastTime = -Infinity
      day = null
      if (!last) return
      lastTime = last.lastTime ?? last.time
      day = Math.floor(last.time / DAY)
      const rows = last.priceVolumes ?? new Float64Array(0)
      const cells = new Map<number, Cell>()
      let trades = 0
      for (let at = 0; at < rows.length; at += PRICE_VOLUME.stride) {
        trades += rows[at + PRICE_VOLUME.trades]
        cells.set(Math.round(rows[at + PRICE_VOLUME.price] / tickSize), {
          volume: rows[at + PRICE_VOLUME.volume],
          trades: rows[at + PRICE_VOLUME.trades],
          buy: rows[at + PRICE_VOLUME.buyVolume],
          sell: rows[at + PRICE_VOLUME.sellVolume],
        })
      }
      const buy = last.buyVolume ?? 0
      let sell = 0
      for (const cell of cells.values()) sell += cell.sell
      const tick = (value: number) => Math.round(value / tickSize)
      forming = {
        time: last.time,
        last: lastTime,
        side: 'unknown',
        day,
        bucket: last.time,
        open: tick(last.open),
        high: tick(last.high),
        low: tick(last.low),
        close: tick(last.close),
        volume: last.volume,
        buy,
        sell,
        trades,
        delta: buy - sell,
        maxDelta: last.maxDelta ?? buy - sell,
        minDelta: last.minDelta ?? buy - sell,
        cells,
        spreads: [...(last.spreads ?? [])],
        orders: resumeOrders(roundPrice, last, order),
        shown: true,
      }
    },
    trim(keep) {
      const cut = bars.length - keep
      if (cut <= 0) return
      bars = bars.slice(cut)
      carry = carry && carry.at >= cut ? { ...carry, at: carry.at - cut } : null
    },
    progress() {
      if (rule.type === 'lineBreak') {
        // 还差多少画新线：按暂定的线（还没收的那根时间柱按现在的收盘价）算，不然已经破了的会得出负数。
        const now = pending.length > 0 ? lbStep(lb, lastTick, rule.lines).state : lb
        if (now.lines.length === 0) return null
        const { high, low } = lbRange(now)
        return { unit: 'ticks', left: Math.min(high + 1 - lastTick, lastTick - (low - 1)) }
      }
      const bar = forming
      if (!bar) return null
      switch (rule.type) {
        case 'tick':
          return { unit: 'trades', left: rule.trades - bar.trades }
        case 'volume':
          return { unit: 'volume', left: rule.volume - bar.volume }
        case 'delta':
          return { unit: 'delta', left: rule.delta - Math.abs(bar.delta) }
        // 高低差到 N 收：往上到 low + N、往下到 high − N。
        case 'range':
          return {
            unit: 'ticks',
            left: Math.min(bar.low + rule.ticks - bar.close, bar.close - (bar.high - rule.ticks)),
          }
        case 'renko': {
          // 跟 bricks() 同一个边：顺着走一块砖、反转两块砖。
          const up = (dir < 0 ? last + rule.ticks : last) + rule.ticks
          const down = (dir > 0 ? last - rule.ticks : last) - rule.ticks
          return { unit: 'ticks', left: Math.min(up - bar.close, bar.close - down) }
        }
        case 'reversal': {
          const lefts: number[] = []
          if (bar.high - bar.open >= rule.probe) lefts.push(rule.value - (bar.high - bar.close))
          if (bar.open - bar.low >= rule.probe) lefts.push(rule.value - (bar.close - bar.low))
          return lefts.length ? { unit: 'ticks', left: Math.min(...lefts) } : null
        }
        case 'kagi':
        case 'pointFigure':
          return { unit: 'ticks', left: shape!.left(lastTick) }
        case 'time':
        case 'trades':
          return null
      }
    },
  }
}
