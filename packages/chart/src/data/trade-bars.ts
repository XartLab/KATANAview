import { PRICE_VOLUME, type Bar } from '../model/types'
import type { Trade } from './datafeed'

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
// 每个 UTC 日开头断开（照 NinjaTrader 的 Break at EOD）：前一天最后那根到日末就收，Renko 的砖重新起算。这样一天的柱只取决于
// 这一天的成交，多加载几天、往左补历史、实时接着算，同一天的柱都一样。
// 价格一律换成第几个最小价位的整数来算，没有浮点误差；方向不明的成交算进量与笔数，不进主动买卖，不动 Delta（不猜方向）。

export type TradeBarRule =
  /** ms 是桶长，桶从每个 UTC 日 0 点起算。 */
  | { type: 'time'; ms: number }
  | { type: 'tick'; trades: number }
  | { type: 'volume'; volume: number }
  | { type: 'delta'; delta: number }
  | { type: 'range'; ticks: number }
  | { type: 'renko'; ticks: number }
  | { type: 'reversal'; probe: number; value: number }
  | { type: 'trades'; merge: boolean }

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
  /** 加一批逐笔（时间升序，接在上一批后面；比上一笔早的跳过）。返回这批改到的第一根柱的序号，这批没有成交时是 bars.length。 */
  push(trades: readonly Trade[]): number
  /** 只留最后 keep 根（Order Flow 一笔一根，实时一直往下建时丢掉最早的）。 */
  trim(keep: number): void
}

const DAY = 86_400_000

type Cell = { volume: number; trades: number; buy: number; sell: number }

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
}

/** 最小价位的小数位数（0.25 是 2 位，0.1 是 1 位）。 */
function decimalsOf(step: number): number {
  for (let places = 0; places < 12; places++)
    if (Math.abs(Math.round(step * 10 ** places) - step * 10 ** places) < 1e-9) return places
  return 12
}

export function tradeBars(rule: TradeBarRule, tickSize: number): TradeBars {
  const places = decimalsOf(tickSize)
  const price = (tick: number) => Number((tick * tickSize).toFixed(places))
  let bars: Bar[] = []
  let forming: Forming | null = null
  let lastTime = -Infinity
  let day: number | null = null
  // Renko：上一块砖的收（最小价位）与方向；这一天还没有砖时 dir 是 0、last 是起算的整数倍。
  let last = 0
  let dir = 0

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
    maxDelta: bar.maxDelta,
    minDelta: bar.minDelta,
    lastTime: bar.last,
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
  })

  const close = () => {
    bars.push(snapshot(forming!))
    forming = null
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

  const step = (trade: Trade) => {
    const tick = Math.round(trade.price / tickSize)
    const today = Math.floor(trade.time / DAY)
    if (today !== day) {
      if (forming) close()
      day = today
      last = rule.type === 'renko' ? Math.round(tick / rule.ticks) * rule.ticks : 0
      dir = 0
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
    const bar = (forming ??= open(trade, tick, bucket))
    add(bar, trade, tick)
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
        break
    }
  }

  return {
    get bars() {
      return bars
    },
    push(trades) {
      // 正在形成的那根总在最后：先拿掉它上一次的快照，收柱时、这批算完时再放回去。
      bars = forming ? bars.slice(0, -1) : [...bars]
      const from = bars.length
      let changed = false
      for (const trade of trades) {
        if (trade.time < lastTime) continue
        lastTime = trade.time
        changed = true
        step(trade)
      }
      if (forming) bars.push(snapshot(forming))
      return changed ? from : bars.length
    },
    trim(keep) {
      if (bars.length > keep) bars = bars.slice(bars.length - keep)
    },
    progress() {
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
        case 'time':
        case 'trades':
          return null
      }
    },
  }
}
