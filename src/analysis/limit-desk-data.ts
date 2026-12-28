// SPDX-License-Identifier: AGPL-3.0-only
import { streakOfLabel } from '@katanaview/market/cn-themes'
import type { DatasetCell, DatasetRow } from '@katanaview/market/wire/dataset'

// 题材涨停首屏的画法数据：两池合成首屏的票、按题材归卡、同题材同色、搜索、涨停瀑布图的分段。只排列与归并现成的池子行，不算新指标；
// 预测成交在 data-engine（ashare/turnover.rs）。口径见 docs/user/ashare-metrics.md「题材涨停」。

const MINUTE = 60_000
const BEIJING = 8 * 3_600_000

const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null
const textOf = (cell: DatasetCell | undefined): string => (typeof cell === 'string' ? cell.trim() : '')
/** 按码点比，不用 localeCompare：顺序不随运行环境的区域设置变（同 cn-themes.ts）。 */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

// ---- 题材归类 ----

/** 「其他」题材的键：涨停原因是空的票归这里。界面写「其他」（翻译在界面层），数据里只放空串，不放中文。 */
export const OTHER_THEME = ''

/** 一只票归哪个题材：涨停原因按「+」拆开取第一段（trim）；空的归「其他」（OTHER_THEME）。 */
export function firstTheme(reasons: DatasetCell | undefined): string {
  return (
    textOf(reasons)
      .split('+')
      .map((part) => part.trim())
      .find((part) => part !== '') ?? OTHER_THEME
  )
}

/** 首屏里的一只票：封住的（涨停池）或炸板的（炸板池）。时刻是毫秒 epoch，取不到是 null。 */
export type DeskStock = {
  symbol: string
  name: string
  /** 归的题材（firstTheme），「其他」是 OTHER_THEME。 */
  theme: string
  /** 涨停原因原文（同花顺）；没有是 null。 */
  reason: string | null
  /** 连板数，至少 1。 */
  streak: number
  firstSealedAt: number | null
  lastSealedAt: number | null
  /** 开板次数；取不到是 null。 */
  breaks: number | null
  sealAmount: number | null
  changePercent: number | null
  status: 'sealed' | 'broken'
}

export type DeskInput = {
  limitUp: readonly DatasetRow[]
  broken?: readonly DatasetRow[]
  reasons?: readonly DatasetRow[]
  prevLimitUp?: readonly DatasetRow[]
}

/**
 * 两池合成首屏的票：封住的取涨停池，炸板的取炸板池，涨停原因按代码从同花顺的表补（两家口径不同，不合并行，只借原因）。
 * 连板数：涨停池的 streak；没有就看同花顺的 streakLabel；再没有看昨日涨停池（昨天 n 板今天封住是 n + 1）；都没有算 1（它在涨停池里，至少一板）。
 * 首封、末封：涨停池的；没有用同花顺的。同一个代码只留第一行（防上游重复）。
 */
export function limitDeskStocks(input: DeskInput): DeskStock[] {
  const reasonOf = new Map<string, DatasetRow>()
  for (const row of input.reasons ?? []) {
    const symbol = textOf(row.symbol)
    if (symbol && !reasonOf.has(symbol)) reasonOf.set(symbol, row)
  }
  const prevStreak = new Map<string, number>()
  for (const row of input.prevLimitUp ?? []) {
    const value = numberOf(row.prevStreak)
    if (value !== null) prevStreak.set(textOf(row.symbol), value)
  }
  const seen = new Set<string>()
  const out: DeskStock[] = []
  const add = (row: DatasetRow, status: DeskStock['status']) => {
    const symbol = textOf(row.symbol)
    if (!symbol || seen.has(symbol)) return
    seen.add(symbol)
    const why = reasonOf.get(symbol)
    const reason = textOf(why?.reasons)
    const own = numberOf(row.streak)
    const streak =
      status === 'broken'
        ? (prevStreak.get(symbol) ?? 0) + 1
        : own !== null && own >= 1
          ? own
          : why && textOf(why.streakLabel)
            ? streakOfLabel(why.streakLabel)
            : (prevStreak.get(symbol) ?? 0) + 1
    out.push({
      symbol,
      name: textOf(row.name) || symbol,
      theme: firstTheme(why?.reasons),
      reason: reason || null,
      streak,
      firstSealedAt: numberOf(row.firstSealedAt) ?? numberOf(why?.firstSealedAt),
      lastSealedAt: status === 'broken' ? null : (numberOf(row.lastSealedAt) ?? numberOf(why?.lastSealedAt)),
      breaks: numberOf(row.breaks) ?? numberOf(why?.opens),
      sealAmount: status === 'broken' ? null : (numberOf(row.sealAmount) ?? numberOf(why?.sealAmount)),
      changePercent: numberOf(row.changePercent),
      status,
    })
  }
  for (const row of input.limitUp) add(row, 'sealed')
  for (const row of input.broken ?? []) add(row, 'broken')
  return out
}

// ---- 题材卡 ----

/** 催化最多几个字（按字素数，超出截断加「…」）。依据：#2739 实现决定第 2 条（40 字）。 */
export const CATALYST_MAX = 40
/** 同题材同色最多几色，其余灰。依据：#2739 实现决定第 3 条（8 色）。 */
export const THEME_COLORS = 8

export type ThemeSort = 'count' | 'streak' | 'time'

export type LimitThemeCard = {
  theme: string
  /** 涨停家数（封住的）。 */
  count: number
  /** 最高板。 */
  highest: number
  /** 首板数：连板数是 1 的。 */
  firstBoards: number
  /** 炸板数：炸板池里归这个题材的。 */
  brokenCount: number
  /** 催化：龙头（连板最高，并列取最早封板）的涨停原因；短句截到 CATALYST_MAX，全文另给。没有原因是 null。 */
  catalyst: { text: string; full: string; symbol: string } | null
  /** 题材里最早的首封时刻；都没有是 null。 */
  firstSealedAt: number | null
  /** 封住的成员，按首封升序（没有时刻的排最后，再按代码）。 */
  members: DeskStock[]
}

const SEGMENTER = new Intl.Segmenter('zh', { granularity: 'grapheme' })
/** 一段字拆成字（按字素，表情与组合字不拆开）。 */
export const charsOf = (text: string): string[] => Array.from(SEGMENTER.segment(text), (part) => part.segment)

/** 截到 max 个字（字素），超出补「…」（算在 max 里）。 */
export function clipText(text: string, max = CATALYST_MAX): string {
  const points = charsOf(text)
  return points.length <= max ? text : `${points.slice(0, max - 1).join('')}…`
}

const sealedKey = (stock: DeskStock) => stock.firstSealedAt ?? Number.POSITIVE_INFINITY
const byFirstSeal = (a: DeskStock, b: DeskStock) => sealedKey(a) - sealedKey(b) || compareText(a.symbol, b.symbol)
const byLeader = (a: DeskStock, b: DeskStock) => b.streak - a.streak || byFirstSeal(a, b)

/**
 * 题材卡：封住的票按题材归并成卡，炸板的只计进同题材的炸板数（没有封住成员的题材不成卡）。排序三种：
 * - count（默认）：涨停家数多的在前，并列按最高板、再按最早封板、再按题材名；
 * - streak（连板优先）：最高板高的在前，并列按家数、最早封板、题材名；
 * - time（时间优先）：题材内最早封板早的在前，并列按家数、题材名。
 * 「其他」不是题材，三种排序都放最后。
 */
export function limitThemeCards(stocks: readonly DeskStock[], sort: ThemeSort = 'count'): LimitThemeCard[] {
  const sealed = new Map<string, DeskStock[]>()
  const brokenBy = new Map<string, number>()
  for (const stock of stocks)
    if (stock.status === 'sealed') sealed.set(stock.theme, [...(sealed.get(stock.theme) ?? []), stock])
    else brokenBy.set(stock.theme, (brokenBy.get(stock.theme) ?? 0) + 1)
  const cards = [...sealed].map(([theme, list]): LimitThemeCard => {
    const members = [...list].sort(byFirstSeal)
    const leader = [...list].sort(byLeader)[0]!
    const times = members.map((stock) => stock.firstSealedAt).filter((time) => time !== null)
    return {
      theme,
      count: members.length,
      highest: Math.max(...members.map((stock) => stock.streak)),
      firstBoards: members.filter((stock) => stock.streak === 1).length,
      brokenCount: brokenBy.get(theme) ?? 0,
      catalyst: leader.reason ? { text: clipText(leader.reason), full: leader.reason, symbol: leader.symbol } : null,
      firstSealedAt: times.length > 0 ? Math.min(...times) : null,
      members,
    }
  })
  const early = (card: LimitThemeCard) => card.firstSealedAt ?? Number.POSITIVE_INFINITY
  const order: Record<ThemeSort, (a: LimitThemeCard, b: LimitThemeCard) => number> = {
    count: (a, b) => b.count - a.count || b.highest - a.highest || early(a) - early(b) || compareText(a.theme, b.theme),
    streak: (a, b) =>
      b.highest - a.highest || b.count - a.count || early(a) - early(b) || compareText(a.theme, b.theme),
    time: (a, b) => early(a) - early(b) || b.count - a.count || compareText(a.theme, b.theme),
  }
  const other = (card: LimitThemeCard) => (card.theme === OTHER_THEME ? 1 : 0)
  return cards.sort((a, b) => other(a) - other(b) || order[sort](a, b))
}

/**
 * 同题材同色：按默认排序（涨停家数）的前 THEME_COLORS 个题材各占一色（0 起的色号），其余与「其他」不在表里（灰）。
 * 色号只看默认排序，换排序、搜索时颜色不跳。
 */
export function themeColors(stocks: readonly DeskStock[]): ReadonlyMap<string, number> {
  return new Map(
    limitThemeCards(stocks, 'count')
      .filter((card) => card.theme !== OTHER_THEME)
      .slice(0, THEME_COLORS)
      .map((card, index) => [card.theme, index]),
  )
}

/** 搜索：名称、代码（带不带交易所后缀都行）、题材、涨停原因里含这段字（不分大小写）。空串全留。 */
export function matchesDesk(stock: DeskStock, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle === '') return true
  return [stock.name, stock.symbol, stock.theme, stock.reason ?? ''].some((text) => text.toLowerCase().includes(needle))
}

// ---- 涨停瀑布图 ----

/** 北京时间那一刻是一天里的第几分钟（带秒的小数）。 */
const minuteOfDay = (time: number) => {
  const local = new Date(time + BEIJING)
  return local.getUTCHours() * 60 + local.getUTCMinutes() + local.getUTCSeconds() / 60
}

/** 瀑布图横轴：09:25–11:30 接 13:00–15:00，午休折叠不占宽（复盘吧涨停时间线也从集合竞价 09:25 起）。共 245 分钟。 */
const AXIS: readonly (readonly [number, number])[] = [
  [9 * 60 + 25, 11 * 60 + 30],
  [13 * 60, 15 * 60],
]
export const DESK_AXIS_MINUTES = AXIS.reduce((sum, [from, to]) => sum + to - from, 0)

/** 时刻在横轴上的位置（0 到 1）：午休里的贴到 11:30，早于 09:25 贴到 0，晚于 15:00 贴到 1。 */
export function deskAxisPosition(time: number): number {
  const minute = minuteOfDay(time)
  let before = 0
  for (const [from, to] of AXIS) {
    if (minute < from) return before / DESK_AXIS_MINUTES
    if (minute <= to) return (before + minute - from) / DESK_AXIS_MINUTES
    before += to - from
  }
  return 1
}

/** 那一天北京时间 15:00 的毫秒 epoch（time 落在的那一天）。 */
export function closeOfDay(time: number): number {
  const day = Math.floor((time + BEIJING) / 86_400_000) * 86_400_000 - BEIJING
  return day + 15 * 60 * MINUTE
}

/**
 * 瀑布的一段：sealed 是封住的实段；reopened 是「开过板又回封」的那一段——上游只给首封、末封与开板次数，不给每次开板的时刻，
 * 所以首封到末封之间画成断续（开过 breaks 次，具体在哪几分钟不知道），不编开板时刻。
 */
export type WaterfallSegment = { from: number; to: number; kind: 'sealed' | 'reopened' }

export type WaterfallBar = {
  stock: DeskStock
  segments: WaterfallSegment[]
  /** 炸板未回封：条在首封处断开，后面不画（最后一次开板的时刻上游不给）。 */
  open: boolean
}

/**
 * 瀑布图：每只票一根条，从首封画到收盘（盘中、回放画到 asOf）。
 * - 没开过板：首封 → 结束，一段实的；
 * - 开过板又回封（涨停池，breaks > 0）：首封 → 末封断续、末封 → 结束实的；末封取不到或不晚于首封时整根断续；
 * - 炸板（炸板池）：只有首封那一点，open = true。
 * 纵向按首封升序（并列按代码）。取不到首封时刻的不画条，进 untimed（界面列在图下「时点未提供」）。
 */
export function limitWaterfall(
  stocks: readonly DeskStock[],
  asOf: number | null,
): { bars: WaterfallBar[]; untimed: DeskStock[] } {
  const bars: WaterfallBar[] = []
  const untimed: DeskStock[] = []
  for (const stock of [...stocks].sort(byFirstSeal)) {
    const first = stock.firstSealedAt
    if (first === null) {
      untimed.push(stock)
      continue
    }
    if (stock.status === 'broken') {
      bars.push({ stock, segments: [], open: true })
      continue
    }
    const end = Math.max(first, Math.min(asOf ?? Number.POSITIVE_INFINITY, closeOfDay(first)))
    const last = stock.lastSealedAt
    const reopened = (stock.breaks ?? 0) > 0
    const segments: WaterfallSegment[] = !reopened
      ? [{ from: first, to: end, kind: 'sealed' }]
      : last !== null && last > first && last < end
        ? [
            { from: first, to: last, kind: 'reopened' },
            { from: last, to: end, kind: 'sealed' },
          ]
        : [{ from: first, to: end, kind: 'reopened' }]
    bars.push({ stock, segments, open: false })
  }
  return { bars, untimed }
}
