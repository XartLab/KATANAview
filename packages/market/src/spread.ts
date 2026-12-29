// SPDX-License-Identifier: AGPL-3.0-only
// 比值图（#854）：「BTCUSDT/ETHUSDT」两条腿的 K 线按开盘时间对齐相除，当一个品种看。
// 合 K 线的口径照 degenview 的 formula symbols（docs/formula-symbols.md，GPL-3.0-only，只取口径、没抄代码）：
// 开、收用两腿的开、收算；高、低先用两腿的高比高、低比低，再和开收取最大、最小。成交量两腿单位不同，不相加，记 0。
// 第一版只有两条腿的除法；加减乘与常数还没做。

import type { Bar, Datafeed } from '@katanaview/chart/datafeed'
import { PERP_SUFFIX, SPREAD_VENUE } from './catalog'
import { searchInstruments, type AssetRow, type Instrument, type Quote24h } from './instruments'
import { parseSymbolQuery, type ParsedQuery } from './query'
import type { SymbolFilter } from './catalog'

export type SpreadLegs = readonly [top: string, bottom: string]

// 比值的 id 仍是「代码.场所」：代码是两条腿「代码@场所」中间夹 /，场所是 SPREAD，认品种的代码照旧按最后一个点切。
const legCode = (ref: string) => {
  const dot = ref.lastIndexOf('.')
  return `${ref.slice(0, dot)}@${ref.slice(dot + 1)}`
}
const legRef = (code: string) => {
  const match = /^([^@/]+)@([^@/]+)$/.exec(code)
  return match ? `${match[1]}.${match[2]}` : null
}

export const spreadRef = ([top, bottom]: SpreadLegs): string => `${legCode(top)}/${legCode(bottom)}.${SPREAD_VENUE}`

/** 比值的 id 拆回两条腿的品种 id；不是比值的 id 返回 null。 */
export function parseSpreadRef(ref: string): SpreadLegs | null {
  if (!ref.endsWith(`.${SPREAD_VENUE}`)) return null
  const parts = ref.slice(0, -SPREAD_VENUE.length - 1).split('/')
  if (parts.length !== 2) return null
  const top = legRef(parts[0])
  const bottom = legRef(parts[1])
  return top && bottom && !top.endsWith(`.${SPREAD_VENUE}`) && !bottom.endsWith(`.${SPREAD_VENUE}`)
    ? [top, bottom]
    : null
}

/** 显示用代码：两条腿的代码，不带场所；永续写 .P。 */
export const spreadCode = (legs: SpreadLegs): string =>
  legs
    .map((ref) => {
      const code = ref.slice(0, ref.lastIndexOf('.'))
      return code.endsWith(PERP_SUFFIX) ? `${code.slice(0, -PERP_SUFFIX.length)}.P` : code
    })
    .join('/')

/** 同一开盘时间的两根相除；分母有 0 或负价时这一根不出（不画假数）。 */
export function ratioBar(top: Bar, bottom: Bar): Bar | null {
  if (!(bottom.open > 0 && bottom.high > 0 && bottom.low > 0 && bottom.close > 0)) return null
  const open = top.open / bottom.open
  const close = top.close / bottom.close
  const highs = top.high / bottom.high
  const lows = top.low / bottom.low
  return {
    time: top.time,
    open,
    high: Math.max(open, close, highs, lows),
    low: Math.min(open, close, highs, lows),
    close,
    volume: 0,
  }
}

/** 两条腿按开盘时间对齐；只有一条腿有的时刻不出（另一条没开盘，不拿旧价顶）。两边都按时间升序。 */
export function ratioBars(top: readonly Bar[], bottom: readonly Bar[]): Bar[] {
  const byTime = new Map(bottom.map((bar) => [bar.time, bar]))
  return top.flatMap((bar) => {
    const other = byTime.get(bar.time)
    const joined = other && ratioBar(bar, other)
    return joined ? [joined] : []
  })
}

/**
 * 只有 K 线的比值数据源：请求里的 symbol 是比值的 id，拆成两条腿各自向 feedFor 给的数据源取。
 * 逐笔、盘口比值没有，不提供。
 */
export function spreadFeed(feedFor: (legRef: string) => Datafeed): Datafeed {
  const legsOf = (ref: string): SpreadLegs => {
    const legs = parseSpreadRef(ref)
    if (!legs) throw new Error(`not a spread ref: ${ref}`)
    return legs
  }
  return {
    async getBars(request) {
      const [top, bottom] = await Promise.all(
        legsOf(request.symbol).map((symbol) => feedFor(symbol).getBars({ ...request, symbol })),
      )
      return ratioBars(top, bottom)
    },
    subscribeBars(request, onBar, onStatus, onResetCacheNeeded) {
      const legs = legsOf(request.symbol)
      // 两条腿各自推，两边都有的时刻才出。断线补传是一条腿一批地回放，没配上对的根都要留着；配上一根就丢掉更早的。
      const seen: [Map<number, Bar>, Map<number, Bar>] = [new Map(), new Map()]
      const live = [true, true]
      const subscribe = (index: 0 | 1) =>
        feedFor(legs[index]).subscribeBars(
          { ...request, symbol: legs[index] },
          (bar) => {
            const own = seen[index]
            own.set(bar.time, bar)
            const other = seen[index === 0 ? 1 : 0].get(bar.time)
            if (!other) return
            const joined = index === 0 ? ratioBar(bar, other) : ratioBar(other, bar)
            if (!joined) return
            for (const half of seen) for (const time of half.keys()) if (time < bar.time) half.delete(time)
            onBar(joined)
          },
          (ok, message) => {
            live[index] = ok
            onStatus?.(live[0] && live[1], message)
          },
          onResetCacheNeeded,
        )
      const stop = [subscribe(0), subscribe(1)]
      return () => stop.forEach((unsubscribe) => unsubscribe())
    },
  }
}

/** 小数位：按两腿最新价算出比值的量级，留 6 位有效数字；还没有行情时给 8 位。 */
function spreadPrecision(top: Quote24h | undefined, bottom: Quote24h | undefined): number {
  const value = top && bottom ? top.last / bottom.last : NaN
  return value > 0 && Number.isFinite(value) ? Math.min(10, Math.max(2, 5 - Math.floor(Math.log10(value)))) : 8
}

export function spreadInstrument(
  top: Instrument,
  bottom: Instrument,
  quotes: ReadonlyMap<string, Quote24h>,
): Instrument {
  const legs: SpreadLegs = [top.ref, bottom.ref]
  const precision = spreadPrecision(quotes.get(top.ref), quotes.get(bottom.ref))
  const code = spreadCode(legs)
  return {
    ref: spreadRef(legs),
    code,
    symbol: code,
    venue: SPREAD_VENUE,
    category: top.category,
    product: 'spot',
    base: code,
    quote: '',
    precision,
    tickSize: Number((10 ** -precision).toFixed(precision)),
  }
}

const legRank = (instrument: Instrument): number =>
  instrument.category !== 'crypto' ? 2 : instrument.product === 'spot' ? 0 : 1

/**
 * 搜索词写的是比值（SPY/GLD）、目录里又没有这个币对时的那一行：两条腿各按代码找第一个，下面那条优先同场所同产品。
 * 哪条腿找不到代码完全对上的就没有这一行（不拿模糊匹配到的别的品种顶替）。
 */
export function searchSpread(
  instruments: readonly Instrument[],
  quotes: ReadonlyMap<string, Quote24h>,
  query: ParsedQuery,
  filter: SymbolFilter,
): AssetRow[] {
  const parts = query.text.trim().split('/')
  if (!query.ratio || parts.length !== 2) return []
  const leg = (word: string) => {
    const wanted = word.toUpperCase()
    const parsed = parseSymbolQuery(word)
    // 用户写的市场、类别、场所、产品、计价币筛选对两条腿都算数。
    const { venues, products, quote, classes, views } = query
    const searched = { ...parsed, venues, products, quote, classes, views }
    return (
      searchInstruments(instruments, quotes, searched, filter)
        .flatMap((row) => row.instruments.map((item) => item.instrument))
        .filter((item) => [item.code, item.symbol, item.base].some((name) => name.toUpperCase() === wanted))
        // 只写资产名时加密现货优先：BTC、ETH 也是两只美股 ETF 的代码，写 BTC/ETH 要的是币。同档保持搜索结果的顺序。
        .sort((a, b) => legRank(a) - legRank(b))
    )
  }
  const top = leg(parts[0])[0]
  if (!top) return []
  const bottoms = leg(parts[1])
  const bottom =
    bottoms.find((item) => item.venue === top.venue && item.product === top.product) ??
    bottoms.find((item) => item.venue === top.venue) ??
    bottoms[0]
  if (!bottom || bottom.ref === top.ref) return []
  const instrument = spreadInstrument(top, bottom, quotes)
  return [
    { base: instrument.code, category: instrument.category, instruments: [{ instrument, quote: null }], volume: 0 },
  ]
}
