// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Bar, TimescaleGroupStyle, TimescaleMark, TipLine, TipRun } from '@katanaview/chart'
import type { Frame } from '@katanaview/market/frames'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { directionLabel } from '../kit/news-data'

// K 线上的新闻标记（XartLab/KATANAview#2189 第 5 节）：把 news.days 的长表行与图上的 K 线变成图表包的 TimescaleMark。
// 纯函数，不碰网络与画布；取数在 use-news-marks.ts，画在图表包的 timescale-marks 可画层里。
// 位置照 TradingView 财报图标（画在时间轴上，日期那一根），2026-11-27 读自其帮助页，出处见 primitives/timescale-marks.ts。

/** 一个交易日的新闻分布（news.days 的一组长表行拼回来）。 */
export type NewsDay = {
  tradeDate: string
  total: number
  untagged: number
  impact: ReadonlyMap<string, number>
  direction: ReadonlyMap<string, number>
}

/** 标记直径的范围（CSS 像素）：10 是 9 px 数字加边的最小可读尺寸，16 是 18 px 的带减去上下各 1 px 的留白（第 5 节）。 */
export const MARK_MIN = 10
export const MARK_MAX = 16
/** 一天的条数到了这个数写「99+」（圆里放不下三位数）。 */
export const MARK_COUNT_CAP = 100
/** 一次最多取多少个自然日：服务对区间的上限（server/feed/service.ts 的 MAX_DAYS_RANGE，eba18ff，2026-11-27 读）。 */
export const MAX_RANGE_DAYS = 800

const DAY_MS = 86_400_000

/** news.days 的长表行（key、tradeDate、dimension、name、count）拼成每天一项，按交易日升序。认不得的行（缺日期、count 不是数）丢掉。 */
export function parseNewsDays(rows: readonly DatasetRow[]): NewsDay[] {
  const byDate = new Map<
    string,
    { total: number; untagged: number; impact: Map<string, number>; direction: Map<string, number> }
  >()
  for (const row of rows) {
    const date = row.tradeDate
    const count = row.count
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || typeof count !== 'number') continue
    const day = byDate.get(date) ?? { total: 0, untagged: 0, impact: new Map(), direction: new Map() }
    byDate.set(date, day)
    const name = typeof row.name === 'string' ? row.name : null
    if (row.dimension === 'total') day.total = count
    else if (row.dimension === 'untagged') day.untagged = count
    else if (row.dimension === 'impact' && name !== null && count > 0) day.impact.set(name, count)
    else if (row.dimension === 'direction' && name !== null) day.direction.set(name, count)
  }
  return [...byDate.entries()]
    .filter(([, day]) => day.total > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([tradeDate, day]) => ({ tradeDate, ...day }))
}

/** news.meta 的行（market、impact、order）取出这个市场的分类表：名字到序号。没有这个市场的行就是空表。 */
export function impactOrder(rows: readonly DatasetRow[], market: string): ReadonlyMap<string, number> {
  const order = new Map<string, number>()
  for (const row of rows)
    if (row.market === market && typeof row.impact === 'string' && typeof row.order === 'number')
      order.set(row.impact, row.order)
  return order
}

/** news.meta 里这个市场的标注模型配没配（任一行 tagging 为 true）。没有这个市场的行是 null（不知道）。 */
export function taggingOn(rows: readonly DatasetRow[], market: string): boolean | null {
  const mine = rows.filter((row) => row.market === market)
  return mine.length === 0 ? null : mine.some((row) => row.tagging === true)
}

/** 「其他」不占序号色，用 series-other（第 5 节）。 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 服务分类表里的类型名（数据标识），不是界面文案
export const OTHER_IMPACT = '其他'

/** 影响类型对应的分类色序号（0 起，对应 `--series-{i+1}`）；「其他」、表里没有的、序号超过 8 个系列色的是 null（用 `--series-other`）。 */
export function impactSeries(name: string, order: ReadonlyMap<string, number>): number | null {
  const index = order.get(name)
  return name === OTHER_IMPACT || index === undefined || index >= 8 ? null : index
}

/** 当天条数最多的影响类型；并列取分类表序号小的，表里没有的排最后（再按名字，保证稳定）。没有标过的是 null。 */
export function topImpact(day: Pick<NewsDay, 'impact'>, order: ReadonlyMap<string, number>): string | null {
  let best: string | null = null
  for (const [name, count] of day.impact) {
    if (best === null) {
      best = name
      continue
    }
    const bestCount = day.impact.get(best)!
    const rank = (key: string) => order.get(key) ?? Infinity
    if (
      count > bestCount ||
      (count === bestCount && (rank(name) < rank(best) || (rank(name) === rank(best) && name < best)))
    )
      best = name
  }
  return best
}

/** 几天并成一项（周线、月线、几日线里一根包着几个交易日）：条数相加，分布相加；日期写第一天。 */
export function mergeDays(days: readonly NewsDay[]): NewsDay {
  const add = (pick: (day: NewsDay) => ReadonlyMap<string, number>) => {
    const sum = new Map<string, number>()
    for (const day of days) for (const [name, count] of pick(day)) sum.set(name, (sum.get(name) ?? 0) + count)
    return sum
  }
  return {
    tradeDate: days[0].tradeDate,
    total: days.reduce((sum, day) => sum + day.total, 0),
    untagged: days.reduce((sum, day) => sum + day.untagged, 0),
    impact: add((day) => day.impact),
    direction: add((day) => day.direction),
  }
}

/** 一个时刻在这个时区的日历日（YYYY-MM-DD）。加密货币的「一天」按 UTC。 */
export function dateIn(time: number, zone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    time,
  )
}

/** 交易日（YYYY-MM-DD）的 UTC 0 点：日线柱的时间戳就是这个。 */
const dayStart = (date: string): number => Date.parse(`${date}T00:00:00Z`)

/**
 * 图上这些 K 线里，每个交易日对应哪一根（第 5 节「落到哪一根」）：
 * - 日线（1 日）落在 tradeDate 那一根（柱的时间是交易日 UTC 0 点）；
 * - 日内周期落在该交易日（交易所时区）的第一根，也就是开盘那一根；
 * - 周线、月线和几日线：几天合进所在那一根（开盘时间不晚于这天的最后一根，且在它的跨度之内）。
 * 返回 K 线的序号到落在它上面的那些天，序号升序。图上没有这一天的（休市、没载入）不收。
 */
export function daysToBars(
  days: readonly NewsDay[],
  bars: readonly Bar[],
  frame: Frame,
  zone: string,
): Map<number, NewsDay[]> {
  const out = new Map<number, NewsDay[]>()
  if (bars.length === 0) return out
  const put = (index: number, day: NewsDay) => {
    const list = out.get(index)
    if (list) list.push(day)
    else out.set(index, [day])
  }
  if (frame.unit === 'S' || frame.unit === 'M' || frame.unit === 'H') {
    const first = new Map<string, number>()
    bars.forEach((bar, index) => {
      const date = dateIn(bar.time, zone)
      if (!first.has(date)) first.set(date, index)
    })
    for (const day of days) {
      const index = first.get(day.tradeDate)
      if (index !== undefined) put(index, day)
    }
    return new Map([...out.entries()].sort(([a], [b]) => a - b))
  }
  if (frame.unit === 'D' && frame.n === 1) {
    const at = new Map(bars.map((bar, index) => [bar.time, index] as const))
    for (const day of days) {
      const index = at.get(dayStart(day.tradeDate))
      if (index !== undefined) put(index, day)
    }
    return new Map([...out.entries()].sort(([a], [b]) => a - b))
  }
  // 周、月、几日：找开盘时间不晚于这天的最后一根；最后一根只收跨度之内的（月线写 32 天、周线 8 天、几日线 n+1 天）。
  const span = frame.unit === 'MN' ? 32 * DAY_MS : frame.unit === 'W' ? 8 * DAY_MS * frame.n : (frame.n + 1) * DAY_MS
  for (const day of days) {
    const start = dayStart(day.tradeDate)
    let low = 0
    let high = bars.length - 1
    let found = -1
    while (low <= high) {
      const mid = (low + high) >> 1
      if (bars[mid].time <= start) {
        found = mid
        low = mid + 1
      } else high = mid - 1
    }
    if (found < 0) continue
    const next = bars[found + 1]?.time
    if (next === undefined ? start - bars[found].time < span : start < next) put(found, day)
  }
  return out
}

/** 日、周、月（含几日）线的柱时间是「本地交易日的 UTC 0 点」（市场包的约定）：日期按 UTC 取，不按交易所时区（纽约的 UTC 0 点还是前一天）。 */
export const isDateFrame = (frame: Frame): boolean => frame.unit === 'D' || frame.unit === 'W' || frame.unit === 'MN'

/** 一根柱所在的交易日：日、周、月线柱的时间是交易日 UTC 0 点，日内柱按交易所时区切。 */
export const barDate = (bar: Bar, frame: Frame, zone: string): string => timeDate(bar.time, frame, zone)

/** 一个时间戳（毫秒）所在的交易日：日、周、月线按 UTC，日内按交易所时区。 */
export const timeDate = (time: number, frame: Frame, zone: string): string =>
  isDateFrame(frame) ? new Date(time).toISOString().slice(0, 10) : dateIn(time, zone)

/** K 线载入的范围：首根与末根所在的交易日（日、周、月线按 UTC，日内按交易所时区），最多取最近 MAX_RANGE_DAYS 个自然日（capped）。没有 K 线是 null。 */
export type Span = { from: string; to: string; capped: boolean }
export function loadedSpan(bars: readonly Bar[], frame: Frame, zone: string): Span | null {
  if (bars.length === 0) return null
  const last = barDate(bars[bars.length - 1], frame, zone)
  const floor = new Date(Date.parse(`${last}T00:00:00Z`) - (MAX_RANGE_DAYS - 1) * DAY_MS).toISOString().slice(0, 10)
  const first = barDate(bars[0], frame, zone)
  return first < floor ? { from: floor, to: last, capped: true } : { from: first, to: last, capped: false }
}

/** 每个交易日（交易所时区）最后一根的收盘价，按日期升序：悬停里的当日、次日、5 日涨跌从这里算。 */
export function dailyCloses(bars: readonly Bar[], frame: Frame, zone: string): { date: string; close: number }[] {
  const out: { date: string; close: number }[] = []
  for (const bar of bars) {
    const date = barDate(bar, frame, zone)
    const last = out.at(-1)
    if (last?.date === date) last.close = bar.close
    else out.push({ date, close: bar.close })
  }
  return out
}

/**
 * 一个涨跌：文字与方向。tone 是 up / down / flat（按写出来的两位小数判断：四舍五入成 0.00% 的算平），
 * 没有数（还没到、图上没载入）是 null，不上色。
 */
export type Move = { text: string; tone: 'up' | 'down' | 'flat' | null }

/** 涨跌百分比：带正负号、两位小数，减号用真正的「−」（第 5 节的样子）；四舍五入成 0 的写「0.00%」，算平。 */
export function percentMove(value: number): Move {
  const percent = Math.abs(value * 100).toFixed(2)
  if (Number(percent) === 0) return { text: '0.00%', tone: 'flat' }
  return value < 0 ? { text: `−${percent}%`, tone: 'down' } : { text: `+${percent}%`, tone: 'up' }
}

/** 涨跌百分比的文字（见 percentMove）。 */
export const signedPercent = (value: number): string => percentMove(value).text

const PLACEHOLDER: Move = { text: '—', tone: null }

export type Moves = { today: Move; next: Move; week: Move }

/**
 * 悬停第四行：当日、次日、5 日涨跌，都是从图上自己的 K 线算的事实（不写概率、预测、胜率）。
 * 当日 = 当天最后一根的收盘比前一交易日最后一根的收盘；次日、5 日 = 之后第 1、第 5 个交易日的收盘比当天收盘（5 个交易日是一周）。
 * 还没到的写「—（还没到）」，图上没载入的写「—」。
 */
export function priceMoves(date: string, closes: readonly { date: string; close: number }[]): Moves {
  const at = closes.findIndex((item) => item.date === date)
  if (at < 0) return { today: PLACEHOLDER, next: PLACEHOLDER, week: PLACEHOLDER }
  const base = closes[at].close
  const ahead = (step: number): Move => {
    const target = closes[at + step]
    if (!target) return { text: t`—（还没到）`, tone: null }
    return base > 0 ? percentMove(target.close / base - 1) : PLACEHOLDER
  }
  const before = closes[at - 1]
  return {
    today: before && before.close > 0 ? percentMove(base / before.close - 1) : PLACEHOLDER,
    next: ahead(1),
    week: ahead(5),
  }
}

/** 悬停牌里涨跌数字的颜色：涨、跌跟「设置 › 外观 › 涨跌颜色」走（--pnl-up / --pnl-down），平用中性色。 */
export type MoveColors = { up: string; down: string; flat: string }

/** 第四行拆成段：标签用牌的字色，数字按涨跌上色、等宽排（换着悬停时数字不跟字形宽窄跳）。 */
export function movesLine(moves: Moves, colors: MoveColors): TipRun[] {
  const value = (move: Move): TipRun =>
    move.tone === null ? { text: move.text } : { text: move.text, color: colors[move.tone], tabular: true }
  return [
    { text: `${t`当日`} ` },
    value(moves.today),
    { text: ` · ${t`次日`} ` },
    value(moves.next),
    { text: ` · ${t`5 日`} ` },
    value(moves.week),
  ]
}

/** 悬停的说明牌（四行；合并了几天的写日期范围，涨跌只写当根）。前三行纯文本，第四行的涨跌数字带颜色。 */
export function newsTip(
  merged: NewsDay,
  days: readonly NewsDay[],
  order: ReadonlyMap<string, number>,
  moves: Moves | null,
  colors: MoveColors,
): TipLine[] {
  const head = days.length > 1 ? `${days[0].tradeDate} ~ ${days.at(-1)!.tradeDate}` : merged.tradeDate
  const lines: TipLine[] = [t`${head} · ${merged.total} 条`]
  const types = [...merged.impact.entries()]
    .sort(([a, x], [b, y]) => y - x || (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity))
    .map(([name, count]) => `${name} ${count}`)
  if (merged.untagged > 0) types.push(t`未标 ${merged.untagged}`)
  if (types.length > 0) lines.push(types.join(' · '))
  const direction = (key: 'positive' | 'negative' | 'neutral') =>
    `${directionLabel(key)} ${merged.direction.get(key) ?? 0}`
  lines.push([direction('positive'), direction('negative'), direction('neutral')].join(' · '))
  if (moves) lines.push(movesLine(moves, colors))
  return lines
}

/** 条数写进圆里：100 条及以上写「99+」。 */
export const countText = (count: number): string => (count >= MARK_COUNT_CAP ? '99+' : String(count))

/** 直径：可见窗口里条数最多的那天 16 px，只有 1 条的 10 px，中间线性（不设分档阈值）；窗口里没有第二档（最多就是 1）都是 10 px。 */
export function markSize(count: number, max: number): number {
  if (max <= 1) return count > 1 ? MARK_MAX : MARK_MIN
  const ratio = Math.min(1, Math.max(0, (count - 1) / (max - 1)))
  return MARK_MIN + (MARK_MAX - MARK_MIN) * ratio
}

export type MarkColors = {
  /** 第 i 个分类色（`--series-{i+1}` 已取成颜色字符串）。 */
  series: (index: number) => string
  /** `--series-other`：「其他」类、环、没标过的空心圆的描边。 */
  other: string
  /** 悬停牌里涨跌数字的颜色。 */
  moves: MoveColors
}

export type NewsMarkInput = {
  days: readonly NewsDay[]
  bars: readonly Bar[]
  frame: Frame
  /** 日内周期按这个时区切「一天」（交易所时区；加密货币写 UTC）。 */
  zone: string
  order: ReadonlyMap<string, number>
  colors: MarkColors
  /** 可见窗口的 K 线序号范围：直径按这里面条数最多的那天归一。不给就按全部。 */
  visible?: { from: number; to: number }
  /** 已算好的 daysToBars / dailyCloses（K 线与新闻都没变、只是窗口动了时复用，日内几十万根柱每次重算太慢）。 */
  placed?: Map<number, NewsDay[]>
  closes?: { date: string; close: number }[]
}

/**
 * 「哪天落在哪根」与逐日收盘的缓存：窗口动了（滚动、缩放）复用，不每次重算（日内几十万根柱）。
 * 按引用判断变没变，不比长度：每轮取数（含定时刷新）解析出新的 days 数组；图表包的 bars() 是活数组，
 * 换数据、往前补换新数组，实时更新只把最后一格换成新的一根（packages/chart/src/model/bars.ts 的 updateBarsInPlace）。
 * 只比长度会漏掉「同一天条数变了」「收盘价变了」（PR #2433 评审）。
 */
export type MarkCache = {
  days: readonly NewsDay[]
  bars: readonly Bar[]
  /** 柱的时间范围与周期：落在哪根只看这几样。 */
  span: string
  /** 最后一根（对象本身）：实时更新换了它，收盘就要重算。 */
  last: Bar | undefined
  placed: Map<number, NewsDay[]>
  closes: { date: string; close: number }[]
}

/** 上一份缓存哪部分还能用就留，不能用的重算；都能用就原样返回。 */
export function markCache(
  prev: MarkCache | null,
  days: readonly NewsDay[],
  bars: readonly Bar[],
  frame: Frame,
  zone: string,
): MarkCache {
  const last = bars.at(-1)
  const span = `${frame.n}${frame.unit}|${zone}|${bars.length}|${bars[0]?.time}|${last?.time}`
  const sameBars = prev !== null && prev.bars === bars && prev.span === span
  const placed = sameBars && prev.days === days ? prev.placed : daysToBars(days, bars, frame, zone)
  const closes = sameBars && prev.last === last ? prev.closes : dailyCloses(bars, frame, zone)
  if (prev !== null && placed === prev.placed && closes === prev.closes) return prev
  return { days, bars, span, last, placed, closes }
}

/** 标记的 id 带着它覆盖的日期范围（点击时用它开事件栏）：`${那一根的时间}|${第一天}|${最后一天}`。 */
export const markId = (time: number, from: string, to: string): string => `${time}|${from}|${to}`

/** 从标记的命中 id（`mark:time:${id}`）读出覆盖的日期范围；不是新闻标记的 id 是 null。 */
export function markSpan(hit: string | null): { from: string; to: string } | null {
  const match = hit ? /^mark:time:\d+\|(\d{4}-\d{2}-\d{2})\|(\d{4}-\d{2}-\d{2})$/.exec(hit) : null
  return match ? { from: match[1], to: match[2] } : null
}

/** 图上一根 K 线上的新闻：标记、并簇后的悬停牌与弹层都从它来。 */
export type NewsEntry = {
  /** 标记的 id（markId）。 */
  id: string
  index: number
  time: number
  /** 覆盖的第一天与最后一天（日线、日内是同一天；周线、月线是这一根里有新闻的头尾两天）。 */
  from: string
  to: string
  /** 这一根上的那些天，与合起来的一项。 */
  list: NewsDay[]
  sum: NewsDay
  /** 条数最多的影响类型（没标过是 null）。 */
  top: string | null
  moves: Moves
}

/** 每根有新闻的 K 线一项，按序号升序。 */
export function newsEntries(input: Omit<NewsMarkInput, 'colors' | 'visible'>): NewsEntry[] {
  const { bars, frame, zone, order } = input
  const grouped = input.placed ?? daysToBars(input.days, bars, frame, zone)
  if (grouped.size === 0) return []
  const merging = !(
    (frame.unit === 'D' && frame.n === 1) ||
    frame.unit === 'S' ||
    frame.unit === 'M' ||
    frame.unit === 'H'
  )
  const closes = merging ? null : (input.closes ?? dailyCloses(bars, frame, zone))
  return [...grouped.entries()].map(([index, list]) => {
    const sum = list.length === 1 ? list[0] : mergeDays(list)
    const from = list[0].tradeDate
    const to = list.at(-1)!.tradeDate
    return {
      id: markId(bars[index].time, from, to),
      index,
      time: bars[index].time,
      from,
      to,
      list,
      sum,
      top: topImpact(sum, order),
      moves: closes ? priceMoves(sum.tradeDate, closes) : bodyMove(bars, index),
    }
  })
}

/** 把每天的新闻变成图上的标记（第 5 节）：一根一个，色、环、空心、直径、字、悬停牌都在这里定。entries 给了就不重算。 */
export function buildNewsMarks(
  input: NewsMarkInput,
  entries: readonly NewsEntry[] = newsEntries(input),
): TimescaleMark[] {
  const { order, colors } = input
  if (entries.length === 0) return []
  const window = entries.filter(
    (item) => !input.visible || (item.index >= input.visible.from && item.index <= input.visible.to),
  )
  const max = Math.max(1, ...(window.length > 0 ? window : entries).map((item) => item.sum.total))
  return entries.map(({ id, time, list, sum, top, moves }) => {
    const series = top === null ? null : impactSeries(top, order)
    const color = top === null || series === null ? colors.other : colors.series(series)
    const allUntagged = sum.untagged >= sum.total || sum.impact.size === 0
    return {
      id,
      time,
      color: allUntagged ? colors.other : color,
      shape: 'circle' as const,
      size: markSize(sum.total, max),
      text: countText(sum.total),
      count: sum.total,
      ring: !allUntagged && sum.impact.size > 1,
      ringColor: colors.other,
      hollow: allUntagged,
      tooltip: newsTip(sum, list, order, moves, colors.moves),
    }
  })
}

/**
 * 一簇的悬停牌最多逐行列几根：5，一周的交易日数（同悬停第四行的「5 日」）；再多的写「另有 N 项」，点开弹层看全部。
 * 牌子一行约 13px，5 行加头尾两行约 100px，320px 宽、200px 高的窄格子里也放得下（悬停牌由图表包夹在图里，见 primitives/hover-tip.ts）。
 */
export const GROUP_TIP_ROWS = 5

/** 一项在弹层里的日期：一天写那天，周线月线写头尾。 */
export const entryDate = (entry: Pick<NewsEntry, 'from' | 'to'>): string =>
  entry.from === entry.to ? entry.from : `${entry.from} ~ ${entry.to}`

/** 悬停牌里的短日期（MM-DD）：窄图上一行要放得下，年份看头一行。 */
const short = (date: string): string => date.slice(5)

/**
 * 一簇的悬停牌：头一行写头尾日期（头一天带年份）、几天、合计几条；下面一项一行（月-日 · 条数 · 类型 · 当日涨跌，涨跌按涨跌色），
 * 超过 GROUP_TIP_ROWS 的写「另有 N 项」；最后一行告诉人点开逐项看。行写短是为了窄图（绘图区 320px 上下）放得下。
 */
export function newsGroupTip(entries: readonly NewsEntry[], colors: MoveColors): TipLine[] {
  if (entries.length === 0) return []
  const days = entries.reduce((count, entry) => count + entry.list.length, 0)
  const total = entries.reduce((count, entry) => count + entry.sum.total, 0)
  const first = entries[0].from
  const last = entries.at(-1)!.to
  const head = first.slice(0, 4) === last.slice(0, 4) ? `${first} ~ ${short(last)}` : `${first} ~ ${last}`
  const lines: TipLine[] = [t`${head} · ${days} 天 · ${total} 条`]
  for (const entry of entries.slice(0, GROUP_TIP_ROWS)) {
    const today = entry.moves.today
    const date = entry.from === entry.to ? short(entry.from) : `${short(entry.from)}~${short(entry.to)}`
    lines.push([
      { text: `${date} · ${t`${entry.sum.total} 条`} · ${entry.top ?? t`未标`} · ${t`当日`} ` },
      today.tone === null ? { text: today.text } : { text: today.text, color: colors[today.tone], tabular: true },
    ])
  }
  const rest = entries.length - GROUP_TIP_ROWS
  if (rest > 0) lines.push(t`另有 ${rest} 项`)
  lines.push(t`点开逐项看`)
  return lines
}

/** 周线、月线这类一根包着几天的：只有这一根自己的涨跌（收盘比前一根收盘），次日与 5 日不逐日算。 */
function bodyMove(bars: readonly Bar[], index: number): Moves {
  const before = bars[index - 1]
  const today = before && before.close > 0 ? percentMove(bars[index].close / before.close - 1) : PLACEHOLDER
  return { today, next: PLACEHOLDER, week: PLACEHOLDER }
}

/** 读设计 token 的两种方法（宿主给 css-token.ts 的 token、tokenPx；测试给假的）。 */
export type TokenReader = { color(name: string, fallback: string): string; px(name: string, fallback: number): number }

/**
 * 簇气泡的样子（尺寸、字号、颜色都取 @katana-ui/tokens）：高 --space-4（16px，同单个标记的最大直径 MARK_MAX），
 * 合计的字号 --text-data-size（12px，数字读数的那一档；单个标记圆里的 9px 在气泡里一眼读不出条数），左右留白与簇间空隙 --space-hair（2px）；
 * 填 --ink-100（最亮的中性墨色：一簇里几天类型不一，不用分类色，跟单个标记分得开，压在量柱上也跳得出来），字用图的背景色（同单个标记），
 * 背后那一张描 --series-other。图表包另在气泡外描 1px 的图背景色。尺寸 token 是 round(calc()) 表达式，要量，只在挂上与换主题时量一次。
 */
export function newsGroupStyle(read: TokenReader, background: string): Omit<TimescaleGroupStyle, 'tooltip'> {
  return {
    color: read.color('--ink-100', '#eef2f8'),
    textColor: background,
    edge: read.color('--series-other', '#7a8190'),
    size: read.px('--space-4', 16),
    font: read.px('--text-data-size', 12),
    pad: read.px('--space-hair', 2),
    air: read.px('--space-hair', 2),
  }
}
