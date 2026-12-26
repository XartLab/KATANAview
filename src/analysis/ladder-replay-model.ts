// SPDX-License-Identifier: AGPL-3.0-only
import { tradingMinute } from '@katanaview/market/cn-board-intraday'
import { themesOfReasons } from '@katanaview/market/cn-themes'
import type { TableRow } from './table-rows'

// 内置工具「连板回放」（#3124）的纯计算：把每只票几点封上、几点打开还原成一条状态线，问任意一分钟的梯队长什么样。
// 画法搬自 XartLab/design-pipeline 的样例 examples/a-share-board（盘中 · 连板梯队），并进来的能力：
// - TSP 连板梯队（shy3130/tick-stock-panel，MIT，2026-12-25 读）：每一档接上几只、炸板与断板分开、按概念 / 行业看分布、卡片上的封单与一字；
// - 复盘吧 Z07、Z90、Z107：续板率、题材里几只封住、几天几板。
// 时刻来自两处：盘口异动（cn.changes 的封涨停、打开涨停，只有最近一个交易日的）逐笔都有；往日只有涨停池的首封、末封与炸板次数，
// 炸过的票在首封与末封之间哪几分钟开着不知道，照实标「说不准」，不当成一直封着。

/** 看盘的一天有几分钟（09:30 是 0，午休不占）。 */
const DAY = 240

export type LadderMark = { m: number; sealed: boolean }
export type LadderSpan = { days: number; boards: number }
export type ReplayStock = {
  code: string
  name: string
  /** 封住的话今天是几板。 */
  tier: number
  /** 收在（或现在）封住没有。 */
  sealed: boolean
  /** 收在（或现在）跌停。 */
  down: boolean
  change: number | null
  /** 题材（同花顺涨停原因拆开的，一只票可以有好几个；炸了的票没有）。 */
  topics: readonly string[]
  industry: string | null
  sealAmount: number | null
  /** 几天几板，照最后封没封住算。 */
  span: LadderSpan | null
  /** 封上、打开的分钟，从早到晚。 */
  marks: readonly LadderMark[]
  /** 集合竞价就封上的：marks 里记在第 0 分钟，字上写竞价；开盘后第一分钟封上的不是。 */
  auction: boolean
  /** 炸过、但不知道哪几分钟开着的一段（不含两头）。 */
  vague: readonly [from: number, to: number] | null
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
export const dayOf = (time: number): string => new Date(time + 8 * 3_600_000).toISOString().slice(0, 10)
/** 时刻 → 第几分钟；集合竞价封上的算 0。 */
export const minuteOf = (time: number): number => Math.min(DAY, Math.max(0, Math.floor(tradingMinute(time))))

/** 集合竞价（9:30 之前）就封上的。 */
export const isAuction = (time: number): boolean => tradingMinute(time) < 0

/** 这张梯队是哪一天的：票自己带的首封时刻说了算（休市日的 asOf 是今天，表却是上一个交易日的）。 */
export function ladderDay(rows: readonly TableRow[], asOf: number | null): string | null {
  const stamp = rows.map((row) => num(row.firstSealedAt)).find((time) => time !== null) ?? asOf
  return stamp === null ? null : dayOf(stamp)
}

/** 数据到哪一分钟：当天是 asOf，往日是收盘。 */
export const ladderEnd = (day: string | null, asOf: number | null): number =>
  day !== null && asOf !== null && dayOf(asOf) === day ? minuteOf(asOf) : DAY

function marksOf(
  events: readonly LadderMark[],
  first: number | null,
  last: number | null,
  breaks: number,
  sealed: boolean,
  end: number,
): Pick<ReplayStock, 'marks' | 'vague'> {
  if (events.length > 0) {
    // 第一笔就是开板：竞价封上的没有「封板」那一笔，从首封那一分钟起算封着。
    const from =
      events[0]!.sealed || first === null ? events : [{ m: Math.min(first, events[0]!.m), sealed: true }, ...events]
    const marks = from.filter((mark, index) => mark.sealed !== (from[index - 1]?.sealed ?? false))
    // 异动流比池子慢一拍、或漏了一笔时，最后一刻以池子为准。
    if ((marks.at(-1)?.sealed ?? false) !== sealed) marks.push({ m: end, sealed })
    return { marks, vague: null }
  }
  if (first === null) return { marks: sealed ? [{ m: end, sealed }] : [], vague: null }
  if (!sealed) {
    const marks = [
      { m: first, sealed: true },
      { m: end, sealed: false },
    ]
    return { marks, vague: [first, end] }
  }
  return {
    marks: [{ m: first, sealed: true }],
    vague: breaks > 0 && last !== null && last > first ? [first, last] : null,
  }
}

/**
 * 三张表并成一套票。ladder 是 cn.ladder（今天封住的，加昨天涨停今天没接上的），broken 是 cn.broken（首板炸了的只在这里），
 * changes 是 cn.changes 的封涨停、打开涨停，不是这一天的（看往日时）不用；reasons 是 cn.limitUpReasons，题材从它拆。
 */
export function replayStocks(
  ladder: readonly TableRow[],
  broken: readonly TableRow[],
  changes: readonly TableRow[],
  reasons: readonly TableRow[],
  day: string | null,
  end: number,
): ReplayStock[] {
  const topics = new Map(reasons.map((row) => [text(row.symbol), themesOfReasons(text(row.reasons) ?? undefined)]))
  const events = new Map<string, LadderMark[]>()
  const inDay = changes
    .map((row) => ({ code: text(row.symbol), time: num(row.time), type: text(row.type) }))
    .filter((row) => row.code !== null && row.time !== null && dayOf(row.time) === day)
    .sort((a, b) => a.time! - b.time!)
  for (const row of inDay) {
    if (row.type !== 'limit_up_seal' && row.type !== 'limit_up_open') continue
    const marks = events.get(row.code!) ?? []
    marks.push({ m: Math.min(end, minuteOf(row.time!)), sealed: row.type === 'limit_up_seal' })
    events.set(row.code!, marks)
  }
  const openRow = new Map(broken.map((row) => [text(row.symbol), row]))
  const known = new Set(ladder.map((row) => text(row.symbol)))
  const rows: TableRow[] = [
    ...ladder,
    ...broken.filter((row) => !known.has(text(row.symbol))).map((row) => ({ ...row, tier: 1, status: 'broken' })),
  ]
  return rows.flatMap((row) => {
    const code = text(row.symbol)
    const tier = num(row.tier)
    if (code === null || tier === null || tier < 1) return []
    const sealed = row.status === 'sealed'
    const first = num(row.firstSealedAt) ?? num(openRow.get(code)?.firstSealedAt)
    const last = num(row.lastSealedAt)
    const days = num(row.statDays)
    const boards = num(row.statCount)
    return [
      {
        code,
        name: text(row.name) ?? code,
        tier,
        sealed,
        down: row.status === 'limitDown',
        change: num(row.changePercent),
        topics: topics.get(code) ?? [row.theme].flatMap((theme) => text(theme) ?? []),
        industry: text(row.industry),
        sealAmount: sealed ? num(row.sealAmount) : null,
        auction: first !== null && isAuction(first),
        span: days !== null && boards !== null ? { days, boards } : null,
        ...marksOf(
          events.get(code) ?? [],
          first === null ? null : Math.min(end, minuteOf(first)),
          last === null ? null : Math.min(end, minuteOf(last)),
          num(row.breaks) ?? 0,
          sealed,
          end,
        ),
      },
    ]
  })
}

/** wait 还没封过；sealed 封着；open 封过又开了；vague 炸过、这一分钟说不准；down 跌停。 */
export type LadderState = 'wait' | 'sealed' | 'open' | 'vague' | 'down'
export type LadderCell = {
  stock: ReplayStock
  state: LadderState
  /** 这个状态从哪一分钟起；没封过是 null。 */
  since: number | null
  /** 到这一分钟开过几次。 */
  opens: number
}

export function cellAt(stock: ReplayStock, m: number, end: number): LadderCell {
  const passed = stock.marks.filter((mark) => mark.m <= m)
  const last = passed.at(-1)
  const opens = passed.filter((mark) => !mark.sealed).length
  if (stock.vague && m > stock.vague[0] && m < stock.vague[1])
    return { stock, state: 'vague', since: stock.vague[0], opens }
  if (last?.sealed) return { stock, state: 'sealed', since: last.m, opens }
  if (stock.down && m >= end) return { stock, state: 'down', since: null, opens }
  return { stock, state: last ? 'open' : 'wait', since: last?.m ?? null, opens }
}

/**
 * 这一刻的几天几板：最后没封住、这时候封着的多算今天这一板。跟连板数一个意思（几天就是几板）时不写。
 * 最后封住的票，池子给的数已经算上今天这一板：还没封上的那些分钟不写，不把后来的事提前说出来。
 */
export function spanAt({ stock, state }: LadderCell): LadderSpan | null {
  if (!stock.span || (stock.sealed && state !== 'sealed')) return null
  const boards = stock.span.boards + (state === 'sealed' && !stock.sealed ? 1 : 0)
  return boards > 1 && stock.span.days > boards ? { days: stock.span.days, boards } : null
}

export type LadderTier = {
  tier: number
  /** 封住的，先封的在前。 */
  sealed: LadderCell[]
  /** 没封住的：刚开的在前，再是说不准的，再是还没封过的（涨得多的在前）。首板只列开过的。 */
  trying: LadderCell[]
  /** 昨天低一档的有几只（首板没有这一说，是 null）。 */
  from: number | null
}
export type LadderMoment = {
  tiers: LadderTier[]
  sealed: number
  open: number
  vague: number
  /** 封板率（0–1）：封住的 ÷（封住的 + 开着的）；一只都没有、或有说不准的时是 null。 */
  rate: number | null
  /** 封住的里面最高的一档。 */
  top: { tier: number; names: string[] } | null
  /** 昨天涨停的接上几只（复盘吧叫续板率）。 */
  again: { done: number; from: number }
  /** 这一刻封着的，到最后还封着几只。 */
  held: number
}

const TRYING: readonly LadderState[] = ['open', 'vague', 'wait', 'down']

/** 第 m 分钟的梯队。 */
export function ladderAt(stocks: readonly ReplayStock[], m: number, end: number): LadderMoment {
  const cells = stocks.map((stock) => cellAt(stock, m, end))
  const sealed = cells.filter((cell) => cell.state === 'sealed')
  const open = cells.filter((cell) => cell.state === 'open' || (cell.state === 'down' && cell.opens > 0)).length
  const best = Math.max(0, ...sealed.map((cell) => cell.stock.tier))
  const old = cells.filter((cell) => cell.stock.tier > 1)
  const tiers = [...new Set(stocks.map((stock) => stock.tier))]
    .sort((a, b) => b - a)
    .map((tier) => {
      const mine = cells.filter((cell) => cell.stock.tier === tier)
      return {
        tier,
        sealed: mine
          .filter((cell) => cell.state === 'sealed')
          .sort(
            (a, b) =>
              a.stock.marks[0]!.m - b.stock.marks[0]!.m || (b.stock.sealAmount ?? 0) - (a.stock.sealAmount ?? 0),
          ),
        trying: mine
          .filter((cell) => cell.state !== 'sealed' && (tier > 1 || cell.state !== 'wait'))
          .sort(
            (a, b) =>
              TRYING.indexOf(a.state) - TRYING.indexOf(b.state) ||
              (b.since ?? 0) - (a.since ?? 0) ||
              (b.stock.change ?? -99) - (a.stock.change ?? -99),
          ),
        from: tier > 1 ? mine.length : null,
      }
    })
    .filter((row) => row.sealed.length + row.trying.length > 0)
  const vague = cells.filter((cell) => cell.state === 'vague').length
  return {
    tiers,
    sealed: sealed.length,
    open,
    vague,
    rate: vague === 0 && sealed.length + open > 0 ? sealed.length / (sealed.length + open) : null,
    top: best > 0 ? { tier: best, names: sealed.filter((c) => c.stock.tier === best).map((c) => c.stock.name) } : null,
    again: { done: old.filter((cell) => cell.state === 'sealed').length, from: old.length },
    held: sealed.filter((cell) => cell.stock.sealed).length,
  }
}

/** 从开盘到 end 每一分钟封住几只、开着几只。 */
export function ladderCurve(stocks: readonly ReplayStock[], end: number): { sealed: number[]; open: number[] } {
  const sealed = Array.from({ length: end + 1 }, () => 0)
  const open = Array.from({ length: end + 1 }, () => 0)
  for (const stock of stocks)
    for (let m = 0; m <= end; m++) {
      const { state, opens } = cellAt(stock, m, end)
      if (state === 'sealed') sealed[m]!++
      else if (state === 'open' || (state === 'down' && opens > 0)) open[m]!++
    }
  return { sealed, open }
}

export const LADDER_GROUPS = ['theme', 'industry'] as const
export type LadderGroup = (typeof LADDER_GROUPS)[number]

export const groupsOf = (stock: ReplayStock, by: LadderGroup): readonly string[] =>
  by === 'theme' ? stock.topics : stock.industry === null ? [] : [stock.industry]

/** 封住的和开着的按题材或行业数一遍，封住多的在前。一只票有几个题材就在几个里各数一次。 */
export function ladderGroups(moment: LadderMoment, by: LadderGroup): { name: string; sealed: number; open: number }[] {
  const groups = new Map<string, { name: string; sealed: number; open: number }>()
  for (const tier of moment.tiers)
    for (const { stock, state, opens } of [...tier.sealed, ...tier.trying]) {
      if (state === 'wait' || state === 'vague' || (state === 'down' && opens === 0)) continue
      for (const name of groupsOf(stock, by)) {
        const group = groups.get(name) ?? { name, sealed: 0, open: 0 }
        group[state === 'sealed' ? 'sealed' : 'open'] += 1
        groups.set(name, group)
      }
    }
  return [...groups.values()].sort((a, b) => b.sealed - a.sealed || b.open - a.open || (a.name < b.name ? -1 : 1))
}
