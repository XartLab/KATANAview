// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart/datafeed'
import type { AdjustFactor } from '../adjust'
import type { Quote24h } from '../instruments'
import { parseFrame, type Frame } from '../frames'
import { formatSymbolRef } from '../catalog'
import { boardOf, flagsOf } from '../rules'
import { bucketEnd, bucketRule, bucketStart, combineBars } from '../resample'
import {
  MINUTE,
  SECONDS,
  SIM_EPOCH,
  minuteDetail,
  minuteIndex,
  minuteVolume,
  priceAt,
  round,
  type MinuteDetail,
  type SimInstrument,
  type SimSpec,
} from './minute'
import {
  clampBar,
  dayReference,
  hasBarsIn,
  hasSessions,
  isBarMinute,
  latestOpenedDay,
  simAdjustFactors,
} from './ashare'
import { minuteExtremes, minuteNodes } from './path'
import { secondTrades } from './trades'

// 模拟市场：只给开发与测试用（决策记录 0009）。价格路径见 path.ts；这里把路径变成 K 线与成交量。
// - 1 分钟 K 线：开收是分钟节点，高低按布朗桥极值抽；1 秒 K 线是拉伸到同样高低的秒点；更大的周期由分钟合成。
//   所以各周期的开收高低都对得上。
// - 成交量：每分钟一个量，跟这一分钟的价格变动与时段挂钩；要秒级时按秒拆开，加起来正好是分钟的量。
// - 逐笔（trades.ts）把每一秒拆成多笔，合起来正好是这一秒的 K 线；正在走的那一秒按到 now 为止的成交算。
// - 历史从 SIM_EPOCH 开始，之前没有数据。路径是确定的：刷新页面、重跑测试，同一时间的数都一样；实时那一根随时钟往前走。

const DAY = 86_400_000

/**
 * 模拟品种的数量步长与最小下单量：量级照真实交易所里价位相近的现货，让开发和测试里的再平衡、下单表单有「整手」可取整；
 * 只在模拟市场里有（决策记录 0009，正式构建没有这个市场）。出处：Binance.US「Trading Limits」页
 * https://www.binance.us/trade-limits 的「Minimum Trade Amount」列（数量步长），2026-10-16 读取：
 * SOL/USDT 0.001（与该所公告 9843810 一致：2024-04-29 起由 0.01 改为 0.001）、XRP/USDT 0.1（公告 11420856：2025-05-26 起由 1 改为 0.1）、
 * BTC/USDT 0.00001、ETH/USDT 0.0001。对应关系只按价位量级配：SIM1 约 6 万 ↔ BTC，SIM2 约 3000 ↔ ETH，SIM3 约 150 ↔ SOL，SIM4 约 0.5 ↔ XRP。
 * SIM1、SIM2 是永续，这里拿同价位现货的步长当参考，不是永续合约的 LOT_SIZE（没读到来源，待核对）。
 * 最小下单量：那一页的「Minimum Order Size」是 1 USDT 的名义额，不是数量，所以这里取与步长相等（币安现货 LOT_SIZE 里 minQty 通常等于
 * stepSize；这一点没读到来源，待核对）。
 */
const simInstrument = (
  base: string,
  product: 'spot' | 'perp',
  precision: number,
  qtyStep: number,
  sim: SimSpec,
): SimInstrument => {
  const symbol = `${base}USDT`
  const code = product === 'perp' ? `${symbol}.P` : symbol
  return {
    ref: formatSymbolRef(symbol, 'SIM', product),
    code,
    symbol,
    venue: 'SIM',
    category: 'crypto',
    product,
    base,
    quote: 'USDT',
    precision,
    tickSize: Number((10 ** -precision).toFixed(precision)),
    qtyStep,
    minQty: qtyStep,
    ...(product === 'spot' ? { paperRoute: true } : {}),
    sim,
  }
}

/**
 * 模拟 A 股（#455）：venue 是真实的场所代码（XSHG / XSHE / BJSE），交易时段、涨跌幅、板块规则才会照 rules.ts 走；
 * 品种 id 就是「代码.场所」（600519.XSHG 这样的），数据源不在身份里，所以模拟与以后真实数据源的同代码品种是同一个 id，用哪个源由路由选。
 * 板块与 ST 标记用 boardOf / flagsOf 按代码和简称认，跟真实数据源一个认法。名字明写「模拟」。
 * 代码选在各板块代码区间（boardOf 注释里的出处）的最末端，避开已发行的号：沪主板 605 段、深主板 004 段（2021 年起不发新码）、
 * 创业板 309 段、科创板 689 段（只有存托凭证用过 689009）、北交所 920 段末尾。没有逐个核对是否已被使用；撞了号时模拟与真实数据源给的是
 * 同一个品种 id（待核对）。
 * 价格单位元、最小价位 0.01；volume 是每分钟平均成交股数。
 */
const ashareInstrument = (
  venue: 'XSHG' | 'XSHE' | 'BJSE',
  symbol: string,
  name: string,
  sim: SimSpec,
): SimInstrument => ({
  ref: formatSymbolRef(symbol, venue),
  code: symbol,
  symbol,
  venue,
  category: 'stocks',
  product: 'spot',
  base: symbol,
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  name,
  ...(boardOf(venue, symbol) ? { board: boardOf(venue, symbol)! } : {}),
  ...(flagsOf(name).length ? { flags: flagsOf(name) } : {}),
  sim,
})

/**
 * 模拟 ETF：基金类，最小价位 0.001、显示 3 位（交易规则的类别层，rules-cn.ts），给价格精度与 ETF 复权看。
 * 代码取沪市基金 58x 段末尾，没逐个核对是否已被使用（同上面股票的说明）。
 */
const ashareFund = (symbol: string, name: string, sim: SimSpec): SimInstrument => ({
  ...ashareInstrument('XSHG', symbol, name, sim),
  precision: 3,
  tickSize: 0.001,
  kind: 'fund',
})

/** 模拟 ETF 的拆分与派现日：1 拆 2 同时每份派 0.02 元，一个普通的周一交易日，在模拟股票那次除权之后。 */
export const SIM_FUND_SPLIT_DATE = '2026-08-17'

/** 模拟深主板（004998）的除权除息日（#460）：一个普通的周一交易日，早于浏览器测试常用的时刻（2026-10），日线图默认就看得到它前后。 */
export const SIM_EX_RIGHTS_DATE = '2026-06-15'

/** 代码写明是模拟的；价位与精度各不相同，用来看不同量级下的显示。最小价位是精度的最后一位（0.1、0.01…）。 */
export const SIM_INSTRUMENTS: readonly SimInstrument[] = [
  simInstrument('SIM1', 'perp', 1, 0.00001, { price: 60000, volatility: 0.55, volume: 100, trades: 30, seed: 0x51a1 }),
  simInstrument('SIM2', 'perp', 2, 0.0001, { price: 3000, volatility: 0.7, volume: 1200, trades: 20, seed: 0x51a2 }),
  simInstrument('SIM3', 'spot', 3, 0.001, { price: 150, volatility: 0.9, volume: 2500, trades: 8, seed: 0x51a3 }),
  simInstrument('SIM4', 'spot', 5, 0.1, { price: 0.5, volatility: 1.1, volume: 400_000, trades: 5, seed: 0x51a4 }),
  // 模拟 A 股，接在加密品种后面（前四个的次序别动，测试按下标取）。ST 的波动比别的大，涨跌停更容易看见（2026 年约十分之一的交易日收在涨跌停价上）。
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 品种名是行情数据（照交易所的中文简称），不是界面文案
  ashareInstrument('XSHG', '605990', '模拟沪主板', {
    price: 18.6,
    volatility: 0.4,
    volume: 30_000,
    trades: 6,
    seed: 0x51b1,
  }),
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 品种名是行情数据（照交易所的中文简称），不是界面文案
  ashareInstrument('XSHE', '004998', '模拟深主板', {
    price: 9.35,
    volatility: 0.45,
    volume: 50_000,
    trades: 6,
    seed: 0x51b2,
    // 一次除权除息（10 送 3 派 5），给复权开关看（#460）：除权日之前的不复权价比路径高一截，前复权后跟路径接上。
    exRights: { date: SIM_EX_RIGHTS_DATE, bonus: 0.3, cash: 0.5 },
  }),
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 品种名是行情数据（照交易所的中文简称），不是界面文案
  ashareInstrument('XSHE', '309790', '模拟创业板', {
    price: 42.8,
    volatility: 0.7,
    volume: 20_000,
    trades: 6,
    seed: 0x51b3,
  }),
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 品种名是行情数据（照交易所的中文简称），不是界面文案
  ashareInstrument('XSHG', '689990', '模拟科创板', {
    price: 66.5,
    volatility: 0.75,
    volume: 10_000,
    trades: 4,
    seed: 0x51b4,
  }),
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 品种名是行情数据（照交易所的中文简称），不是界面文案
  ashareInstrument('BJSE', '920999', '模拟北交所', {
    price: 12.4,
    volatility: 0.9,
    volume: 8_000,
    trades: 3,
    seed: 0x51b5,
  }),
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 品种名是行情数据（照交易所的中文简称），不是界面文案
  ashareInstrument('XSHE', '004997', 'ST模拟主板', {
    price: 6.2,
    volatility: 0.55,
    volume: 60_000,
    trades: 5,
    seed: 0x51b6,
  }),
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 品种名是行情数据（照交易所的中文简称），不是界面文案
  ashareFund('589990', '模拟ETF', {
    price: 1.236,
    volatility: 0.3,
    volume: 400_000,
    trades: 8,
    seed: 0x51b7,
    exRights: { date: SIM_FUND_SPLIT_DATE, bonus: 1, cash: 0.02 },
  }),
]

/** 模拟数据源声明的交易所：自己的 sim，加上模拟 A 股用的沪、深、北（按交易所找数据源时，这些品种找到的是模拟源）。 */
export const SIM_VENUES: readonly string[] = ['SIM', 'XSHG', 'XSHE', 'BJSE']

export const simInstrumentByRef = (ref: string): SimInstrument | undefined =>
  SIM_INSTRUMENTS.find((item) => item.ref === ref)

/** 模拟品种的后复权因子（#460）：只有带除权事件的模拟 A 股有，别的（含不认得的代码）是空表。 */
export function simFactors(ref: string): AdjustFactor[] {
  const instrument = simInstrumentByRef(ref)
  return instrument ? simAdjustFactors(instrument) : []
}

/** 模拟市场的预设周期（开发环境的周期面板）；别的合法周期（M7、S45、D2…）也能取，都从秒、分钟路径合出来。 */
const PRESET_FRAMES = [
  'S1',
  'M1',
  'M2',
  'M3',
  'M5',
  'M10',
  'M15',
  'M30',
  'M45',
  'H1',
  'H2',
  'H4',
  'H6',
  'H8',
  'H12',
  'D',
  'D3',
  'W',
  'MN',
  'MN3',
  'Y',
] as const

export const simTimeframes = (): readonly string[] => PRESET_FRAMES

/** 正在走的那一秒：到 now 为止的成交合起来（第一笔在这一秒开头，所以至少有一笔）。 */
function liveSecond(instrument: SimInstrument, detail: MinuteDetail, i: number, now: number): Bar {
  const trades = secondTrades(instrument, detail, i).filter((trade) => trade.time <= now)
  let high = -Infinity
  let low = Infinity
  let volume = 0
  let buy = 0
  for (const trade of trades) {
    high = Math.max(high, trade.price)
    low = Math.min(low, trade.price)
    volume += trade.amount
    if (trade.side === 'buy') buy += trade.amount
  }
  return {
    time: trades[0].time,
    open: trades[0].price,
    high,
    low,
    close: trades[trades.length - 1].price,
    volume,
    buyVolume: buy,
  }
}

/**
 * [from, to) 里每一分钟的 K 线（分钟开始时间 ≤ now 的才有）。正在走的那一分钟：走完的秒按秒点算，正在走的那一秒按成交算。
 * from、to 都应对齐到分钟。
 */
function minuteBars(instrument: SimInstrument, from: number, to: number, now: number): Bar[] {
  const { sim: spec, precision } = instrument
  const first = minuteIndex(Math.max(from, SIM_EPOCH))
  const last = Math.min(minuteIndex(to - 1), minuteIndex(now))
  if (last < first) return []
  const nodes = minuteNodes(spec.seed, first, last + 1)
  const price = (value: number) => round(priceAt(spec, value), precision)
  const sessions = hasSessions(instrument)
  const out: Bar[] = []
  for (let minute = first; minute <= last; minute += 1) {
    const time = SIM_EPOCH + minute * MINUTE
    // 午休、盘前、收盘后、休市日：A 股不出柱。
    if (sessions && !isBarMinute(instrument, time)) continue
    const v0 = nodes[minute - first]
    const v1 = nodes[minute - first + 1]
    // 到 now 为止走完了几秒；整分钟走完就是 60。整分钟不用走秒点：首尾是节点，高低直接抽。
    const upto = Math.min(SECONDS, Math.floor((now - time) / 1000))
    if (upto === SECONDS) {
      const { high, low } = minuteExtremes(spec.seed, minute, v0, v1)
      const total = minuteVolume(spec, minute, v0, v1)
      out.push({
        time,
        open: price(v0),
        high: price(high),
        low: price(low),
        close: price(v1),
        volume: total.volume,
        buyVolume: total.buy,
      })
      continue
    }
    const detail = minuteDetail(spec, minute, { v0, v1 })
    let high = v0
    let low = v0
    let volume = 0
    let buy = 0
    for (let i = 0; i < upto; i += 1) {
      high = Math.max(high, detail.path[i + 1])
      low = Math.min(low, detail.path[i + 1])
      volume += detail.volume[i]
      buy += detail.buy[i]
    }
    const settled: Bar = {
      time,
      open: price(v0),
      high: price(high),
      low: price(low),
      close: price(detail.path[upto]),
      volume,
      buyVolume: buy,
    }
    out.push(combineBars(time, [settled, liveSecond(instrument, detail, upto, now)]))
  }
  return sessions ? out.map((bar) => clampBar(instrument, bar)) : out
}

/** 已经走完的整天合成一根，缓存起来：日线以上的周期一次要几百天，每天只算一次。 */
const dayCache = new Map<string, Bar>()
const DAY_CACHE_LIMIT = 20_000

function dayBar(instrument: SimInstrument, dayStart: number): Bar | null {
  const key = `${instrument.ref}:${dayStart}`
  let bar = dayCache.get(key)
  if (!bar) {
    // A 股休市日一根柱也没有。
    const minutes = minuteBars(instrument, dayStart, dayStart + DAY, Infinity)
    if (minutes.length === 0) return null
    bar = combineBars(dayStart, minutes)
    if (dayCache.size >= DAY_CACHE_LIMIT) dayCache.delete(dayCache.keys().next().value!)
    dayCache.set(key, bar)
  }
  return bar
}

/** [from, to) 合成一根，时间记为 from；整天且已走完的部分用日缓存。没有数据返回 null。 */
function rangeBar(instrument: SimInstrument, from: number, to: number, now: number): Bar | null {
  const parts: Bar[] = []
  let time = Math.max(from, SIM_EPOCH)
  while (time < to && time <= now) {
    const dayStart = Math.floor(time / DAY) * DAY
    const dayEnd = dayStart + DAY
    if (time === dayStart && dayEnd <= to && dayEnd <= now) {
      const day = dayBar(instrument, dayStart)
      if (day) parts.push(day)
      time = dayEnd
      continue
    }
    const stop = Math.min(dayEnd, to)
    parts.push(...minuteBars(instrument, time, stop, now))
    time = stop
  }
  return parts.length ? combineBars(from, parts) : null
}

/** [from, to) 里每一秒的 K 线（秒开始时间 ≤ now 的才有）。正在走的那一秒按到 now 为止的成交算。 */
function secondBars(instrument: SimInstrument, from: number, to: number, now: number): Bar[] {
  const { sim: spec, precision } = instrument
  const sessions = hasSessions(instrument)
  const out: Bar[] = []
  const firstMinute = minuteIndex(Math.max(from, SIM_EPOCH))
  const lastMinute = minuteIndex(Math.min(to - 1, now))
  if (lastMinute < firstMinute) return out
  const nodes = minuteNodes(spec.seed, firstMinute, lastMinute + 1)
  for (let minute = firstMinute; minute <= lastMinute; minute += 1) {
    const minuteTime = SIM_EPOCH + minute * MINUTE
    if (sessions && !isBarMinute(instrument, minuteTime)) continue
    const detail = minuteDetail(spec, minute, { v0: nodes[minute - firstMinute], v1: nodes[minute - firstMinute + 1] })
    for (let i = 0; i < SECONDS; i += 1) {
      const time = minuteTime + i * 1000
      if (time < from || time >= to || time > now) continue
      if (time + 1000 > now) {
        out.push(liveSecond(instrument, detail, i, now))
        continue
      }
      const a = priceAt(spec, detail.path[i])
      const b = priceAt(spec, detail.path[i + 1])
      out.push({
        time,
        open: round(a, precision),
        high: round(Math.max(a, b), precision),
        low: round(Math.min(a, b), precision),
        close: round(b, precision),
        volume: detail.volume[i],
        buyVolume: detail.buy[i],
      })
    }
  }
  return sessions ? out.map((bar) => clampBar(instrument, bar)) : out
}

/** [from, to) 的秒线合成一根，时间记为 from。没有数据返回 null。 */
function secondRangeBar(instrument: SimInstrument, from: number, to: number, now: number): Bar | null {
  const parts = secondBars(instrument, from, to, now)
  return parts.length ? combineBars(from, parts) : null
}

function frameOf(timeframe: string): Frame {
  const frame = parseFrame(timeframe)
  if (!frame) throw new Error(`模拟行情不提供这个周期：${timeframe}`)
  return frame
}

export type SimBarsRequest = { start?: number; end?: number; limit: number; now: number }

/** 升序返回开盘时间在 [start, end]（end 不传就是 now）里最近的 limit 根；起点之前没有数据。 */
export function simBars(
  instrument: SimInstrument,
  timeframe: string,
  { start, end, limit, now }: SimBarsRequest,
): Bar[] {
  const frame = frameOf(timeframe)
  const rule = bucketRule(frame)
  const upper = Math.min(end ?? now, now)
  const lower = Math.max(start ?? SIM_EPOCH, SIM_EPOCH)
  if (upper < lower || limit <= 0) return []
  if (frame.unit === 'S' && frame.n === 1) {
    const last = Math.floor(upper / 1000) * 1000
    return secondBars(instrument, Math.max(Math.ceil(lower / 1000) * 1000, last - (limit - 1) * 1000), last + 1000, now)
  }
  const starts: number[] = []
  const sessions = hasSessions(instrument)
  for (
    let time = bucketStart(upper, rule);
    starts.length < limit && time >= lower;
    time = bucketStart(time - 1, rule)
  ) {
    // 盘前当天尚无日线，未来才开市的时段不占 limit。右端开区间包含开盘的第一毫秒。
    if (sessions && !hasBarsIn(instrument, time, Math.min(bucketEnd(time, rule), now + 1))) continue
    starts.push(time)
  }
  starts.reverse()
  const out: Bar[] = []
  for (const time of starts) {
    const to = bucketEnd(time, rule)
    // 不满一分钟的桶（S5、S45）没有分钟线可合，从秒线合。
    const bar = frame.unit === 'S' ? secondRangeBar(instrument, time, to, now) : rangeBar(instrument, time, to, now)
    if (bar) out.push(bar)
  }
  return out
}

/** now 所在的那一根（实时更新用）。 */
export function simLiveBar(instrument: SimInstrument, timeframe: string, now: number): Bar | null {
  return simBars(instrument, timeframe, { limit: 1, now })[0] ?? null
}

/** 24 小时行情：最新价、24 小时涨跌、24 小时成交额。 */
export function simQuote(instrument: SimInstrument, now: number): Quote24h | null {
  if (hasSessions(instrument)) return sessionQuote(instrument, now)
  const day = simTicker24h(instrument, now)
  return day && { last: day.last, changePercent: day.changePercent, quoteVolume: day.quoteVolume }
}

/**
 * 加密品种的 24 小时摘要（#705 筛选器的 crypto.tickers）：跟 simQuote 同一根 24 小时的合并 K 线，多给最高价、最低价。
 * 有交易时段的（模拟 A 股）不给：它们不在加密的全市场行情里。
 */
export function simTicker24h(
  instrument: SimInstrument,
  now: number,
): { last: number; changePercent: number; high: number; low: number; quoteVolume: number } | null {
  if (hasSessions(instrument)) return null
  const day = rangeBar(instrument, Math.floor((now - DAY) / MINUTE) * MINUTE, now + 1, now)
  if (!day) return null
  return {
    last: day.close,
    changePercent: ((day.close - day.open) / day.open) * 100,
    high: day.high,
    low: day.low,
    quoteVolume: (day.volume * (day.open + day.close)) / 2,
  }
}

/**
 * 模拟 A 股这一刻的当日 K（#2689 盘中异动要今开、最高、最低、昨收）：跟 simQuote 同一天、同一根合并 K 线；不是 A 股、还没开过盘是 null。
 * dayStart 是这一天的起点（UTC 0 点），日线历史从它往前数。
 */
export function simSessionDay(
  instrument: SimInstrument,
  now: number,
): {
  dayStart: number
  open: number
  high: number
  low: number
  close: number
  prevClose: number
  volume: number
} | null {
  if (!hasSessions(instrument)) return null
  const dayStart = latestOpenedDay(instrument, now)
  const reference = dayStart === null ? null : dayReference(instrument, dayStart)
  const day = dayStart === null ? null : rangeBar(instrument, dayStart, dayStart + DAY, now)
  if (dayStart === null || !reference || !day) return null
  return {
    dayStart,
    open: day.open,
    high: day.high,
    low: day.low,
    close: day.close,
    prevClose: reference.prevClose,
    volume: day.volume,
  }
}

/**
 * A 股的行情：以最近一个已经开盘的交易日为准（盘前、周末看到的是上一个交易日收盘时的样子），
 * 涨跌幅按交易所口径的昨收算（不是 24 小时前的价格），昨收随行情带出去。
 */
function sessionQuote(instrument: SimInstrument, now: number): Quote24h | null {
  const dayStart = latestOpenedDay(instrument, now)
  const reference = dayStart === null ? null : dayReference(instrument, dayStart)
  const day = dayStart === null ? null : rangeBar(instrument, dayStart, dayStart + DAY, now)
  if (!reference || !day) return null
  return {
    last: day.close,
    changePercent: ((day.close - reference.prevClose) / reference.prevClose) * 100,
    quoteVolume: (day.volume * (day.open + day.close)) / 2,
    prevClose: reference.prevClose,
  }
}
