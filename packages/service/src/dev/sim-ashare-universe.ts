// SPDX-License-Identifier: AGPL-3.0-only
import {
  simAshareBoardMembers,
  simAshareBoards,
  simAshareBreadth,
  simAshareHistory,
  simAshareListing,
  simAshareMinutes,
  simAshareUniverseDay,
  type AshareBoardRow,
  type AshareListing,
  type AshareUniverseRow,
} from '@katanaview/data-engine'
import { cnBoardLeader, cnBoardMember, compareCnMembers } from '@katanaview/market/cn-board-members'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { withResample } from '@katanaview/market/resample-feed'
import { flagsOf, isTradingDay } from '@katanaview/market/rules'
import type { Bar, BarsRequest, BarsSubscription, SimAshareRows, SimChangeEvent } from '@katanaview/market/sim'
import type { CnBoardType } from '@katanaview/market/wire/cn/boards'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { ServedFeed } from '@katanaview/market/wire/source'

// 模拟行情的 A 股：Rust 的模拟全市场（data-engine 的 ashare/market.rs）是唯一来源。目录、日 K、分钟 K、实时行情、
// 涨停池、快照、板块、涨跌分布、盘中异动都从它取，所以同一块看板里的涨停数、梯队、板块、个股的 K 线对得上。
// 这里只排交易日、换成线上的行；数据与计算都在 Rust。

/** 模拟市场从这一天起有数（之前没有 K 线）。 */
export const UNIVERSE_ORIGIN = '2025-01-02'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 板块名是行情数据，不是界面文案
const MARGIN = { code: 'BK1900', name: '融资融券' }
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
  const minuteCache = lru<ReturnType<typeof simAshareMinutes>>(256)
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

  /** 第 m 根分钟线收盘时（含）以前、到 now 为止的当天行情：开、高、低、最新、成交额。 */
  function partial(ref: string, date: string, now: number) {
    const m = minutes(ref, date)
    let last = -1
    for (let i = 0; i < 240; i++) if (minuteStart(date, i) <= now) last = i
    if (last < 0) return null
    let high = -Infinity
    let low = Infinity
    let volume = 0
    let amount = 0
    for (let i = 0; i <= last; i++) {
      high = Math.max(high, m.high[i]!)
      low = Math.min(low, m.low[i]!)
      volume += m.volume[i]!
      amount += (m.volume[i]! * (m.open[i]! + m.close[i]!)) / 2
    }
    return { open: m.open[0]!, high, low, close: m.close[last]!, volume, amount: Math.round(amount) }
  }

  function quote(ref: string, now: number): Quote24h | null {
    const index = indexOf(ref)
    if (index === undefined) return null
    const date = sessionDay(now)
    const row = day(date)[index]!
    const live = now < beijing(date, '15:00') ? partial(ref, date, now) : null
    const last = live?.close ?? (now < beijing(date, '09:30') ? row.prevClose : row.close)
    return {
      last,
      changePercent: round2((last / row.prevClose - 1) * 100),
      quoteVolume: live ? live.amount : now < beijing(date, '09:30') ? 0 : row.amount,
      prevClose: row.prevClose,
      limitUp: row.limitUp,
      limitDown: row.limitDown,
    }
  }

  const sealAt = (date: string, minute: number) => minuteStart(date, minute) + MINUTE
  const auction = (date: string) => beijing(date, '09:25')

  function poolRows(dataset: string, date: string): DatasetRow[] {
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
          statDays: row.upStreak,
          statCount: row.upStreak,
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
          statDays: row.prevUpStreak,
          statCount: row.prevUpStreak,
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

  function snapshotRows(now: number, venue?: string): DatasetRow[] {
    const date = sessionDay(now)
    const rows = day(date)
    return list().flatMap((item, i) => {
      if (venue && !item.symbol.endsWith(`.${venue}`)) return []
      const row = rows[i]!
      const q = quote(item.symbol, now)
      return [
        {
          symbol: item.symbol,
          name: item.name,
          board: item.board,
          last: q?.last ?? row.close,
          changePercent: q?.changePercent ?? round2(row.change * 100),
          amount: q?.quoteVolume ?? row.amount,
          volume: row.volume,
          turnoverRate: round2((row.volume / item.floatShares) * 100),
          floatMarketCap: Math.round(item.floatShares * row.close),
          prevClose: row.prevClose,
          high: row.high,
          low: row.low,
          open: row.open,
        },
      ]
    })
  }

  /**
   * 板块行情（cn.boards）。给了 now 时涨跌家数按「板块成分」同一份归属与同一刻的行情数（boardCounts），
   * 同一屏上热门板块的家数跟成分读数对得上（#2692 评审：原来一边按日线、一边按此刻行情，差几家）。
   */
  function boardRows(type: CnBoardType, date: string, now?: number): DatasetRow[] {
    // 概念与行业同名时（模拟市场里有），联动写代码，同真实源（em-board-members.ts 的 withSectorKeys）。
    const other = new Set(baseBoardRows(type === 'concept' ? 'industry' : 'concept', date).map((row) => row.name))
    const rows = baseBoardRows(type, date).map((row) => (other.has(row.name) ? { ...row, sectorKey: row.code } : row))
    if (now === undefined) return rows
    return rows.map((row) => ({ ...row, ...boardCounts(type, row, now) }))
  }

  function baseBoardRows(type: CnBoardType, date: string): DatasetRow[] {
    return boardCache.get(`${type}|${date}`, () => {
      const boards = simAshareBoards(datesUntil(date), type)
      const rows = type === 'concept' ? [...boards, marginBoard(date)] : boards
      rows.sort((a, b) => b.change - a.change)
      return rows.map((board, index) => ({
        rank: index + 1,
        code: board.code,
        name: board.name,
        price: round2(1000 * (1 + board.change)),
        change: round2(1000 * board.change),
        changePercent: round2(board.change * 100),
        marketCap: board.floatCap,
        turnoverRate: round2(board.turnover * 100),
        rising: board.rising,
        falling: board.falling,
        leader: board.leaderName,
        leaderSymbol: board.leaderSymbol,
        leaderChangePercent: round2(board.leaderChange * 100),
        sectorKey: board.name,
      }))
    })
  }

  /** 名单类的板块（真实的「热门板块」里有几十个，成分几百到几千只）：Rust 的模拟市场只有题材与行业，这里补一个，取三分之二的票。 */
  const inMargin = (_: unknown, index: number) => index % 3 !== 0
  function marginBoard(date: string): AshareBoardRow {
    const rows = day(date).filter(inMargin)
    const items = list().filter(inMargin)
    const sum = (of: (row: AshareUniverseRow, index: number) => number) =>
      rows.reduce((total, row, index) => total + of(row, index), 0)
    const best = rows.reduce((top, row, index) => (row.change > rows[top]!.change ? index : top), 0)
    return {
      ...MARGIN,
      change: sum((row) => row.change) / rows.length,
      rising: rows.filter((row) => row.change > 0).length,
      falling: rows.filter((row) => row.change < 0).length,
      leaderSymbol: items[best]!.symbol,
      leaderName: items[best]!.name,
      leaderChange: rows[best]!.change,
      amount: sum((row) => row.amount),
      floatCap: Math.round(sum((row, index) => items[index]!.floatShares * row.close)),
      turnover: sum((row) => row.volume) / sum((_, index) => items[index]!.floatShares),
      netInflow: 0,
      limitUps: rows.filter((row) => row.status === 'limit_up').length,
    }
  }

  /** 一个板块的成分（模拟市场的归属不随日子变，问一次记下）。 */
  const memberCache = new Map<string, string[]>()
  function boardSymbols(kind: CnBoardType, row: DatasetRow, date: string): string[] {
    const name = String(row.name)
    const key = `${kind}|${String(row.code)}`
    let symbols = memberCache.get(key)
    // 行业板块按第二级分（同 Rust 的 boards，目录里的 industry 就是第二级名）；概念问 Rust 的成分（同名时 Rust 先认概念，所以行业不问它）。
    symbols ??=
      row.code === MARGIN.code
        ? list()
            .filter(inMargin)
            .map((item) => item.symbol)
        : kind === 'industry'
          ? list()
              .filter((item) => item.industry === name)
              .map((item) => item.symbol)
          : simAshareBoardMembers(datesUntil(date), name).map((item) => item.symbol)
    memberCache.set(key, symbols)
    return symbols
  }

  /** 此刻的涨跌家数与领涨股（同成分读数：停牌不算涨跌）；同一分钟里的行情只算一次。 */
  let countQuotes: { minute: number; changes: Map<string, number | null> } | null = null
  function boardCounts(kind: CnBoardType, row: DatasetRow, now: number): DatasetRow {
    const minute = Math.floor(now / MINUTE)
    if (countQuotes?.minute !== minute) {
      const date = sessionDay(now)
      const open = now >= beijing(date, '09:30')
      const changes = new Map<string, number | null>()
      for (const item of list()) {
        const live = quote(item.symbol, now)
        changes.set(item.symbol, !live || (open && !(live.quoteVolume > 0)) ? null : live.changePercent)
      }
      countQuotes = { minute, changes }
    }
    let rising = 0
    let falling = 0
    // 领涨股也按同一刻的行情挑，跟成分表第一行是同一只。
    let best: { symbol: string; change: number } | null = null
    for (const symbol of boardSymbols(kind, row, sessionDay(now))) {
      const change = countQuotes.changes.get(symbol) ?? null
      if (change !== null && change > 0) rising++
      else if (change !== null && change < 0) falling++
      if (change !== null && (best === null || change > best.change)) best = { symbol, change }
    }
    const leader = best && list()[indexOf(best.symbol)!]
    return {
      rising,
      falling,
      ...(best && leader ? { leader: leader.name, leaderSymbol: best.symbol, leaderChangePercent: best.change } : {}),
    }
  }

  /** 板块成分（#2692）：归属跟 cn.boards 同一份，行情跟快照同一刻，状态与龙头跟真实源同一套函数。 */
  function boardMemberRows(input: string, now: number): DatasetRow[] {
    const date = sessionDay(now)
    const kinds = ['concept', 'industry'] as const
    const found = kinds.flatMap((kind) =>
      baseBoardRows(kind, date).flatMap((row) => (row.code === input || row.name === input ? [{ kind, row }] : [])),
    )[0]
    if (!found) throw new WireError('invalid_request', `模拟行情没有板块 ${input}`)
    const name = String(found.row.name)
    const symbols = boardSymbols(found.kind, found.row, date)
    const today = day(date)
    const pool = new Map<string, number>()
    const quotes = new Map(
      symbols.map((symbol) => {
        const index = indexOf(symbol)!
        const row = today[index]!
        const item = list()[index]!
        const live = quote(symbol, now)!
        if (live.last >= row.limitUp) pool.set(symbol, row.prevUpStreak + 1)
        const floatMarketCap = Math.round(item.floatShares * live.last)
        const volume = live.last > 0 ? live.quoteVolume / live.last : 0
        return [
          symbol,
          {
            symbol,
            name: item.name,
            last: live.last,
            changePercent: live.changePercent,
            amount: live.quoteVolume,
            volume,
            limitPrice: row.limitUp,
            turnoverRate: round2((volume / item.floatShares) * 100),
            volumeRatio: null,
            floatMarketCap,
            marketCap: Math.round(floatMarketCap * 1.4),
          },
        ] as const
      }),
    )
    const open = now >= beijing(date, '09:30')
    const members = [...quotes.values()].map((item) => cnBoardMember(item, pool, open)).sort(compareCnMembers)
    const leader = cnBoardLeader(members)?.member.symbol
    return members.map((member, index) => {
      const { volume: _, limitPrice: __, ...shown } = quotes.get(member.symbol)!
      return {
        ...shown,
        ...member,
        rank: index + 1,
        leader: member.symbol === leader,
        boardCode: String(found.row.code),
        boardName: name,
        boardKind: found.kind,
        membershipDate: date,
      }
    })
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
    const live = to < beijing(date, '15:00') ? partial(ref, date, to) : null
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
    boardMemberRows,
    breadthRow,
    changeEvents,
    intradayRows,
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
