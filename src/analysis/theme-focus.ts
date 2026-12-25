// SPDX-License-Identifier: AGPL-3.0-only
import { cnThemeRows, themesOfReasons } from '@katanaview/market/cn-themes'
import type { DatasetCell, DatasetRow } from '@katanaview/market/wire/dataset'
import type { Problem } from '../i18n/problem'

// 「某只股票算不算选中的题材」只在这里判（#3124，规则见 docs/architecture/ashare-board/rules.md）：题材条、每一格、股票栏的「同题材」都用它的名单。
// 三个来源按固定次序认名字，第一个认得出的说了算，不合并；前一步没取到就停在认不出，不拿后一步顶。

/** 一张表现在取得怎么样。 */
export type Source =
  | { status: 'loading' }
  /** absent：上游答了，说没有这一项（新浪没有这个名字的板块），不是没取到。 */
  | { status: 'failed'; reason: Problem | string; absent?: boolean }
  | { status: 'ready'; rows: readonly DatasetRow[] }

/** 看的那一天的几张表。涨跌幅是原样的百分数（没经过 query 的换算）。 */
export type ThemeDay = {
  /** 那天的涨停原因（cn.limitUpReasons）。 */
  today: Source
  /** 前一个交易日的涨停原因。 */
  previous: Source
  /** 那天的四张池：涨停、炸板、跌停、昨日涨停。 */
  pools: readonly Source[]
}

/** 名单按什么认的：today / previous 都是涨停原因，previous 是那天没有这个题材、只在前一个交易日的原因里有。 */
export type ThemeBasis = 'today' | 'previous' | 'industry' | 'board'

export type ThemeFocus =
  | { status: 'none' }
  | { status: 'loading'; name: string }
  /** 认不出：什么都不筛。reason 没有就是几个来源里都没有这个名字。 */
  | { status: 'unknown'; name: string; reason?: Problem | string }
  | {
      status: 'ready'
      name: string
      basis: ThemeBasis
      members: ReadonlySet<string>
      /** 前一个交易日的涨停原因没取到：昨天涨停过的票认不出。 */
      partial?: Problem | string
    }

const textOf = (cell: DatasetCell | undefined): string => (typeof cell === 'string' ? cell : '')
const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null

/** 去掉行业名末尾的级别记号（「贸易Ⅱ」）。 */
const bare = (name: string): string => name.trim().replace(/[ⅠⅡⅢ]$/u, '')
/** 上游的股票池把行业截成四个字（「计算机设备」写成「计算机设」），所以只比前四个字。 */
const INDUSTRY_CHARS = 4

/** 一行一个题材的表里，这一行是不是选中的那个：同一个网站里名字写法一致，只多一个级别记号。 */
export const sameTheme = (a: string, b: string): boolean => bare(a) !== '' && bare(a) === bare(b)

/** 每只票带的题材：那天涨停的只看那天的原因，那天没涨停的看前一个交易日的。 */
export function themesBySymbol(
  today: readonly DatasetRow[],
  previous: readonly DatasetRow[],
): ReadonlyMap<string, readonly string[]> {
  const out = new Map<string, readonly string[]>()
  for (const row of [...previous, ...today]) {
    const symbol = textOf(row.symbol)
    if (symbol) out.set(symbol, themesOfReasons(row.reasons))
  }
  return out
}

const withTheme = (themes: ReadonlyMap<string, readonly string[]>, name: string): Set<string> =>
  new Set([...themes].filter(([, list]) => list.includes(name)).map(([symbol]) => symbol))

/** 前两步都没有这个名字、要去问新浪板块的成分表：宿主据此决定取不取第三步。 */
export function needsBoard(name: string, day: ThemeDay): boolean {
  return name !== '' && fromDay(name, day) === null
}

/** 前两步的结论；null 是两步都取到了、都没有这个名字。 */
function fromDay(name: string, { today, previous, pools }: ThemeDay): ThemeFocus | null {
  if (today.status === 'loading') return { status: 'loading', name }
  if (today.status === 'failed') return { status: 'unknown', name, reason: today.reason }
  const onDay = today.rows.some((row) => themesOfReasons(row.reasons).includes(name))
  if (previous.status === 'loading') return { status: 'loading', name }
  if (previous.status === 'failed') {
    if (!onDay) return { status: 'unknown', name, reason: previous.reason }
    const members = withTheme(themesBySymbol(today.rows, []), name)
    return { status: 'ready', name, basis: 'today', members, partial: previous.reason }
  }
  const members = withTheme(themesBySymbol(today.rows, previous.rows), name)
  if (members.size > 0) return { status: 'ready', name, basis: onDay ? 'today' : 'previous', members }
  if (pools.some((pool) => pool.status === 'loading')) return { status: 'loading', name }
  const failed = pools.find((pool) => pool.status === 'failed')
  if (failed) return { status: 'unknown', name, reason: failed.reason }
  const want = bare(name).slice(0, INDUSTRY_CHARS)
  const industry = new Set<string>()
  for (const pool of pools) {
    if (pool.status !== 'ready') continue
    for (const row of pool.rows) {
      const own = bare(textOf(row.industry)).slice(0, INDUSTRY_CHARS)
      if (own !== '' && own === want) industry.add(textOf(row.symbol))
    }
  }
  return industry.size > 0 ? { status: 'ready', name, basis: 'industry', members: industry } : null
}

/** 选中的题材现在对应哪些票。name 是空串就是没选；board 是新浪板块的成分表，只在前两步都没有这个名字时才看。 */
export function resolveTheme(name: string, day: ThemeDay, board: Source): ThemeFocus {
  if (name === '') return { status: 'none' }
  const found = fromDay(name, day)
  if (found) return found
  if (board.status === 'loading') return { status: 'loading', name }
  if (board.status === 'failed') return { status: 'unknown', name, ...(board.absent ? {} : { reason: board.reason }) }
  const members = new Set(board.rows.map((row) => textOf(row.symbol)).filter((symbol) => symbol !== ''))
  return members.size > 0 ? { status: 'ready', name, basis: 'board', members } : { status: 'unknown', name }
}

export type ThemeChip = {
  name: string
  /** 涨停几只（previous 为真时是前一个交易日的）。 */
  count: number
  /** 名单里取得到涨跌幅的票今天平均涨多少（百分数）；一只都没有是 null。 */
  change: number | null
  /** 平均用了几只。 */
  priced: number
}

/** 四张池里每只票那天的涨跌幅（百分数）。同一只票在几张池里是同一个数，取先看到的。 */
export function changesOf(pools: readonly Source[], today: readonly DatasetRow[] = []): ReadonlyMap<string, number> {
  const out = new Map<string, number>()
  for (const rows of [today, ...pools.map((pool) => (pool.status === 'ready' ? pool.rows : []))])
    for (const row of rows) {
      const change = numberOf(row.changePercent)
      const symbol = textOf(row.symbol)
      if (symbol && change !== null && !out.has(symbol)) out.set(symbol, change)
    }
  return out
}

/**
 * 题材条的内容：按涨停只数、再按涨幅从高到低，同数的按名字。涨停只数跟「题材热点」同一个算法（cnThemeRows）；
 * 涨幅是名单里的票那天的平均，名单照上面的规则认，昨天涨停、今天没封住的也算在内，不然每个题材都是 +10%。
 * 那天一只涨停都还没有（盘前）时列前一个交易日的，previous 为真。
 */
export function themeChips(day: ThemeDay): { previous: boolean; chips: ThemeChip[] } {
  if (day.today.status !== 'ready') return { previous: false, chips: [] }
  const before = day.previous.status === 'ready' ? day.previous.rows : []
  const previous = day.today.rows.length === 0
  const bySymbol = themesBySymbol(day.today.rows, before)
  const changes = changesOf(day.pools, day.today.rows)
  const known = new Map<string, number[]>()
  for (const [symbol, themes] of bySymbol) {
    const change = changes.get(symbol)
    if (change === undefined) continue
    for (const theme of themes) known.set(theme, [...(known.get(theme) ?? []), change])
  }
  const chips = cnThemeRows(previous ? before : day.today.rows).map((row): ThemeChip => {
    const name = textOf(row.theme)
    const values = known.get(name) ?? []
    return {
      name,
      count: numberOf(row.count) ?? 0,
      change: values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
      priced: values.length,
    }
  })
  chips.sort(
    (a, b) =>
      b.count - a.count ||
      (b.change ?? -Infinity) - (a.change ?? -Infinity) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  )
  return { previous, chips }
}
