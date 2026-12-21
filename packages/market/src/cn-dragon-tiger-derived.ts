// SPDX-License-Identifier: AGPL-3.0-only
// 龙虎榜的两张派生表（#2463）：全日席位 cn.dragonTigerDay 与上榜个股 cn.dragonTigerStocks，由日榜 cn.dragonTiger 与逐只的席位 cn.dragonTigerSeats 拼。
// 纯函数，真实源（service 的 dragon-tiger.ts）与模拟源（sim/cn-dragon-tiger.ts）共用同一份算法。
// 功能与信息结构照复盘吧「复盘总览 › 龙虎榜」（84x.cn/t/white?view=lhb，2026-11-29 在用户的 Chrome 里读，游客状态）：个股一行后面挂一排席位、
// 报头的机构净买与北向、按席位聚合的「游资」视图。没有抄它的代码与文字；它的游资标签（营业部 → 外号）是它自己整理的，这里没有，只写营业部简称。
// 口径（我们自定的，待核对）：
// - 同一只票一天有几条上榜原因时，只取日榜里排在最前的那条原因的席位，免得同一个席位（一日榜与三日榜各出现一次）算两遍；哪条在前由上游的次序定。
// - 同一个席位又在买入榜又在卖出榜是同一行数（买、卖、净额相同），按（票、席位名、席位代码、买、卖、净）去重。机构专用席位代码都是 "0"，几家机构金额不同，各自留着。
// - 席位分三类：institution 机构专用（上游给的标记）；northbound 沪股通 / 深股通专用（按席位名认）；branch 其余的营业部。
// - 「合力」复盘吧没写怎么算：这里是净买入的营业部席位不少于两个。

import type { DatasetRow } from './wire/dataset'

export type SeatKind = 'institution' | 'northbound' | 'branch'

/**
 * 一只票的一个席位，画在个股那一行后面；序列化进 cn.dragonTigerStocks 的 seats 列（JSON 文字）。
 * buy、sell、buyRank、sellRank、times（近三月买入上榜次数）、rise（上榜后 3 天上涨概率，百分数）是 #2663 加的，点开席位时画买入前五、卖出前五用；
 * 旧存档里没有，读作 null。
 */
export type SeatChip = {
  seat: string
  short: string
  kind: SeatKind
  net: number | null
  buy: number | null
  sell: number | null
  buyRank: number | null
  sellRank: number | null
  times: number | null
  rise: number | null
}

// 席位名里的几个词用码点拼，源码里不放中文字面量（决策记录 0034）：「股通专用」「有限公司」「有限责任公司」与两个后缀「证券营业部」「营业部」。
const NORTHBOUND_MARK = String.fromCodePoint(0x80a1, 0x901a, 0x4e13, 0x7528)
const COMPANY_MARKS = [
  String.fromCodePoint(0x6709, 0x9650, 0x8d23, 0x4efb, 0x516c, 0x53f8),
  String.fromCodePoint(0x6709, 0x9650, 0x516c, 0x53f8),
]
// 「分公司」不去掉（#2663 设计评审）：「××证券北京分公司」去掉后只剩「北京」，在席位小块里像个类别，跟「机构」「北向」分不开；留成「北京分公司」。
const BRANCH_SUFFIXES = [
  String.fromCodePoint(0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8),
  String.fromCodePoint(0x8425, 0x4e1a, 0x90e8),
]

export const seatKindOf = (seat: string, institution: boolean): SeatKind =>
  institution ? 'institution' : seat.includes(NORTHBOUND_MARK) ? 'northbound' : 'branch'

/**
 * 营业部简称：去掉券商的公司全称与「证券营业部 / 营业部」后缀（分公司留着），剩下所在地（如「北京呼家楼」）。认不出公司全称、或去完是空的，就用原名。
 * 机构专用与沪深股通没有简称（界面按类别写「机构」「北向」），返回空串。
 */
export function seatShortOf(seat: string, kind: SeatKind): string {
  if (kind !== 'branch') return ''
  let rest = seat
  for (const mark of COMPANY_MARKS) {
    const at = seat.indexOf(mark)
    if (at >= 0) {
      rest = seat.slice(at + mark.length)
      break
    }
  }
  for (const suffix of BRANCH_SUFFIXES)
    if (rest.endsWith(suffix)) {
      rest = rest.slice(0, -suffix.length)
      break
    }
  return rest.trim() || seat
}

const numberOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** 日榜里每只票排在最前的那一行（同一只票几条上榜原因时取第一条），按日榜的次序。 */
export function firstRows(daily: readonly DatasetRow[]): DatasetRow[] {
  const seen = new Set<string>()
  return daily.filter((row) => {
    const symbol = textOf(row.symbol)
    if (!symbol || seen.has(symbol)) return false
    seen.add(symbol)
    return true
  })
}

/**
 * 席位的名次（#2663）：同一只票、同一边（买入榜 / 卖出榜）、同一条上榜原因里，按那一边的金额从大到小，从 1 数起；同额保持上游的次序。
 * 为什么自己排：东方财富席位报表没有 RANK 列（2026-12-05 实测 RPT_BILLBOARD_DAILYDETAILSBUY / SELL，columns=ALL），原来按整张响应的次序数，
 * 一只票几条上榜原因时名次会数到 6 以后。上游给了名次（rank 不是 null）的那一组照上游的，组里个别没给的按在组里的位置补。
 * 口径跟 TSP 一致：它的龙虎榜复盘摘要也是按金额排（shy3130/tick-stock-panel 28c6fcb，backend/app/services/dragon_tiger.py 的 build_recap_context，
 * MIT，2026-12-20 读）。金样例见 cn-dragon-tiger-derived.vectors.json。不改入参，回新数组。
 */
export function rankSeatRows(rows: readonly DatasetRow[]): DatasetRow[] {
  const out = rows.map((row) => ({ ...row }))
  const groups = new Map<string, DatasetRow[]>()
  for (const row of out) {
    const key = [textOf(row.symbol), textOf(row.side), textOf(row.reason)].join('|')
    const list = groups.get(key)
    if (list) list.push(row)
    else groups.set(key, [row])
  }
  for (const list of groups.values()) {
    if (list.some((row) => numberOf(row.rank) !== null)) {
      list.forEach((row, at) => (row.rank = numberOf(row.rank) ?? at + 1))
      continue
    }
    const amount = (row: DatasetRow) => numberOf(row[row.side === 'sell' ? 'sellAmount' : 'buyAmount']) ?? -Infinity
    // sort 是稳定的：同额保持上游的次序。
    ;[...list].sort((a, b) => amount(b) - amount(a)).forEach((row, at) => (row.rank = at + 1))
  }
  return out
}

/**
 * 全日席位：一只票的一个席位一行。seats 是每只上榜票的席位表（cn.dragonTigerSeats 的行，买入榜卖出榜都在里面）；
 * 取不到席位的票不在 seats 里，这张表里就没有它的行（调用方在来源里写明缺哪几只）。
 */
export function dragonTigerDayRows(
  daily: readonly DatasetRow[],
  seats: ReadonlyMap<string, readonly DatasetRow[]>,
): DatasetRow[] {
  const rows: DatasetRow[] = []
  for (const stock of firstRows(daily)) {
    const symbol = textOf(stock.symbol)
    const list = seats.get(symbol)
    if (!list) continue
    const reason = stock.reason
    // 席位行带上榜原因时只留跟日榜第一条同一条原因的；一行都对不上（两边写法不一样）就不按原因筛。
    const matched = list.filter((row) => row.reason === reason)
    // 同一个席位又在买入榜又在卖出榜是同一行数：只留一行，两边的名次都记上（#2663）。
    const seen = new Map<string, DatasetRow>()
    for (const row of matched.length > 0 ? matched : list) {
      const seat = textOf(row.seat)
      const key = [seat, row.seatCode, row.buyAmount, row.sellAmount, row.netAmount].join('|')
      const rank = numberOf(row.rank)
      const rankKey = row.side === 'sell' ? 'sellRank' : 'buyRank'
      const known = seen.get(key)
      if (known) {
        if (known[rankKey] === null) known[rankKey] = rank
        continue
      }
      const kind = seatKindOf(seat, row.institution === true)
      const out: DatasetRow = {
        symbol,
        name: stock.name ?? null,
        seat,
        seatShort: seatShortOf(seat, kind),
        seatCode: row.seatCode ?? null,
        buyAmount: numberOf(row.buyAmount),
        sellAmount: numberOf(row.sellAmount),
        netAmount: numberOf(row.netAmount),
        buyRank: null,
        sellRank: null,
        kind,
        buyTimes3m: numberOf(row.buyTimes3m),
        riseRate3d: numberOf(row.riseRate3d),
      }
      out[rankKey] = rank
      seen.set(key, out)
      rows.push(out)
    }
  }
  return rows
}

export type StockJoin = {
  /** 涨停池里的票：代码 → 连板数（cn.limitUp 的 streak）。池子取不到是 undefined，那两列是 null（不知道），不写 false / 0。 */
  streaks?: ReadonlyMap<string, number>
  /** 代码 → 题材（cn.limitUpReasons 的 reasons）。取不到是 undefined。 */
  themes?: ReadonlyMap<string, string>
}

/**
 * 上榜个股：一只票一行（日榜里排最前的那条原因），带各类席位的净额合计与那一排席位。seats 列是 SeatChip 数组的 JSON 文字，按净额的绝对值从大到小。
 * 没有席位行的票（席位没取到）各项合计是 null、seats 是空数组的文字，行照样在。
 */
export function dragonTigerStockRows(
  daily: readonly DatasetRow[],
  day: readonly DatasetRow[],
  join: StockJoin = {},
): DatasetRow[] {
  const bySymbol = new Map<string, DatasetRow[]>()
  for (const row of day) {
    const symbol = textOf(row.symbol)
    const list = bySymbol.get(symbol)
    if (list) list.push(row)
    else bySymbol.set(symbol, [row])
  }
  return firstRows(daily).map((stock): DatasetRow => {
    const symbol = textOf(stock.symbol)
    const seats = bySymbol.get(symbol)
    const sum = (kind: SeatKind, column = 'netAmount') =>
      seats
        ? seats.filter((row) => row.kind === kind).reduce((total, row) => total + (numberOf(row[column]) ?? 0), 0)
        : null
    const branches = seats?.filter((row) => row.kind === 'branch') ?? []
    const chips: SeatChip[] = (seats ?? [])
      .map((row) => ({
        seat: textOf(row.seat),
        short: textOf(row.seatShort),
        kind: row.kind as SeatKind,
        net: numberOf(row.netAmount),
        buy: numberOf(row.buyAmount),
        sell: numberOf(row.sellAmount),
        buyRank: numberOf(row.buyRank),
        sellRank: numberOf(row.sellRank),
        times: numberOf(row.buyTimes3m),
        rise: numberOf(row.riseRate3d),
      }))
      .sort((a, b) => Math.abs(b.net ?? 0) - Math.abs(a.net ?? 0))
    const streak = join.streaks?.get(symbol)
    return {
      symbol,
      name: stock.name ?? null,
      reason: stock.reason ?? null,
      changePercent: numberOf(stock.changePercent),
      netBuyAmount: numberOf(stock.netBuyAmount),
      sealed: join.streaks ? streak !== undefined : null,
      streak: join.streaks ? (streak ?? null) : null,
      theme: join.themes?.get(symbol) ?? null,
      institutionNet: sum('institution'),
      institutionBuy: sum('institution', 'buyAmount'),
      institutionSell: sum('institution', 'sellAmount'),
      northboundNet: sum('northbound'),
      branchNet: sum('branch'),
      institutionSeats: seats ? seats.filter((row) => row.kind === 'institution').length : null,
      branchBuyers: seats ? branches.filter((row) => (numberOf(row.netAmount) ?? 0) > 0).length : null,
      seatCount: seats ? seats.length : null,
      seats: JSON.stringify(chips),
    }
  })
}

/**
 * 点开席位一排看到的买入前五、卖出前五（#2663）：按名次分两边、各自从 1 排起。全日席位记了两边的名次，又买又卖的席位两边都在；
 * 没有名次的席位哪边都不进（只认带名次的契约，不保留兼容层）。金样例见 cn-dragon-tiger-derived.vectors.json。
 */
export function seatSides(chips: readonly SeatChip[]): { buy: SeatChip[]; sell: SeatChip[] } {
  const side = (rank: 'buyRank' | 'sellRank') =>
    chips.filter((chip) => chip[rank] !== null).sort((a, b) => (a[rank] ?? 0) - (b[rank] ?? 0))
  return { buy: side('buyRank'), sell: side('sellRank') }
}

/** seats 列的文字 → 席位数组；不是这个形状的回空数组（不抛，表格的一格画不出来不该让整张表倒）。 */
export function parseSeatChips(value: unknown): SeatChip[] {
  if (typeof value !== 'string' || value === '') return []
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((item): SeatChip[] => {
      if (typeof item !== 'object' || item === null) return []
      const { seat, short, kind, net, buy, sell, buyRank, sellRank, times, rise } = item as Record<string, unknown>
      if (typeof seat !== 'string' || (kind !== 'institution' && kind !== 'northbound' && kind !== 'branch')) return []
      return [
        {
          seat,
          short: typeof short === 'string' ? short : '',
          kind,
          net: numberOf(net),
          buy: numberOf(buy),
          sell: numberOf(sell),
          buyRank: numberOf(buyRank),
          sellRank: numberOf(sellRank),
          times: numberOf(times),
          rise: numberOf(rise),
        },
      ]
    })
  } catch {
    return []
  }
}
