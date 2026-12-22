// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import { t } from '@lingui/core/macro'
import type { NewsItem, NewsTag } from '@katana-ui/react/blocks'
import { directionLabel, safeNewsUrl, type NewsRow } from '../kit/news/news-data'

// 新闻面板的纯逻辑（#2189 第 4 节）：筛选条件到服务参数、行的合并、缺口判断、数据行到 KatanaUI NewsItem。

/** 最多攒多少行：验收的「1 万条」就是测过的量，再多没测（#2189 第 4 节）。 */
export const NEWS_MAX_ROWS = 10_000
/** 补缺口最多翻几页：一分钟新进 2000 组以上是采集停摆后才有的情况（#2273 走查的量级），10 页 × 200 = 2000 行（#2189 第 4 节）。 */
export const GAP_MAX_PAGES = 10
/** 默认分类：「finance」（内置源）与「财经」（预置源与用户源）两个都选，统一之前两个都带（#2273 第 5 条）。 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 服务里分类的取值（数据标识），不是界面文案
export const DEFAULT_CATEGORIES: readonly string[] = ['finance', '财经']
/** 实时行情最多订阅几个标的：一屏 ≥ 30 行，与热门榜的 LIVE_ROWS 同一个数（watchlist/use-hot-data.ts）。 */
export const LIVE_SYMBOLS = 30

export type NewsFilters = {
  categories: readonly string[]
  sources: readonly string[]
  impact: readonly string[]
  direction: readonly string[]
  themes: readonly string[]
  symbols: readonly string[]
  query: string
  /** 打开后 symbol 筛选跟着联动组的品种走。 */
  follow: boolean
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** 面板设置读成筛选条件（设置存什么见 spec.tsx）。 */
export function filtersOf(settings: Readonly<Record<string, unknown>>): NewsFilters {
  return {
    categories: strings(settings.categories),
    sources: strings(settings.sources),
    impact: strings(settings.impact),
    direction: strings(settings.direction),
    themes: strings(settings.themes),
    symbols: strings(settings.symbols),
    query: typeof settings.query === 'string' ? settings.query : '',
    follow: settings.follow === true,
  }
}

/**
 * 筛选条件交给服务的参数：全部由服务筛，前端不在已载入的行上再筛一遍（#2189 第 4 节）。空的不传；
 * 跟随品种时 symbol 取联动组的品种（没有品种就不加这一条，不假装筛过）。
 */
export function feedParamsOf(filters: NewsFilters, linked: string | null): Record<string, string> {
  const params: Record<string, string> = {}
  const put = (key: string, values: readonly string[]) => {
    if (values.length > 0) params[key] = values.join(',')
  }
  put('category', filters.categories)
  put('source', filters.sources)
  put('impact', filters.impact)
  put('direction', filters.direction)
  put('theme', filters.themes)
  put('symbol', filters.follow ? (linked === null ? [] : [linked]) : filters.symbols)
  const query = filters.query.trim()
  if (query !== '') params.q = query
  return params
}

/**
 * 关键词的上限：整串最长、最多几个词、每个词最长。以运行器为准（runner/client.mjs 的 ITEM_LENGTH_MAX、KEYWORDS_MAX、KEYWORD_LENGTH_MAX），
 * 它们又取自新闻服务的 MAX_ITEM_LENGTH、MAX_KEYWORDS、MAX_KEYWORD_LENGTH（server/feed/params.ts，eba18ff，2026-11-27 读，都标着待定）；
 * news-copy.test.ts 核对两边的数一样。超了运行器会拒掉整个请求，面板变成「新闻取不到」，所以输入框这边先挡。
 */
export const KEYWORD_LIMITS = { total: 100, words: 5, word: 64 } as const

/** 关键词超了哪一条上限；没超是 null。 */
export function keywordProblem(query: string): 'total' | 'words' | 'word' | null {
  const trimmed = query.trim()
  if (trimmed.length > KEYWORD_LIMITS.total) return 'total'
  const words = trimmed.split(/\s+/).filter(Boolean)
  if (words.length > KEYWORD_LIMITS.words) return 'words'
  return words.some((word) => word.length > KEYWORD_LIMITS.word) ? 'word' : null
}

/** 新的在前；同一时间按键定序，列表不跳。 */
const byTime = (a: NewsRow, b: NewsRow) => b.time - a.time || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

/** 按 key 合并：同 key 的用新取的那一行（服务可能补了标注），新的 key 加进来，整体按时间排。 */
export function mergeRows(existing: readonly NewsRow[], incoming: readonly NewsRow[]): NewsRow[] {
  const byKey = new Map(existing.map((row) => [row.key, row] as const))
  for (const row of incoming) byKey.set(row.key, row)
  return [...byKey.values()].sort(byTime)
}

/**
 * 重取的第一页和手上的行接得上吗：第一页最旧的一行比手上最新的一行还新、而且第一页里没有一行是手上已有的，
 * 说明中间漏了一段，要顺着游标往下补（#2189 第 4 节「补缺口」）。服务没有更多（more 为假）就是没漏。
 */
export function needsBridge(existing: readonly NewsRow[], page: readonly NewsRow[], more: boolean): boolean {
  if (existing.length === 0 || page.length === 0 || !more) return false
  const newest = existing.reduce((max, row) => Math.max(max, row.time), -Infinity)
  const oldest = page.reduce((min, row) => Math.min(min, row.time), Infinity)
  if (oldest <= newest) return false
  const have = new Set(existing.map((row) => row.key))
  return !page.some((row) => have.has(row.key))
}

/** 列表攒下来的状态（use-news-feed 里和 key、错误一起存）。 */
export type FeedState = {
  rows: NewsRow[]
  cursor: string | null
  more: boolean
  paging: 'idle' | 'loading' | { error: string }
  capped: boolean
  gap: boolean
}

/**
 * 一轮刷新（或首次、重新载入）取到的第一页合进手上的状态：
 * - first 为真（首次载入、点了「重新载入」）：丢掉手上的行，只用这一页，缺口提示跟着清掉；
 * - 否则按 key 合并，游标与 more 属于最旧的那一页、刷新不动它们；
 * - 缺口提示一旦出现就留着，直到重新载入：下一轮刷新接上了最新的一页，中间那段洞也还在（#2189 独立审）；
 * - 攒到 1 万行：切掉最旧的、more 写假，界面底部才会写「已载入 1 万条」，不悄悄丢也不假装还能翻。
 */
export function refreshFeed(
  old: FeedState | null,
  page: { rows: NewsRow[]; cursor: string | null; more: boolean; gap: boolean },
  first: boolean,
): FeedState {
  const keep = old !== null && !first
  const merged = mergeRows(keep ? old.rows : [], page.rows)
  const capped = merged.length >= NEWS_MAX_ROWS
  const tail = keep && old.rows.length > 0
  return {
    rows: capped ? merged.slice(0, NEWS_MAX_ROWS) : merged,
    cursor: tail ? old.cursor : page.cursor,
    more: capped ? false : tail ? old.more : page.more,
    paging: old?.paging ?? 'idle',
    capped: (keep && old.capped) || capped,
    gap: (keep && old.gap) || page.gap,
  }
}

/** 标签：影响类型、方向两枚，中性灰底（不用涨跌红绿：红绿读起来就是价格判断）；没标过写一枚「未标」。 */
export function tagsOf(row: NewsRow): NewsTag[] {
  if (!row.tagged) return [{ label: t`未标`, tone: 'neutral' }]
  const tags: NewsTag[] = []
  if (row.impact !== null) tags.push({ label: row.impact, tone: 'neutral' })
  if (row.direction !== null) tags.push({ label: directionLabel(row.direction), tone: 'neutral' })
  return tags
}

/** 一行数据变成列表的一条。symbols 的 code 是显示用的代码，点它换品种时用 symbolRef 找回完整的品种 id。 */
export function itemOf(row: NewsRow): NewsItem {
  return {
    id: row.key,
    time: row.time,
    channel: row.market ?? '',
    source: row.sourceId || row.source,
    title: row.title,
    ...(row.gist !== null ? { summary: row.gist } : {}),
    ...(row.symbols.length > 0 ? { symbols: row.symbols.map((ref) => ({ code: parseSymbolRef(ref).code })) } : {}),
    ...(safeNewsUrl(row.url) !== null ? { href: safeNewsUrl(row.url)! } : {}),
    ...(row.category !== null ? { category: row.category } : {}),
    tags: tagsOf(row),
    ...(row.sourcesCount > 1 ? { sourcesCount: row.sourcesCount, alsoFrom: row.memberSources } : {}),
  }
}

/** 条目上的显示代码找回品种 id（点标的胶囊换品种）。 */
export const symbolRef = (row: NewsRow, code: string): string | null =>
  row.symbols.find((ref) => parseSymbolRef(ref).code === code) ?? null

/** 复制与导出给的列（全部列，含 gist、themes、memberSources）：不随屏幕上显示的少，显示方式只管怎么画（不变量）。 */
export const EXPORT_COLUMNS = [
  'time',
  'firstSeenAt',
  'timeBasis',
  'seq',
  'groupId',
  'source',
  'sourceId',
  'title',
  'url',
  'sourcesCount',
  'memberSources',
  'category',
  'symbols',
  'tagged',
  'impact',
  'direction',
  'gist',
  'themes',
  'market',
  'tradeDate',
  'session',
  'key',
] as const

/**
 * 标题、要点、题材是第三方的文字：以 = + - @（以及制表、回车）开头的格子在 Excel 里会被当成公式执行，前面加一个 '（OWASP 的 CSV Injection 建议，
 * 2026-11-28 读）。只处理文字格子；数、布尔、时间是我们自己写出来的。
 */
const cell = (value: string | number | boolean | null): string => {
  const raw = value === null ? '' : String(value)
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/** 已载入的全部行写成 CSV（时间写 ISO，列表用「,」连；带逗号的格子加引号）。 */
export function rowsToCsv(rows: readonly NewsRow[]): string {
  const lines = rows.map((row) =>
    EXPORT_COLUMNS.map((column) => {
      switch (column) {
        case 'time':
          return cell(new Date(row.time).toISOString())
        case 'firstSeenAt':
          return cell(row.firstSeenAt === null ? null : new Date(row.firstSeenAt).toISOString())
        case 'memberSources':
        case 'symbols':
          return cell(row[column].join(','))
        case 'themes':
          return cell(row.themes === null ? null : row.themes.join(','))
        default:
          return cell(row[column])
      }
    }).join(','),
  )
  return [EXPORT_COLUMNS.join(','), ...lines].join('\n')
}
