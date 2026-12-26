// SPDX-License-Identifier: AGPL-3.0-only
import { cnThemeRows, themesOfReasons } from '@katanaview/market/cn-themes'
import type { DatasetCell, DatasetRow } from '@katanaview/market/wire/dataset'
import type { Problem } from '../i18n/problem'

// 「某只股票算不算选中的题材」只在这里判（#3124，规则见 docs/architecture/ashare-board/rules.md）：题材条、每一格、股票栏的「同题材」都用它的名单。
// 腾讯板块里有同名的：它的成分，加上涨停原因写了这个名字的票，两边各几只都记着。没有同名的（或成分没取到）只按涨停原因、行业、新浪板块依次认，
// 第一个认得出的说了算；这几步里前一步没取到就停在认不出，不拿后一步顶。

/** 一张表现在取得怎么样。 */
export type Source =
  | { status: 'loading' }
  /** absent：上游答了，说没有这一项（新浪没有这个名字的板块），不是没取到。 */
  | { status: 'failed'; reason: Problem | string; absent?: boolean }
  /** incomplete：上游写的哪里不全（英文，「466 of 469 constituents」）。 */
  | { status: 'ready'; rows: readonly DatasetRow[]; incomplete?: string }

/** 上游说这张表缺几只票；没说、说的是别的，都是 0。 */
export function missingIn(source: Source): number {
  const note = source.status === 'ready' ? (source.incomplete ?? '') : ''
  return [...note.matchAll(/(\d+) of (\d+) (?:stocks|constituents)/g)].reduce(
    (sum, [, got, total]) => sum + Number(total) - Number(got),
    0,
  )
}

/** 看的那一天的几张表。涨跌幅是原样的百分数（没经过 query 的换算）。 */
export type ThemeDay = {
  /** 那天的涨停原因（cn.limitUpReasons）。 */
  today: Source
  /** 前一个交易日的涨停原因。 */
  previous: Source
  /** 那天的四张池：涨停、炸板、跌停、昨日涨停。 */
  pools: readonly Source[]
  /** 那天腾讯的板块行情（概念、行业各一张）；是别的日子的由宿主换成没取到。 */
  boards?: readonly Source[]
}

/** 名单按什么认的：tencent 是腾讯板块的成分加涨停原因；today / previous 都是涨停原因，previous 是那天没有这个题材、只在前一个交易日的原因里有；board 是新浪板块。 */
export type ThemeBasis = 'tencent' | 'today' | 'previous' | 'industry' | 'board'

export type ThemeFocus =
  | { status: 'none' }
  | { status: 'loading'; name: string }
  /** 认不出：什么都不变暗。reason 没有就是几个来源里都没有这个名字。 */
  | { status: 'unknown'; name: string; reason?: Problem | string }
  | {
      status: 'ready'
      name: string
      basis: ThemeBasis
      members: ReadonlySet<string>
      /** 涨停原因写了这个题材的（basis 是 tencent 时）：不在里面的只靠成分认出来，不在成分里的只靠涨停原因。 */
      named?: ReadonlySet<string>
      /** 腾讯板块的成分几只（basis 是 tencent 时）。 */
      listed?: number
      /** 上游说成分还缺几只没给。 */
      missing?: number
      /** 腾讯的板块或成分没取到，只按别的认的：没取到的原因。没有同名的板块不算。 */
      lost?: Problem | string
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

/** 腾讯没有同名的、涨停原因和行业里也没有，要去问新浪板块的成分表：宿主据此决定取不取。 */
export function needsBoard(name: string, day: ThemeDay, tencent: Source): boolean {
  if (name === '' || tencent.status === 'loading') return false
  return (tencent.status === 'failed' || tencent.rows.length === 0) && fromDay(name, day) === null
}

const symbolsOf = (rows: readonly DatasetRow[]): Set<string> =>
  new Set(rows.map((row) => textOf(row.symbol)).filter((symbol) => symbol !== ''))

/** 涨停原因、行业这两步的结论；null 是两步都取到了、都没有这个名字。 */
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

/**
 * 选中的题材现在对应哪些票。name 是空串就是没选。tencent 是腾讯同名板块的成分（没有同名的是 absent），board 是新浪板块的成分表，
 * 只在别的都没有这个名字时才看。
 */
export function resolveTheme(name: string, day: ThemeDay, tencent: Source, board: Source): ThemeFocus {
  if (name === '') return { status: 'none' }
  if (tencent.status === 'loading') return { status: 'loading', name }
  if (tencent.status === 'ready' && tencent.rows.length > 0) return withReasons(name, day, tencent)
  const found = fromOthers(name, day, board)
  if (tencent.status !== 'failed' || tencent.absent || found.status === 'none') return found
  return found.status === 'ready'
    ? { ...found, lost: tencent.reason }
    : { ...found, ...(found.status === 'unknown' ? { reason: found.reason ?? tencent.reason } : {}) }
}

/** 腾讯板块的成分，加上涨停原因写了这个名字的。涨停原因没取到时只用成分，写明缺它。 */
function withReasons(
  name: string,
  { today, previous }: ThemeDay,
  tencent: Extract<Source, { status: 'ready' }>,
): ThemeFocus {
  if (today.status === 'loading' || previous.status === 'loading') return { status: 'loading', name }
  const themes = themesBySymbol(
    today.status === 'ready' ? today.rows : [],
    previous.status === 'ready' ? previous.rows : [],
  )
  const listed = symbolsOf(tencent.rows)
  const missing = missingIn(tencent)
  const named = withTheme(themes, name)
  const partial = [today, previous].find((source) => source.status === 'failed')
  return {
    status: 'ready',
    name,
    basis: 'tencent',
    members: new Set([...listed, ...named]),
    named,
    listed: listed.size,
    ...(missing > 0 ? { missing } : {}),
    ...(partial?.status === 'failed' ? { partial: partial.reason } : {}),
  }
}

function fromOthers(name: string, day: ThemeDay, board: Source): ThemeFocus {
  const found = fromDay(name, day)
  if (found) return found
  if (board.status === 'loading') return { status: 'loading', name }
  if (board.status === 'failed') return { status: 'unknown', name, ...(board.absent ? {} : { reason: board.reason }) }
  const members = symbolsOf(board.rows)
  return members.size > 0 ? { status: 'ready', name, basis: 'board', members } : { status: 'unknown', name }
}

/**
 * 表里的一行跟选中的题材有没有关系：有代码的看名单；快讯没有代码，看它的题材（subjects）、关联股票（symbols）、标题与正文里有没有这个名字。
 * null 是说不上（合计、指数这类行），不变暗。
 */
export function relatedRow(row: Readonly<Record<string, unknown>>, name: string, members: ReadonlySet<string>) {
  const read = (key: string) => (typeof row[key] === 'string' ? row[key] : '')
  if (read('symbol')) return members.has(read('symbol'))
  if (!('subjects' in row) && !('symbols' in row)) return null
  const list = (key: string) => read(key).split(',')
  return (
    list('subjects').some((subject) => sameTheme(subject, name)) ||
    list('symbols').some((symbol) => members.has(symbol)) ||
    `${read('title')} ${read('summary')}`.includes(name)
  )
}

export type ThemeChip = {
  name: string
  /** 涨停几只（previous 为真时是前一个交易日的）。 */
  count: number
  /** 涨跌（百分数）：腾讯有同名板块的是板块的；没有的是这几只涨停票的平均，有一只没取到就是 null。 */
  change: number | null
  /** 平均用了几只，跟 count 一样多；0 是板块自己的涨跌（或者没有数）。 */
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

/** 腾讯同名板块那天的涨跌（百分数）；没有同名的是 undefined。 */
function boardChange(name: string, boards: readonly Source[]): number | undefined {
  for (const board of boards) {
    const row = board.status === 'ready' ? board.rows.find((item) => sameTheme(textOf(item.name), name)) : undefined
    const change = numberOf(row?.changePercent)
    if (change !== null) return change
  }
  return undefined
}

/**
 * 题材条的内容：按涨停只数从高到低；同数的有板块涨跌的在前，再按涨跌、名字。涨停只数跟「题材热点」同一个算法（cnThemeRows）。
 * 涨跌先用腾讯同名板块的；没有同名的才用涨停票的平均，跟板块涨跌不是一回事，显示时要写明是几只的平均。
 * 平均、「几只」、徽标数的是同一批：这个题材的涨停票，一只不多一只不少。昨天涨停、今天没封住的不混进来，有一只没取到涨跌就不给平均。
 * 板块行情还在取时先不给平均，免得数字换一种意思。
 * 那天一只涨停都还没有（盘前）时列前一个交易日的，previous 为真。
 */
export function themeChips(day: ThemeDay): { previous: boolean; chips: ThemeChip[] } {
  if (day.today.status !== 'ready') return { previous: false, chips: [] }
  const before = day.previous.status === 'ready' ? day.previous.rows : []
  const previous = day.today.rows.length === 0
  const boards = day.boards ?? []
  const waiting = boards.some((board) => board.status === 'loading')
  const counted = previous ? before : day.today.rows
  const changes = changesOf(day.pools, day.today.rows)
  const known = new Map<string, number[]>()
  for (const row of counted) {
    const change = changes.get(textOf(row.symbol))
    if (change === undefined) continue
    for (const theme of themesOfReasons(row.reasons)) known.set(theme, [...(known.get(theme) ?? []), change])
  }
  const chips = cnThemeRows(counted).map((row): ThemeChip => {
    const name = textOf(row.theme)
    const board = boardChange(name, boards)
    const count = numberOf(row.count) ?? 0
    if (board !== undefined) return { name, count, change: board, priced: 0 }
    const values = known.get(name) ?? []
    if (waiting || values.length !== count || count === 0) return { name, count, change: null, priced: 0 }
    return { name, count, change: values.reduce((sum, value) => sum + value, 0) / count, priced: count }
  })
  chips.sort(
    (a, b) =>
      b.count - a.count ||
      Number(a.priced > 0) - Number(b.priced > 0) ||
      (b.change ?? -Infinity) - (a.change ?? -Infinity) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  )
  return { previous, chips }
}
