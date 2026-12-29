// SPDX-License-Identifier: AGPL-3.0-only
import {
  simAshareBoards,
  simAshareBreadth,
  simAshareHistory,
  simAshareIntradayQuotes,
  simAshareListing,
  simAshareMinutes,
  simAshareRecentDays,
  simAshareUniverseDay,
  type AshareListing,
  type AshareUniverseRow,
} from '@katanaview/data-engine'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { withResample } from '@katanaview/market/resample-feed'
import { limitUpWindows, type LimitWindow } from '@katanaview/market/cn-limit-window'
import { flagsOf, isTradingDay, rulesFor } from '@katanaview/market/rules'
import type { Bar, BarsRequest, BarsSubscription, SimAshareRows, SimChangeEvent } from '@katanaview/market/sim'
import { happenedBy } from '@katanaview/market/sim'
import type { CnBoardType } from '@katanaview/market/wire/cn/boards'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { ServedFeed } from '@katanaview/market/wire/source'

// 模拟行情的 A 股：Rust 的模拟全市场（data-engine 的 ashare/market.rs）是唯一来源。目录、日 K、分钟 K、实时行情、
// 涨停池、快照、板块、涨跌分布、盘中异动都从它取，所以同一块看板里的涨停数、梯队、板块、个股的 K 线对得上。
// 这里只排交易日、换成线上的行；数据与计算都在 Rust。

/** 模拟市场从这一天起有数（之前没有 K 线）。 */
export const UNIVERSE_ORIGIN = '2025-01-02'
const DAY = 86_400_000
const MINUTE = 60_000
/** 实时那一根与行情多久重算一次：模拟的分钟线一分钟才变一次，3 秒够跟上。 */
const TICK_MS = 3_000

const round2 = (value: number) => Math.round(value * 100) / 100
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10)
/** 北京时间那天某个钟点的 UTC 毫秒。 */
const beijing = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)
/** 第 m 根分钟线（0–239）的开始时刻：上午 9:30 起 120 根，下午 13:00 起 120 根。 */
const minuteStart = (date: string, m: number) => beijing(date, '09:30') + (m < 120 ? m : m + 90) * MINUTE

/** 已开始的分钟线根数。午休沿用上午最后一根，收盘后改用日 K 的成交额。 */
function minuteCount(date: string, now: number): number | null {
  if (now >= beijing(date, '15:00')) return null
  const afternoon = beijing(date, '13:00')
  if (now >= afternoon) return 120 + Math.floor((now - afternoon) / MINUTE) + 1
  return Math.min(120, Math.max(0, Math.floor((now - beijing(date, '09:30')) / MINUTE) + 1))
}

/** 全市场最近几天的收盘与量留几天：60 日新高新低要今天加前 59 天。 */
const RECENT_DAYS = 60

type Lru<V> = { get(key: string, make: () => V): V }
function lru<V>(size: number): Lru<V> {
  const map = new Map<string, V>()
  return {
    get(key, make) {
      const hit = map.get(key)
      if (hit !== undefined) {
        map.delete(key)
        map.set(key, hit)
        return hit
      }
      const value = make()
      map.set(key, value)
      if (map.size > size) map.delete(map.keys().next().value!)
      return value
    },
  }
}

const calendar: string[] = []
/** UNIVERSE_ORIGIN 到 date（含）的全部交易日；date 早于起点抛 not_ready。 */
export function datesUntil(date: string): string[] {
  if (date < UNIVERSE_ORIGIN)
    throw new WireError('source_error', `模拟市场从 ${UNIVERSE_ORIGIN} 起才有数`, {
      code: 'not_ready',
      text: `模拟市场从 ${UNIVERSE_ORIGIN} 起才有数`,
    })
  let cursor = calendar.length
    ? Date.parse(`${calendar.at(-1)}T00:00:00Z`) + DAY
    : Date.parse(`${UNIVERSE_ORIGIN}T00:00:00Z`)
  while (!calendar.length || calendar.at(-1)! < date) {
    const day = dayOf(cursor)
    if (isTradingDay(day, 'cn')) calendar.push(day)
    cursor += DAY
    if (day >= date) break
  }
  let end = calendar.length
  while (end > 0 && calendar[end - 1]! > date) end--
  return calendar.slice(0, end)
}

export type AshareUniverse = SimAshareRows & {
  instruments(): Instrument[]
  has(ref: string): boolean
  quote(ref: string, now: number): Quote24h | null
  /** 目录用的全市场行情：按当天日 K（不逐只算分钟线，五千只一次取完）。 */
  dayQuotes(now: number): Map<string, Quote24h>
  feed(clock: { now(): number }): Pick<ServedFeed, 'getBars' | 'subscribeBars'>
}

export function createAshareUniverse(): AshareUniverse {
  /** now 时看得到的最近一个交易日：今天是交易日且到了 9:15 是今天，否则往前找。 */
  function sessionDay(now: number): string {
    let date = dayOf(now + 8 * 3_600_000)
    if (!isTradingDay(date, 'cn') || now < beijing(date, '09:15')) {
      let time = Date.parse(`${date}T00:00:00Z`)
      do time -= DAY
      while (!isTradingDay(dayOf(time), 'cn'))
      date = dayOf(time)
    }
    return date
  }

  let listing: AshareListing[] | null = null
  const list = () => (listing ??= simAshareListing())
  let byRef: Map<string, number> | null = null
  const indexOf = (ref: string) => (byRef ??= new Map(list().map((item, i) => [item.symbol, i]))).get(ref)
  const days = lru<AshareUniverseRow[]>(4)
  const day = (date: string) => days.get(date, () => simAshareUniverseDay(datesUntil(date)))
  const boardCache = lru<DatasetRow[]>(8)
  const breadthCache = lru<DatasetRow>(4)
  const histories = lru<ReturnType<typeof simAshareHistory>>(64)
  const history = (ref: string, date: string) =>
    histories.get(`${ref}|${date}`, () => simAshareHistory(ref, datesUntil(date)))
  // 全市场快照与涨速逐只要当天的分钟线：装得下一整天的五千只（约 48 MB），不然每次刷新都重算。
  const minuteCache = lru<ReturnType<typeof simAshareMinutes>>(5_200)
  const recentDays = lru<ReturnType<typeof simAshareRecentDays>>(2)
  /** 一只票今天以前 count 天的收盘或成交量，从早到晚；不够 count 天是 null。最多 RECENT_DAYS − 1 天。 */
  function before(field: 'closes' | 'volumes', index: number, date: string, count: number): Float64Array | null {
    const recent = recentDays.get(date, () => simAshareRecentDays(datesUntil(date), RECENT_DAYS))
    if (recent.days <= count) return null
    const today = (index + 1) * recent.days - 1
    return recent[field].subarray(today - count, today)
  }
  const minutes = (ref: string, date: string) =>
    minuteCache.get(`${ref}|${date}`, () => simAshareMinutes(ref, datesUntil(date)))

  const instrumentOf = (item: AshareListing): Instrument => {
    const [code] = item.symbol.split('.') as [string]
    return {
      ref: item.symbol,
      code,
      symbol: code,
      venue: item.symbol.split('.')[1]!,
      category: 'stocks',
      product: 'spot',
      base: code,
      quote: 'CNY',
      precision: 2,
      tickSize: 0.01,
      name: item.name,
      board: item.board,
      ...(flagsOf(item.name).length ? { flags: flagsOf(item.name) } : {}),
    }
  }

  function partial(ref: string, date: string, count: number | null) {
    if (!count) return null
    const m = minutes(ref, date)
    let high = -Infinity
    let low = Infinity
    let volume = 0
    let amount = 0
    for (let i = 0; i < count; i++) {
      high = Math.max(high, m.high[i]!)
      low = Math.min(low, m.low[i]!)
      volume += m.volume[i]!
      amount += (m.volume[i]! * (m.open[i]! + m.close[i]!)) / 2
    }
    return { open: m.open[0]!, high, low, close: m.close[count - 1]!, volume, amount: Math.round(amount) }
  }

  function quote(ref: string, now: number): Quote24h | null {
    const index = indexOf(ref)
    if (index === undefined) return null
    const date = sessionDay(now)
    const row = day(date)[index]!
    const count = minuteCount(date, now)
    const live = partial(ref, date, count)
    return { ...quoteOf(row, count === 0, live), quoteTime: Math.min(now, beijing(date, '15:00')) }
  }

  function quoteOf(
    row: AshareUniverseRow,
    beforeOpen: boolean,
    live: { close: number; amount: number } | null,
  ): Quote24h {
    const last = live?.close ?? (beforeOpen ? row.prevClose : row.close)
    return {
      last,
      changePercent: round2((last / row.prevClose - 1) * 100),
      quoteVolume: live?.amount ?? (beforeOpen ? 0 : row.amount),
      prevClose: row.prevClose,
      limitUp: row.limitUp,
      limitDown: row.limitDown,
    }
  }

  /**
   * 几天几板（#3004）：这只票到 date 为止的日 K 照 cn-limit-window.ts 的口径逐日算，取最后一天（offset 1 是前一天，给昨日涨停池）。
   * 涨跌幅照品种当天的规则（板块、ST、按日期生效）；模拟市场没有停牌日。一天的结果记下，同一天的四池共用。
   */
  const windowCache = lru<Map<string, (LimitWindow | null)[]>>(4)
  function windowOf(ref: string, date: string, offset = 0): LimitWindow | null {
    const byRef = windowCache.get(date, () => new Map())
    let windows = byRef.get(ref)
    if (!windows) {
      const index = indexOf(ref)
      const instrument = index === undefined ? null : instrumentOf(list()[index]!)
      windows = limitUpWindows(
        history(ref, date).map((bar) => ({
          close: bar.close,
          prevClose: bar.prevClose,
          percent: instrument ? (rulesFor(instrument, beijing(bar.date, '10:00'))?.priceLimitPercent ?? null) : null,
        })),
        0.01,
      )
      byRef.set(ref, windows)
    }
    return windows.at(-1 - offset) ?? null
  }
  const windowCells = (window: LimitWindow | null) => ({
    statDays: window?.days ?? null,
    statCount: window?.boards ?? null,
  })

  const sealAt = (date: string, minute: number) => minuteStart(date, minute) + MINUTE
  const auction = (date: string) => beijing(date, '09:25')

  /** now 是取数的时刻（回放时是回放时刻）：只留那一刻已经发生的行。 */
  const poolRows = (dataset: string, date: string, now = Number.POSITIVE_INFINITY): DatasetRow[] =>
    dayPoolRows(dataset, date).filter((row) => happenedBy(dataset, row, now))
  function dayPoolRows(dataset: string, date: string): DatasetRow[] {
    const rows = day(date)
    const items = list()
    const trading = datesUntil(date)
    const prevDate = trading.at(-2) ?? date
    const common = (row: AshareUniverseRow, i: number) => {
      const item = items[i]!
      return {
        symbol: row.symbol,
        name: item.name,
        price: row.close,
        changePercent: round2(row.change * 100),
        amount: row.amount,
        floatMarketCap: Math.round(item.floatShares * row.close),
        marketCap: Math.round(item.floatShares * row.close * 1.4),
        turnoverRate: round2((row.volume / item.floatShares) * 100),
        industry: item.industry,
      }
    }
    const firstSealed = (row: AshareUniverseRow, date: string) =>
      row.oneWord ? auction(date) : sealAt(date, row.touchMinute)
    const lastSealed = (row: AshareUniverseRow, date: string) =>
      row.breaks > 0 ? sealAt(date, Math.min(239, row.touchMinute + 20 * row.breaks)) : firstSealed(row, date)
    const sealAmount = (row: AshareUniverseRow) => Math.round(row.amount * (row.oneWord ? 0.6 : 0.12))
    const amplitude = (row: AshareUniverseRow) => round2(((row.high - row.low) / row.prevClose) * 100)
    const pick = (test: (row: AshareUniverseRow) => boolean) =>
      rows.flatMap((row, i) => (test(row) ? [[row, i] as const] : []))
    switch (dataset) {
      case 'cn.limitUp':
        return pick((row) => row.status === 'limit_up').map(([row, i]) => ({
          ...common(row, i),
          streak: row.upStreak,
          firstSealedAt: firstSealed(row, date),
          lastSealedAt: lastSealed(row, date),
          sealAmount: sealAmount(row),
          breaks: row.breaks,
          ...windowCells(windowOf(row.symbol, date)),
        }))
      case 'cn.broken':
        return pick((row) => row.status === 'broken').map(([row, i]) => ({
          ...common(row, i),
          limitPrice: row.limitUp,
          firstSealedAt: sealAt(date, row.touchMinute),
          breaks: Math.max(1, row.breaks),
          amplitude: amplitude(row),
          speed: 0,
        }))
      case 'cn.limitDown':
        return pick((row) => row.status === 'limit_down').map(([row, i]) => ({
          ...common(row, i),
          streak: row.downStreak,
          lastSealedAt: row.oneWord ? auction(date) : sealAt(date, row.touchMinute),
          sealAmount: sealAmount(row),
          opens: row.breaks,
        }))
      case 'cn.prevLimitUp':
        return pick((row) => row.prevStatus === 'limit_up').map(([row, i]) => ({
          ...common(row, i),
          limitPrice: row.limitUp,
          prevStreak: row.prevUpStreak,
          prevSealedAt: beijing(prevDate, '14:30'),
          amplitude: amplitude(row),
          speed: 0,
          ...windowCells(windowOf(row.symbol, date, 1)),
        }))
      case 'cn.limitUpReasons':
        return pick((row) => row.status === 'limit_up').map(([row, i]) => ({
          symbol: row.symbol,
          name: items[i]!.name,
          price: row.close,
          changePercent: round2(row.change * 100),
          reasons: `${items[i]!.concept}+${items[i]!.industry}`,
          boardType: row.oneWord ? 'one-price' : 'turnover',
          streakLabel: row.upStreak <= 1 ? 'first' : `${row.upStreak}/${row.upStreak}`,
          firstSealedAt: firstSealed(row, date),
          lastSealedAt: lastSealed(row, date),
          opens: row.oneWord ? null : row.breaks,
          sealAmount: sealAmount(row),
          turnoverRate: round2((row.volume / items[i]!.floatShares) * 100),
          sealSuccessRate: 60 + (i % 36),
        }))
      default:
        return []
    }
  }

  // 情绪、全市场和按场所取的快照共用当前交易分钟的几列。每次另建返回行，不共享调用方能改的表。
  const snapshotCache = lru<ReturnType<typeof simAshareIntradayQuotes>>(1)

  /** 量比：今天到此刻每分钟的均量 ÷ 前 5 日每分钟的均量（腾讯快照的口径）。 */
  function volumeRatio(index: number, date: string, volume: number, minutesSoFar: number): number | null {
    const total = before('volumes', index, date, 5)?.reduce((sum, value) => sum + value, 0) ?? 0
    return total > 0 && minutesSoFar > 0 ? round2(volume / minutesSoFar / (total / (5 * 240))) : null
  }

  function snapshotRows(now: number, venue?: string): DatasetRow[] {
    const date = sessionDay(now)
    const rows = day(date)
    // null 是收盘后（读日 K），0 是还没开盘。
    const count = minuteCount(date, now)
    const live = count
      ? snapshotCache.get(`${date}|${count}`, () => simAshareIntradayQuotes(datesUntil(date), count))
      : null
    return list().flatMap((item, i) => {
      if (venue && !item.symbol.endsWith(`.${venue}`)) return []
      const row = rows[i]!
      // 盘中只给到此刻为止的高低与量，免得把还没发生的涨停当成炸板。
      const sofar =
        count === 0
          ? null
          : live
            ? {
                open: live.open[i]!,
                high: live.high[i]!,
                low: live.low[i]!,
                volume: live.volume[i]!,
              }
            : row
      const q = quoteOf(row, count === 0, live && { close: live.last[i]!, amount: live.amount[i]! })
      const volume = sofar?.volume ?? 0
      return [
        {
          symbol: item.symbol,
          name: item.name,
          board: item.board,
          last: q.last,
          changePercent: q.changePercent,
          open: sofar?.open ?? null,
          high: sofar?.high ?? null,
          low: sofar?.low ?? null,
          prevClose: row.prevClose,
          amount: q.quoteVolume,
          volume,
          turnoverRate: round2((volume / item.floatShares) * 100),
          volumeRatio: count === 0 ? null : volumeRatio(i, date, volume, count ?? 240),
          marketCap: Math.round(item.floatShares * q.last * 1.4),
          floatMarketCap: Math.round(item.floatShares * q.last),
        },
      ]
    })
  }

  function pricesAt(times: readonly number[]): Map<string, number | null>[] {
    return times.map((time) => {
      const date = sessionDay(time)
      const last = (minuteCount(date, time) ?? 240) - 1
      return new Map(list().map((item) => [item.symbol, minutes(item.symbol, date).close[last] ?? null]))
    })
  }

  function priorCloses(now: number, count: number): (symbol: string) => readonly number[] | null {
    const date = sessionDay(now)
    return (symbol) => {
      const index = indexOf(symbol)
      const closes = index === undefined ? null : before('closes', index, date, count)
      return closes && [...closes]
    }
  }

  function boardRows(type: CnBoardType, date: string): DatasetRow[] {
    return boardCache.get(`${type}|${date}`, () =>
      simAshareBoards(datesUntil(date), type).map((board, index) => ({
        rank: index + 1,
        code: board.code,
        name: board.name,
        price: round2(1000 * (1 + board.change)),
        change: round2(1000 * board.change),
        changePercent: round2(board.change * 100),
        marketCap: board.floatCap,
        turnoverRate: round2(board.turnover * 100),
        rising: board.rising,
        members: board.rising + board.falling,
        leader: board.leaderName,
        leaderSymbol: board.leaderSymbol,
        leaderChangePercent: round2(board.leaderChange * 100),
      })),
    )
  }

  function breadthRow(date: string): DatasetRow {
    return breadthCache.get(date, () => {
      const { buckets: b, amount } = simAshareBreadth(datesUntil(date))
      const [limitUp, upOver7, up5To7, up3To5, up0To3, flat, down0To3, down3To5, down5To7, downOver7, limitDown] = b
      return {
        date,
        limitUp,
        upOver7,
        up5To7,
        up3To5,
        up0To3,
        flat,
        down0To3,
        down3To5,
        down5To7,
        downOver7,
        limitDown,
        rising: limitUp! + upOver7! + up5To7! + up3To5! + up0To3!,
        unchanged: flat,
        falling: down0To3! + down3To5! + down5To7! + downOver7! + limitDown!,
        amount: Math.round(amount),
      }
    })
  }

  function changeEvents(date: string): SimChangeEvent[] {
    const items = list()
    const events: SimChangeEvent[] = []
    day(date).forEach((row, i) => {
      const base = { symbol: row.symbol, name: items[i]!.name }
      const at = (minute: number, type: SimChangeEvent['type'], price: number) =>
        minute <= 239 &&
        events.push({
          ...base,
          time: sealAt(date, minute),
          type,
          price,
          changePercent: round2((price / row.prevClose - 1) * 100),
        })
      if (row.oneWord) return
      if (row.status === 'limit_up') {
        at(row.touchMinute, 'limit_up_seal', row.limitUp)
        for (let k = 0; k < row.breaks; k++) {
          at(row.touchMinute + 20 * k + 6, 'limit_up_open', round2(row.limitUp * 0.99))
          at(row.touchMinute + 20 * k + 10, 'limit_up_seal', row.limitUp)
        }
      } else if (row.status === 'broken') {
        at(row.touchMinute, 'limit_up_seal', row.limitUp)
        at(row.touchMinute + 3, 'limit_up_open', round2(row.limitUp * 0.99))
      } else if (row.status === 'limit_down') at(row.touchMinute, 'limit_down_seal', row.limitDown)
      else if (row.status === 'recovery') at(row.touchMinute + 1, 'limit_down_open', round2(row.limitDown * 1.01))
    })
    return events.sort((a, b) => a.time - b.time)
  }

  function intradayRows(symbol: string, date: string, now: number): DatasetRow[] | null {
    const index = indexOf(symbol)
    if (index === undefined) return null
    const row = day(date)[index]!
    const m = minutes(symbol, date)
    const name = list()[index]!.name
    const point = (time: number, price: number, cumAmount: number): DatasetRow => ({
      symbol,
      name,
      time,
      clock: new Date(time + 8 * 3_600_000).toISOString().slice(11, 16),
      price,
      changePercent: Math.round((price / row.prevClose - 1) * 1e6) / 1e4,
      cumAmount: Math.round(cumAmount),
      prevCumAmount: null,
    })
    const rows: DatasetRow[] = []
    const open = beijing(date, '09:30')
    if (open <= now) rows.push(point(open, m.open[0]!, 0))
    let cum = 0
    for (let i = 0; i < 240; i++) {
      const time = minuteStart(date, i) + MINUTE
      cum += (m.volume[i]! * (m.open[i]! + m.close[i]!)) / 2
      if (time > now) break
      rows.push(point(time, m.close[i]!, cum))
    }
    return rows
  }

  function minuteBars(ref: string, date: string, from: number, to: number): Bar[] {
    const m = minutes(ref, date)
    const bars: Bar[] = []
    for (let i = 0; i < 240; i++) {
      const time = minuteStart(date, i)
      if (time < from || time > to) continue
      bars.push({ time, open: m.open[i]!, high: m.high[i]!, low: m.low[i]!, close: m.close[i]!, volume: m.volume[i]! })
    }
    return bars
  }

  function dailyBars(ref: string, to: number): Bar[] {
    const date = sessionDay(to)
    const all = history(ref, date).map((bar) => ({
      time: Date.parse(`${bar.date}T00:00:00Z`),
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
    }))
    const live = partial(ref, date, minuteCount(date, to))
    if (to < beijing(date, '09:30')) all.pop()
    else if (live) all[all.length - 1] = { time: Date.parse(`${date}T00:00:00Z`), ...live }
    return all
  }

  function getBars(request: BarsRequest, now: number): Bar[] {
    if (indexOf(request.symbol) === undefined) throw new WireError('not_found', `模拟市场里没有 ${request.symbol}`)
    const to = Math.min(request.end ?? now, now)
    const from = request.start ?? -Infinity
    if (request.interval === 'D') {
      const bars = dailyBars(request.symbol, to).filter((bar) => bar.time >= from && bar.time <= to)
      return bars.slice(-request.limit)
    }
    if (request.interval !== 'M1')
      throw new WireError('invalid_request', `模拟 A 股原生只有 M1 与 D，没有 ${request.interval}`)
    const out: Bar[] = []
    let date = sessionDay(to)
    while (out.length < request.limit && date >= UNIVERSE_ORIGIN) {
      if (beijing(date, '15:00') < from) break
      out.unshift(...minuteBars(request.symbol, date, from, to))
      const trading = datesUntil(date)
      if (trading.length < 2) break
      date = trading.at(-2)!
    }
    return out.slice(-request.limit)
  }

  return {
    poolRows,
    snapshotRows,
    boardRows,
    breadthRow,
    changeEvents,
    intradayRows,
    pricesAt,
    priorCloses,
    instruments: () => list().map(instrumentOf),
    has: (ref) => indexOf(ref) !== undefined,
    quote,
    dayQuotes(now) {
      const date = sessionDay(now)
      const opened = now >= beijing(date, '09:30')
      return new Map(
        day(date).map((row): [string, Quote24h] => {
          const last = opened ? row.close : row.prevClose
          return [
            row.symbol,
            {
              last,
              changePercent: round2((last / row.prevClose - 1) * 100),
              quoteVolume: opened ? row.amount : 0,
              prevClose: row.prevClose,
              limitUp: row.limitUp,
              limitDown: row.limitDown,
            },
          ]
        }),
      )
    },
    feed(clock) {
      const raw = {
        getBars: async (request: BarsRequest) => getBars(request, clock.now()),
        subscribeBars: (request: BarsSubscription, onBar: (bar: Bar) => void) => {
          let last: Bar | null = null
          const tick = () => {
            const now = clock.now()
            const bar = getBars({ ...request, end: now, limit: 1 } as BarsRequest, now).at(-1)
            if (!bar) return
            if (last && last.time === bar.time && last.close === bar.close && last.volume === bar.volume) return
            last = bar
            onBar(bar)
          }
          tick()
          const id = setInterval(tick, TICK_MS)
          return () => clearInterval(id)
        },
      }
      return withResample(raw, { native: () => ['M1', 'D'] })
    },
  }
}
