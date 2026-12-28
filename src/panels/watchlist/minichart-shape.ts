// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/market/datafeed'
import {
  CN_MINUTE_SLOTS,
  cnAverage,
  cnAxis,
  cnCandles,
  cnMinuteSlot,
  m4Indices,
  toneAgainst,
  type AxisMode,
  type CnCandle,
  type CnSession,
  cnDay,
} from '@katanaview/market/cn-minichart'

// 自选小图的几何（#2978）：一天的分钟柱 → 像素坐标的折线、均价线、昨收线、涨跌停带、竞价窄栏；日 K → 蜡烛的矩形。
// 只算坐标（纯函数），颜色由 CSS 的 token 给（涨跌色跟「涨跌颜色」设置走）。价格的口径（午休拼接、纵轴、降采样）在市场包 cn-minichart.ts。

/** 上下各留多少像素：线宽 1.25 的一半加抗锯齿的半个像素，贴着涨跌停的线不被格子切掉。 */
const PAD_Y = 2
/**
 * 竞价窄栏宽 10 像素、跟右边的连续竞价隔 3 像素：栏里只有 09:25 开盘价一个点（半径 2，见 AUCTION_DOT），点两边各留 3 像素，
 * 指针也落得进去。TSP 的窄栏（总宽 20%–40%）画的是 09:15–09:25 的轨迹与量柱，我们没有轨迹数据，只放一个点不要那么宽（#2981 评审）。
 */
const AUCTION_WIDTH = 10
const AUCTION_GAP = 3
/** 开盘价那一点的半径（像素）。 */
export const AUCTION_DOT = 2

export type IntradayShape = {
  width: number
  height: number
  /** 连续竞价那一段从哪个横坐标起（没有竞价窄栏是 0）。 */
  plotX0: number
  /** 昨收线的纵坐标；没有昨收（除权或确认不了）是 null，不画。 */
  baseY: number | null
  /** 涨跌停带的上下沿（只在涨跌停轴下给）。 */
  band: { upY: number; downY: number } | null
  /** 价格线、均价线（SVG path 的 d）；均价线没有成交量时是 null。 */
  price: string
  average: string | null
  /** 末点相对昨收：涨、跌、压线。 */
  tone: 'up' | 'down' | 'flat'
  /** 悬停用：交易时段里的柱（09:30 之前的不算）与它们在 0 到 1 上的横坐标（按连续竞价那一段算）。 */
  minutes: Bar[]
  xs: number[]
  /** 竞价窄栏：栏宽 x1，开盘价那一点在 (x, y)。 */
  auction: { x: number; x1: number; y: number; tone: 'up' | 'down' | 'flat'; price: number } | null
  /** 末点（画一个小点）。 */
  last: { x: number; y: number }
  /** 纵轴是不是真按涨跌停对称画的（涨跌停轴但这只不设涨跌幅时是 false）。 */
  limited: boolean
}

const fixed = (value: number) => Math.round(value * 100) / 100
/** 1 像素宽的横线落在半像素上，不糊成两行灰（昨收线、涨跌停带）。 */
const snap = (value: number) => Math.round(value - 0.5) + 0.5

/** 一串点连成 path：M x y L x y …（坐标保留两位小数）。 */
function pathOf(points: readonly (readonly [number, number])[]): string {
  return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${fixed(x)} ${fixed(y)}`).join('')
}

/**
 * 一天的分时画进 width × height：bars 是那天的分钟柱（升序，可以带 09:30 之前开盘集合竞价的点），base 是昨收，band 是涨跌停价。
 * base 是 null（除权除息或确认不了）时只画价格线：纵轴按这天的数据，没有昨收线、涨跌停带，颜色取平。
 * auction 开着时左边留竞价窄栏，画开盘价（09:30 之前那一点的价；没有那一点就用第一根的开盘价，交易所规则里开盘价就是集合竞价的成交价）。
 * 没有一根落在交易时段里时返回 null。
 */
export function intradayShape(input: {
  bars: readonly Bar[]
  base: number | null
  band: { up: number; down: number } | null
  mode: AxisMode
  auction: boolean
  width: number
  height: number
}): IntradayShape | null {
  const { base, band, mode, width, height } = input
  const minutes: Bar[] = []
  const slots: number[] = []
  let preOpen: Bar | null = null
  for (const bar of input.bars) {
    const slot = cnMinuteSlot(bar.time)
    if (slot === null) preOpen = bar
    else {
      minutes.push(bar)
      slots.push(slot)
    }
  }
  if (minutes.length === 0) return null
  const average = cnAverage(minutes)
  const auctionPrice = input.auction ? (preOpen?.close ?? minutes[0].open) : null
  let low = Infinity
  let high = -Infinity
  for (let i = 0; i < minutes.length; i += 1) {
    low = Math.min(low, minutes[i].close, average[i] ?? Infinity)
    high = Math.max(high, minutes[i].close, average[i] ?? -Infinity)
  }
  if (auctionPrice !== null) {
    low = Math.min(low, auctionPrice)
    high = Math.max(high, auctionPrice)
  }
  const axis = base === null ? cnAxis(low, low, high, 'auto', null) : cnAxis(base, low, high, mode, band)
  const toneOf = (value: number) => (base === null ? 'flat' : toneAgainst(value, base))
  const span = axis.max - axis.min
  const y = (value: number) => (span > 0 ? PAD_Y + (1 - (value - axis.min) / span) * (height - 2 * PAD_Y) : height / 2)
  const auctionWidth = auctionPrice === null ? 0 : AUCTION_WIDTH
  const plotX0 = auctionWidth === 0 ? 0 : auctionWidth + AUCTION_GAP
  const plotWidth = Math.max(1, width - plotX0)
  const xs = slots.map((slot) => slot / (CN_MINUTE_SLOTS - 1))
  const xOf = (fraction: number) => plotX0 + fraction * plotWidth
  const closes = minutes.map((bar) => bar.close)
  const kept = m4Indices(xs, closes, plotWidth)
  const price = pathOf(kept.map((i) => [xOf(xs[i]), y(closes[i])] as const))
  const keptAverage = m4Indices(xs, average, plotWidth)
  const averagePath =
    keptAverage.length >= 2 ? pathOf(keptAverage.map((i) => [xOf(xs[i]), y(average[i] as number)] as const)) : null
  const lastIndex = minutes.length - 1
  return {
    width,
    height,
    plotX0,
    baseY: base === null ? null : snap(y(base)),
    band: axis.limited && band ? { upY: snap(y(band.up)), downY: snap(y(band.down)) } : null,
    price,
    average: averagePath,
    tone: toneOf(closes[lastIndex]),
    minutes,
    xs,
    auction:
      auctionPrice === null
        ? null
        : {
            x: auctionWidth / 2,
            x1: auctionWidth,
            y: y(auctionPrice),
            tone: toneOf(auctionPrice),
            price: auctionPrice,
          },
    last: { x: xOf(xs[lastIndex]), y: y(closes[lastIndex]) },
    limited: axis.limited,
  }
}

/**
 * 画的那天跟今天的关系：today 是今天；earlier 是更早的一天（盘前、休市日照画最近一个交易日的，悬停说是哪天）；
 * halted 是今天开市、过了 09:31 还没有今天的分钟线（停牌，或数据源还没给）：写「—」不画旧的，免得当成今天的走势。
 * 09:31 是第一根分钟线（09:30–09:31）收完的时刻，之前数据源可能还没出今天的第一根。clock 是北京时间「HH:MM」。
 */
export function sessionDayState(day: string, today: string, clock: string, tradingToday: boolean) {
  if (day === today) return 'today'
  return tradingToday && day < today && clock >= '09:31' ? 'halted' : 'earlier'
}

/**
 * 这一天的昨收。分钟线不复权，前一天最后一根收盘在除权除息日不是昨收，所以：今天用行情给的（交易所的除权参考价）；
 * 否则只有除权日列表（exDays，null 是没取到）确认前一根之后到这天没有除权，才用前一天最后一根收盘。
 * exRights 说明为什么没有昨收：'yes' 那天除过权，'unknown' 确认不了；本来就没有前一天的柱是 null。
 */
export function sessionBase(input: {
  bars: readonly Bar[]
  session: CnSession
  isToday: boolean
  prevClose: number | null
  exDays: readonly string[] | null
}): { base: number | null; exRights: 'yes' | 'unknown' | null } {
  const { bars, session, isToday, prevClose, exDays } = input
  if (isToday && prevClose !== null) return { base: prevClose, exRights: null }
  if (session.previousClose === null) return { base: null, exRights: null }
  if (exDays === null) return { base: null, exRights: 'unknown' }
  const before = cnDay(bars[bars.length - session.bars.length - 1].time)
  if (exDays.some((day) => day > before && day <= session.day)) return { base: null, exRights: 'yes' }
  return { base: session.previousClose, exRights: null }
}

/**
 * 手里的分钟柱新不新：stale 是取数失败、画的是旧柱；failed 是换了日而取数失败（不能说成停牌）；
 * halted 是取数成功但今天没有分钟成交。
 */
export function freshness(error: string | null, dayState: ReturnType<typeof sessionDayState> | null) {
  if (dayState === 'halted') return error ? 'failed' : 'halted'
  return error ? 'stale' : 'current'
}

export type CandleRect = {
  tone: 'up' | 'down' | 'flat'
  /** 影线的横坐标与上下端。 */
  x: number
  high: number
  low: number
  /** 实体：左、上、宽、高（高至少 1 像素，一字板也看得见）。 */
  left: number
  top: number
  bodyWidth: number
  bodyHeight: number
}

/**
 * 日 K 画进 width × height，按整像素排，一眼看得出是 K 线（#2981 评审：20 根放 150 像素原来像散点短横）：
 * 格宽 = 列宽 ÷ 根数（铺满列宽），每根的左沿取整。一格够 4 像素时实体 = 格宽取整 − 1（至少 3 像素，至少留 1 像素间距）；
 * 不够 4 像素但够 2 像素时实体 2、间距 0 或 1（60 根放 120 像素以上）；再窄（60 根放 84 像素的最窄列）实体 1，只剩轮廓。影线 1 像素、与实体同色（颜色在 CSS），落在实体中间那一列。
 * 纵轴是这些蜡烛的最低到最高（含影线），上下各留 PAD_Y。不够根数时靠右排（最新的在右边）。没有蜡烛返回 null。
 */
export function candleShape(
  bars: readonly Bar[],
  count: number,
  width: number,
  height: number,
): { candles: CnCandle[]; rects: CandleRect[]; slot: number; offset: number } | null {
  const candles = cnCandles(bars, count)
  if (candles.length === 0) return null
  let low = Infinity
  let high = -Infinity
  for (const { bar } of candles) {
    low = Math.min(low, bar.low)
    high = Math.max(high, bar.high)
  }
  const span = high - low
  const y = (value: number) => (span > 0 ? PAD_Y + (1 - (value - low) / span) * (height - 2 * PAD_Y) : height / 2)
  const slot = width / Math.max(count, candles.length)
  const bodyWidth = slot >= 4 ? Math.floor(slot) - 1 : slot >= 2 ? 2 : 1
  const offset = Math.max(0, Math.floor(width - slot * candles.length))
  const rects = candles.map(({ bar, tone }, i) => {
    // 格宽可以是小数（铺满列宽），左沿取整：相邻两根的间距是 0 或 1 像素，不会叠在一起。
    const left = offset + Math.floor(slot * i)
    const top = Math.round(y(Math.max(bar.open, bar.close)))
    const bottom = Math.round(y(Math.min(bar.open, bar.close)))
    return {
      tone,
      x: left + Math.floor((bodyWidth - 1) / 2) + 0.5,
      high: Math.round(y(bar.high)),
      low: Math.round(y(bar.low)),
      left,
      top: Math.min(top, height - PAD_Y - 1),
      bodyWidth,
      bodyHeight: Math.max(1, bottom - top),
    }
  })
  return { candles, rects, slot, offset }
}
