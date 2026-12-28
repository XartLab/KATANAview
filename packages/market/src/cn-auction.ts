// SPDX-License-Identifier: AGPL-3.0-only
import { limitPrices } from './rules.ts'
import type { DatasetCell, DatasetRow } from './wire/dataset.ts'

// 集合竞价的纯函数（#2666，TSP R08 / A01、复盘吧 Z35 / Z91）：竞价榜 cn.auction 的行、竞价对照 cn.auctionRecap 的汇总、取哪一天。
// 真实源（本机服务 exchanges/ashare/auction.ts）与模拟源（sim/cn-premarket.ts）跑同一份；不带时钟、不带界面文字（原因给编号，由应用翻），
// 照金样例 cn-auction.vectors.json（Python 参考实现 scripts/cn_auction_reference.py 跑出）对上，方便以后换成 Rust。
//
// 口径出处（只照口径，不搬代码）：shy3130/tick-stock-panel（TSP，MIT）提交 2fcd397，2026-12-22 读：
// - backend/app/services/auction_benchmark.py 的 _enrich：day0_oc = 当日收盘 ÷ 当日开盘 − 1、day0_pct = 当日收盘 ÷ 昨收 − 1、d1_pct = 次日收盘 ÷ 当日收盘 − 1；
//   日线缺就是 None，次日分区晚到时先给 None、到了自然补上（读取时现算，不落缓存）；build_recap_context 给复盘的是「名单 + 当日开收 + 次日」与名单当日开收均值。
// - 同文件的 resolve_trade_date：目标日是非交易日时回退到「不晚于它的最近交易日」。
// 跟 TSP 不同的几处（A 股特有，写进 #2166 的评论）：
// 1. 名单：TSP 的风向标是同花顺专有接口（fuyao）给的每日 5–6 只，我们没有；这里按自己的竞价快照定（auctionVane）。
// 2. 次日：TSP 用「次日收盘 ÷ 当日收盘」，除权除息日会把分红送转算成跌；这里用「次日收盘 ÷ 次日的昨收」，昨收是交易所给的除权参考价。
// 3. 命中率：TSP 只给当日开收均值；这里加「开盘买入到收盘收红」的占比，竞价就封住涨停的票开盘买不进，不算进分母（单列只数）。
// 4. 缺数写原因编号（停牌、存档没有那天、次日还没收盘），不只给 None。

/** 存快照的分钟（当天自 0 点起的分钟数）：09:15 到 09:25（含），每分钟一份。 */
export const AUCTION_FIRST = 9 * 60 + 15
export const AUCTION_LAST = 9 * 60 + 25
/** 09:20：这之后的申报不能撤（沪深交易所集合竞价规则：09:15–09:20 可申报可撤单，09:20–09:25 可申报不可撤单）。 */
export const AUCTION_NO_CANCEL = 9 * 60 + 20
/** 连续竞价开盘：09:30。这之前当天还没有开盘到收盘、全天可言。 */
export const AUCTION_OPEN = 9 * 60 + 30
/** 收盘定稿的分钟：15:05（同 archive.ts 的 settledAt：收盘后五分钟，上游的收盘数据已经稳定）。 */
export const AUCTION_SETTLED = 15 * 60 + 5
/** 走势的格数：09:15 到 09:25 每分钟一格。 */
export const AUCTION_SLOTS = AUCTION_LAST - AUCTION_FIRST + 1

/**
 * 风向标的口径（auctionVane）：竞价涨幅不低于 VANE_MIN_CHANGE 的票里按竞价金额取前 VANE_TOP 只。
 * - 3%：复盘吧竞价强度表的「涨幅 >3%」档（fupanba.md Z91，/t/jingjiashuju 的盘面筛选），也是 #2666 盘面筛的一档。
 * - 10 只：TSP 的名单每日约 5–6 只（auction_benchmark.py 文件头），取约两倍，命中率的分母不至于一两只就跳；起步值，用一段时间看分母再调（#2166 评论）。
 * - 按竞价金额排：钱最多的那几只最能代表竞价的方向；竞价评分另议（#1823），不在这里拍。
 */
export const VANE_MIN_CHANGE = 3
export const VANE_TOP = 10

/** 一份竞价快照：几点几分（当天的分钟数）存的、那时的全市场快照行（cn.snapshot 的字段：symbol、name、board、last、changePercent、amount、volume）。 */
export type AuctionSnapshot = { minute: number; rows: readonly DatasetRow[] }

/** 一只票某一天的日线：开、收、昨收（交易所给的除权参考价）。 */
export type DayBar = { open: number; close: number; prev: number }

/**
 * 一只票某一天的日线查得怎样：stored 是全市场日线存档里有没有那一天（没有就是 noData）；bar 是这只票那天的线，
 * 存档有那天、这只票却没有线（或开盘价不是正数）就是停牌。
 */
export type DayLookup = { stored: boolean; bar: DayBar | null }

/**
 * 收益为什么没有：存档里没有那一天、那天停牌、次日还没收盘、当天还没开盘（09:30 之前）、
 * 盘中没存到 09:25 的最终竞价快照（开盘价不知道，只有 dayNote 用：全天照样有数，空的只是开盘到收盘）。null 是有数。
 */
export type ReturnNote = 'noData' | 'suspended' | 'pending' | 'preOpen' | 'noOpen'

export type AuctionReturns = {
  /** 开盘买到收盘（%）：当日收盘 ÷ 当日开盘 − 1，开盘价就是 09:25 竞价撮合的价。TSP 的 day0_oc。 */
  fromOpen: number | null
  /** 全天（%）：当日收盘 ÷ 昨收 − 1。TSP 的 day0_pct。 */
  dayChange: number | null
  /** 次日（%）：次日收盘 ÷ 次日的昨收 − 1。TSP 的 d1_pct（分母不同，见文件头）。 */
  nextChange: number | null
  /** 当日两列为什么没有。 */
  dayNote: ReturnNote | null
  /** 次日为什么没有。 */
  nextNote: ReturnNote | null
}

/** 这只票这一天的涨跌停口径：规则表的幅度（10、20、30、5）与最小价位；prevClose 是交易所的昨收，有就只按它判。 */
export type AuctionLimit = { percent: number; tick: number; prevClose?: number | null }

/** 竞价价到没到涨跌停。 */
export type LimitState = 'up' | 'down' | 'none'

export type AuctionInput = {
  snapshots: readonly AuctionSnapshot[]
  /** 昨日连板数（昨日涨停池的 prevStreak）；不在池里的票是 0。池子取不到给 null：整列是 null，不写 0。 */
  prevStreaks: ReadonlyMap<string, number> | null
  /** 题材（上一个交易日的涨停原因，「+」连）；没有的票不在表里。 */
  themes: ReadonlyMap<string, string> | null
  /** 这只票当天的涨跌停口径；不设涨跌幅（新股前几天）、认不出、确认不了是不是新股都是 null。 */
  limitOf: (symbol: string, name: string) => AuctionLimit | null
  /**
   * 收益对照；给了开盘价（当天现价的 fromOpen 要用）。开盘价只认 09:25 的最终撮合价：最后一份快照不是 09:25 的（服务那一分钟没存到），
   * 给 null，不拿更早的指示价顶（#2976 评审：指示价 10 元、实际开盘 10.5 元会算出 +5% 的开盘到收盘）。
   */
  returnsOf: (symbol: string, openPrice: number | null) => AuctionReturns
}

const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null

/** 四舍五入到两位小数（JS 的 Math.round：.5 往大的方向进，负数 -2.5 → -2）。 */
export const round2 = (value: number): number => Math.round(value * 100) / 100

/** a ÷ b − 1，写成百分数两位小数；任一边不是正数是 null。 */
const percentChange = (a: number | null | undefined, b: number | null | undefined): number | null =>
  typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0
    ? round2((a / b - 1) * 100)
    : null

/** 两个价格在半个价位以内算相等（浮点）。 */
const same = (a: number, b: number, tick: number) => Math.abs(a - b) < tick / 2

/**
 * 竞价价到没到涨跌停：'up' 涨停、'down' 跌停、'none' 都没到；判不了是 null（价或涨幅缺、不设涨跌幅，或反推的昨收有歧义）。
 * changePercent 是百分数（9.98 表示 9.98%）。给了昨收就只按它判；没给就由竞价价与两位小数的涨幅反推：能还原出这个涨幅的昨收可能不止一个
 * （#2668 评审：昨收 300 与 299.99、竞价 329.99 都是 +10.00%，一个算涨停、一个不算），几个候选判得不一样就是 null，不给确定的结论。
 */
export function auctionLimitState(
  price: number | null,
  changePercent: number | null,
  limit: AuctionLimit | null,
): LimitState | null {
  if (price === null || !limit || !(price > 0) || !(limit.tick > 0)) return null
  const { percent, tick } = limit
  const known = typeof limit.prevClose === 'number' && limit.prevClose > 0 ? limit.prevClose : null
  if (known === null && changePercent === null) return null
  const prevs =
    known !== null
      ? [known]
      : [0, -1, 1, -2, 2]
          .map((offset) => (Math.round(price / (1 + changePercent! / 100) / tick) + offset) * tick)
          .filter((prev) => prev > 0 && Math.abs(round2((price / prev - 1) * 100) - changePercent!) <= 0.005 + 1e-9)
  const states = new Set<LimitState>()
  for (const prev of prevs) {
    const prices = limitPrices({ priceLimitPercent: percent }, prev, tick)
    if (!prices) return null
    states.add(
      same(price, prices.up, tick) || price > prices.up
        ? 'up'
        : same(price, prices.down, tick) || price < prices.down
          ? 'down'
          : 'none',
    )
  }
  return states.size === 1 ? [...states][0]! : null
}

/** 每只票 09:15–09:25 一分钟一格的值（11 格）：那一分钟没存快照、或快照里没有这只票、值不是数的，那一格是 null，不插值。 */
export function auctionTrails(
  snapshots: readonly AuctionSnapshot[],
  column: 'changePercent' | 'amount',
): Map<string, (number | null)[]> {
  const trails = new Map<string, (number | null)[]>()
  for (const { minute, rows } of snapshots) {
    const at = minute - AUCTION_FIRST
    if (at < 0 || at >= AUCTION_SLOTS) continue
    for (const row of rows) {
      const symbol = String(row.symbol)
      let trail = trails.get(symbol)
      if (!trail) {
        trail = Array.from({ length: AUCTION_SLOTS }, () => null)
        trails.set(symbol, trail)
      }
      const value = numberOf(row[column])
      // 09:25 撮合之前上游的成交额一直是 0（#3182）：那是「还没有」，不是成交了 0 元。
      trail[at] = column === 'amount' && minute < AUCTION_LAST && value === 0 ? null : value
    }
  }
  return trails
}

/**
 * 往日的收益对照：当天与下一个交易日的日线。next 写 'pending' 是下一个交易日还没收盘（还没到，或今天就是那天、还没 15:05）。
 * 当天查不到（存档没有那天、停牌）时三列都是 null：次日照样按它自己的日线算，停牌那天之后的涨跌不靠当天的数。
 */
export function pastReturns(day: DayLookup, next: DayLookup | 'pending'): AuctionReturns {
  const dayNote: ReturnNote | null = !day.stored ? 'noData' : day.bar && day.bar.open > 0 ? null : 'suspended'
  const bar = dayNote === null ? day.bar : null
  const nextNote: ReturnNote | null =
    next === 'pending' ? 'pending' : !next.stored ? 'noData' : next.bar && next.bar.open > 0 ? null : 'suspended'
  const nextBar = next !== 'pending' && nextNote === null ? next.bar : null
  return {
    fromOpen: percentChange(bar?.close, bar?.open),
    dayChange: percentChange(bar?.close, bar?.prev),
    nextChange: percentChange(nextBar?.close, nextBar?.prev),
    dayNote,
    nextNote,
  }
}

/**
 * 当天（还没收盘定稿）的收益对照：全天是现价涨幅、开盘买到收盘是现价 ÷ 开盘价 − 1；次日还没到。
 * 开盘价不知道（null，没存到 09:25 的最终竞价）时开盘到收盘留空、dayNote 写 noOpen，全天照给。
 */
export function liveReturns(
  last: number | null,
  changePercent: number | null,
  openPrice: number | null,
): AuctionReturns {
  return {
    fromOpen: openPrice === null ? null : percentChange(last, openPrice),
    dayChange: changePercent,
    nextChange: null,
    dayNote: openPrice === null ? 'noOpen' : null,
    nextNote: 'pending',
  }
}

/** 当天 09:30 开盘之前（竞价进行中、竞价刚出结果）：开盘到收盘、全天都还没有，不拿竞价价当现价算出一个 0。 */
export const PRE_OPEN_RETURNS: AuctionReturns = {
  fromOpen: null,
  dayChange: null,
  nextChange: null,
  dayNote: 'preOpen',
  nextNote: 'pending',
}

/** 层级：首板 = 昨日没涨停（今天冲首板）；一进二 = 昨日 1 板；……；4 板及以上合成「四进五+」。昨日涨停池取不到（null）判不了。 */
export type AuctionTier = 'first' | '1to2' | '2to3' | '3to4' | '4plus'
export function auctionTier(prevStreak: number | null): AuctionTier | null {
  if (prevStreak === null || !Number.isFinite(prevStreak) || prevStreak < 0) return null
  if (prevStreak === 0) return 'first'
  if (prevStreak === 1) return '1to2'
  if (prevStreak === 2) return '2to3'
  if (prevStreak === 3) return '3to4'
  return '4plus'
}

/** 竞价榜的行（字段同 CN_AUCTION）；一份快照都没有是空表，调用方先报原因。行的次序同最后一份快照。 */
export function auctionRows(input: AuctionInput): DatasetRow[] {
  const ordered = [...input.snapshots].sort((a, b) => b.minute - a.minute)
  const final = ordered[0]
  if (!final) return []
  // 「09:20 后新增」的基准：09:20 那份，没有就取 09:20 之前最晚的一份；最后一份自己就在 09:20 之前（竞价还在进行）时没有这一列。
  const base = ordered.find((item) => item.minute <= AUCTION_NO_CANCEL)
  const baseAmount = new Map(base?.rows.map((row) => [String(row.symbol), numberOf(row.amount)]))
  const changes = auctionTrails(ordered, 'changePercent')
  const amounts = auctionTrails(ordered, 'amount')
  return final.rows.map((row): DatasetRow => {
    const symbol = String(row.symbol)
    const name = typeof row.name === 'string' ? row.name : ''
    const price = numberOf(row.last)
    const changePercent = numberOf(row.changePercent)
    const amount = numberOf(row.amount)
    const before = baseAmount.get(symbol)
    const late =
      base && base.minute !== final.minute && final.minute > AUCTION_NO_CANCEL && amount !== null
        ? typeof before === 'number' && before > 0 && amount >= before
          ? amount - before
          : null
        : null
    // 开盘价只认 09:25 那份（集合竞价的撮合价就是开盘价）；最后一份早于 09:25 时开盘价不知道。
    const returns = input.returnsOf(symbol, final.minute === AUCTION_LAST ? price : null)
    const trail = changes.get(symbol)
    const trailAmount = amounts.get(symbol)
    return {
      symbol: row.symbol ?? null,
      name: row.name ?? null,
      board: row.board ?? null,
      price,
      changePercent,
      amount,
      volume: numberOf(row.volume),
      lateAmount: late,
      themes: input.themes?.get(symbol) ?? null,
      prevStreak: input.prevStreaks ? (input.prevStreaks.get(symbol) ?? 0) : null,
      limit: auctionLimitState(price, changePercent, input.limitOf(symbol, name)),
      trail: trail ? JSON.stringify(trail) : null,
      trailAmount: trailAmount ? JSON.stringify(trailAmount) : null,
      fromOpen: returns.fromOpen,
      dayChange: returns.dayChange,
      nextChange: returns.nextChange,
      dayNote: returns.dayNote,
      nextNote: returns.nextNote,
    }
  })
}

/** 按代码的字典序（码位），不按语言排序。 */
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** 竞价成交额大于 0 才算有撮合结果：09:25 之前的快照金额一直是 0（#3182），那时的价是还能撤单的指示价。 */
export const hasTurnover = (row: DatasetRow): boolean => (numberOf(row.amount) ?? 0) > 0

/**
 * 竞价那份快照的时刻与成色：final 是 09:25 的撮合结果；之前的快照，当天还在竞价时段是 cancellable（09:20 前，委托可撤）或
 * matching（09:20 起），时段过了还停在那里就是 missed（没存到 09:25 的结果）。到了 09:25 但全市场成交额还是 0（matched
 * 是 false）：撮合结果没到，09:30 前是 pending，之后没人再取，也是 missed。clock 是北京时间的 HH:MM。
 */
export function auctionSnapshotState(
  asOf: number,
  now: number,
  matched: boolean,
): { clock: string; state: 'final' | 'cancellable' | 'matching' | 'pending' | 'missed' } {
  const { date, minute } = beijingClock(asOf)
  const clock = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
  if (minute >= AUCTION_LAST) {
    if (matched) return { clock, state: 'final' }
    const at = beijingClock(now)
    return { clock, state: at.date === date && at.minute < AUCTION_OPEN ? 'pending' : 'missed' }
  }
  if (auctionPhase(date, now) !== 'live') return { clock, state: 'missed' }
  return { clock, state: minute < AUCTION_NO_CANCEL ? 'cancellable' : 'matching' }
}

/**
 * 风向标：竞价涨幅 ≥ minChange 的票里按竞价金额从大到小取前 top 只（金额一样按代码排，结果稳定）。口径见 VANE_MIN_CHANGE。
 * 竞价封涨停的照样进名单（它们就是竞价最强的），算命中率时另说（auctionRecap）。涨幅或金额不是数的不进。
 */
export function auctionVane(
  rows: readonly DatasetRow[],
  minChange: number = VANE_MIN_CHANGE,
  top: number = VANE_TOP,
): DatasetRow[] {
  return rows
    .filter((row) => {
      const change = numberOf(row.changePercent)
      return change !== null && change >= minChange && hasTurnover(row)
    })
    .sort((a, b) => numberOf(b.amount)! - numberOf(a.amount)! || byCode(String(a.symbol), String(b.symbol)))
    .slice(0, Math.max(0, top))
}

/** 名单里一只票在汇总里算哪一类：hit 开盘买入收红、miss 没收红（含收平）、sealed 竞价封涨停买不进、void 当日没有数（停牌、存档没有）。 */
export type RecapRole = 'hit' | 'miss' | 'sealed' | 'void'

export type RecapMember = {
  symbol: string
  name: string
  changePercent: number | null
  amount: number | null
  fromOpen: number | null
  dayChange: number | null
  nextChange: number | null
  nextNote: ReturnNote | null
  role: RecapRole
}

export type AuctionRecap = {
  /** 名单几只。 */
  count: number
  /** 能算命中的：不是竞价封涨停、有开盘买到收盘的数。 */
  buyable: number
  /** 其中开盘买入到收盘收红（fromOpen > 0）的。 */
  hits: number
  /** hits ÷ buyable（%，两位小数）；buyable 是 0 时 null。 */
  hitRate: number | null
  /** 能算命中的那几只的开盘买到收盘均值（%）。 */
  avgFromOpen: number | null
  /** 有全天涨跌的那几只（含竞价封涨停的）的均值（%）。 */
  avgDayChange: number | null
  /** 竞价封涨停（买不进）的只数。 */
  sealed: number
  /** 有次日数的只数、其中次日收红的只数、次日均值（%）。 */
  nextCount: number
  nextUp: number
  avgNextChange: number | null
  /** 能算命中的那几只里开盘买到收盘最好、最差的（并列取名单里靠前的）。 */
  best: RecapMember | null
  worst: RecapMember | null
  /** 名单，次序同输入。 */
  members: RecapMember[]
}

const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : round2(values.reduce((sum, value) => sum + value, 0) / values.length)

const noteOf = (cell: DatasetCell | undefined): ReturnNote | null =>
  cell === 'noData' || cell === 'suspended' || cell === 'pending' || cell === 'preOpen' || cell === 'noOpen'
    ? cell
    : null

/** 竞价对照的汇总（TSP build_recap_context 的「名单当日开收均值」，加命中率、次日、最好最差）。行是 auctionRows 的输出。 */
export function auctionRecap(rows: readonly DatasetRow[]): AuctionRecap {
  const members = rows.map((row): RecapMember => {
    const fromOpen = numberOf(row.fromOpen)
    const role: RecapRole = row.limit === 'up' ? 'sealed' : fromOpen === null ? 'void' : fromOpen > 0 ? 'hit' : 'miss'
    return {
      symbol: String(row.symbol),
      name: typeof row.name === 'string' ? row.name : String(row.symbol),
      changePercent: numberOf(row.changePercent),
      amount: numberOf(row.amount),
      fromOpen,
      dayChange: numberOf(row.dayChange),
      nextChange: numberOf(row.nextChange),
      nextNote: noteOf(row.nextNote),
      role,
    }
  })
  const judged = members.filter((member) => member.role === 'hit' || member.role === 'miss')
  const hits = judged.filter((member) => member.role === 'hit').length
  let best: RecapMember | null = null
  let worst: RecapMember | null = null
  for (const member of judged) {
    if (!best || member.fromOpen! > best.fromOpen!) best = member
    if (!worst || member.fromOpen! < worst.fromOpen!) worst = member
  }
  const days = members.flatMap((member) => (member.dayChange === null ? [] : [member.dayChange]))
  const nexts = members.flatMap((member) => (member.nextChange === null ? [] : [member.nextChange]))
  return {
    count: members.length,
    buyable: judged.length,
    hits,
    hitRate: judged.length === 0 ? null : round2((hits / judged.length) * 100),
    avgFromOpen: mean(judged.map((member) => member.fromOpen!)),
    avgDayChange: mean(days),
    sealed: members.filter((member) => member.role === 'sealed').length,
    nextCount: nexts.length,
    nextUp: nexts.filter((value) => value > 0).length,
    avgNextChange: mean(nexts),
    best,
    worst,
    members,
  }
}

/** 竞价对照这张表的行（字段同 CN_AUCTION_RECAP）：vane 是风向标，all 是全部竞价票（参照）。 */
export function auctionRecapRows(rows: readonly DatasetRow[]): DatasetRow[] {
  const groups: [string, readonly DatasetRow[]][] = [
    ['vane', auctionVane(rows)],
    ['all', rows.filter(hasTurnover)],
  ]
  return groups.map(([group, members]) => {
    const recap = auctionRecap(members)
    return {
      group,
      count: recap.count,
      buyable: recap.buyable,
      hits: recap.hits,
      hitRate: recap.hitRate,
      avgFromOpen: recap.avgFromOpen,
      avgDayChange: recap.avgDayChange,
      sealed: recap.sealed,
      nextCount: recap.nextCount,
      nextUp: recap.nextUp,
      avgNextChange: recap.avgNextChange,
      best: recap.best?.symbol ?? null,
      bestName: recap.best?.name ?? null,
      bestFromOpen: recap.best?.fromOpen ?? null,
      worst: recap.worst?.symbol ?? null,
      worstName: recap.worst?.name ?? null,
      worstFromOpen: recap.worst?.fromOpen ?? null,
      // 全部竞价票几千只，名单只给风向标的（复盘点开看是哪几只）；参照组只给数。
      members: group === 'vane' ? JSON.stringify(recap.members.map((member) => member.symbol)) : null,
    }
  })
}

const BEIJING = 8 * 3_600_000

/** 北京时间的日子与当天的分钟数。 */
export function beijingClock(at: number): { date: string; minute: number } {
  const local = new Date(at + BEIJING)
  return { date: local.toISOString().slice(0, 10), minute: local.getUTCHours() * 60 + local.getUTCMinutes() }
}

/** 取哪一天的竞价，或者为什么还没有。 */
export type AuctionDay =
  | {
      /** 实际取的那一天。 */
      date: string
      /** 要的那天是非交易日、回退到了不晚于它的最近交易日（TSP resolve_trade_date 的口径）。 */
      fallback: boolean
      /** 那天的快照只算到这一分钟：当天竞价还在进行时是此刻（不超过 09:25），别的日子是 09:25。 */
      through: number
    }
  | {
      /** before：要的是今天、还没到 09:15；future：要的日子还没到。 */
      reason: 'before' | 'future'
      date: string
    }

/**
 * 竞价取哪一天。没写日子：今天是交易日且到了 09:15 就是今天（竞价进行中给已存的几份），不然是上一个交易日；
 * 写了日子：晚于今天不行；是非交易日回退到不晚于它的最近交易日；是今天、还没到 09:15 说还没开始。
 * isTradingDay 由调用方给（真实源与模拟源用 rules.ts 的 A 股日历，金样例用场景里写的日历）。
 */
export function auctionDay(
  requested: string | null | undefined,
  now: number,
  isTradingDay: (date: string) => boolean,
): AuctionDay {
  const { date: today, minute } = beijingClock(now)
  const back = (from: string, inclusive: boolean): string => {
    let at = Date.parse(`${from}T00:00:00Z`)
    if (!inclusive) at -= 86_400_000
    // 往回最多找 60 天（最长的休市是春节前后十来天）；找不到还用原来的日子，由取数报原因。
    for (let i = 0; i < 60; i++) {
      const day = new Date(at).toISOString().slice(0, 10)
      if (isTradingDay(day)) return day
      at -= 86_400_000
    }
    return from
  }
  const started = minute >= AUCTION_FIRST
  if (!requested) {
    const date = isTradingDay(today) && started ? today : back(today, false)
    return { date, fallback: false, through: date === today ? Math.min(minute, AUCTION_LAST) : AUCTION_LAST }
  }
  if (requested > today) return { reason: 'future', date: requested }
  const date = isTradingDay(requested) ? requested : back(requested, false)
  if (date === today && !started) return { reason: 'before', date }
  return { date, fallback: date !== requested, through: date === today ? Math.min(minute, AUCTION_LAST) : AUCTION_LAST }
}

/**
 * 界面上这一天的竞价走到哪一步了（按北京时间）：before 今天还没到 09:15；live 09:15–09:25 竞价进行中；
 * intraday 竞价出结果了、还没收盘定稿（收益按现价）；settled 收盘定稿了（收益按日线，次日等下一个交易日收盘）。
 * date 是数据那一天；不是今天的都按 settled。
 */
export type AuctionPhase = 'before' | 'live' | 'intraday' | 'settled'
export function auctionPhase(date: string, now: number): AuctionPhase {
  const { date: today, minute } = beijingClock(now)
  if (date !== today) return date > today ? 'before' : 'settled'
  if (minute < AUCTION_FIRST) return 'before'
  if (minute < AUCTION_LAST) return 'live'
  return minute < AUCTION_SETTLED ? 'intraday' : 'settled'
}
