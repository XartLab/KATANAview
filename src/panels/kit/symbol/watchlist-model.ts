// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef, type AssetClass, type ProductType } from '@katanaview/market/catalog'
import { symbolCode } from './symbol-identity'
import {
  limitPrices,
  pricePrecision,
  rulesFor,
  tickSizeOf,
  type Board,
  type InstrumentFlag,
} from '@katanaview/market/rules'
import { type Instrument, type Quote24h } from '@katanaview/market/instruments'
import { FIN_READING_KEYS, type FinReading, type FinReadingKey } from '@katanaview/market/cn-fin-reading'
import { formatCompact, formatPercentChange, formatPrice as formatPriceText } from '@katana-ui/react/quant/format'
import {
  watchlistGroups,
  type Watchlist,
  type WatchlistItem,
  type WatchlistSection,
  type WatchlistSort,
} from './watchlists'

// 自选面板的纯逻辑（照 OpenMarket Watchlist，2026-10-08 读自其用户指南）：一行的数据、筛选、排序、多选与键盘移动、价格闪烁。
// 列表本身（增删改、存哪）在 kit/watchlists.ts，这里只管怎么显示。分组（#468）的显示与拖放落点也在这里。

export const COLUMN_IDS = [
  'symbol',
  'price',
  'delta',
  'change',
  'volume',
  'oi',
  'funding',
  // A 股列（#2168，数据来自 cn.snapshot、cn.limitUp 与行情里的昨收；默认都不显示，列设置里勾）
  'board',
  'turnover',
  'volRatio',
  'mcap',
  'fmcap',
  'limit',
  'limitGap',
  'streak',
  // 列表条目自己带的：加入时间与加入以来涨幅
  'addedAt',
  'sinceAdded',
  // 财务（默认都不显示，算法在市场包 cn-fin-reading.ts）
  ...FIN_READING_KEYS,
  // 图（#2978，默认不显示）：分时小图、日 K 小图；格子里画图，不按它们排序
  'intraday',
  'dailyK',
] as const
export type ColumnId = (typeof COLUMN_IDS)[number]

/** 一行。品种目录里没有的（数据源没连、品种下架）只有代码与交易所，其余是 null，数字显示「—」。 */
export type WatchRow = {
  ref: string
  name?: string
  alternateName?: string
  code: string
  base: string | null
  quote: string | null
  venue: string | null
  product: ProductType | null
  category: AssetClass | null
  precision: number | null
  data: Quote24h | null
  /** 板块与风险标记：品种名后的徽标要用（badgesOf）。 */
  board?: Board
  flags?: readonly InstrumentFlag[]
  /** 合并行（行模式 Aggregated）背后的全部品种；普通行没有。 */
  members?: readonly string[]
  /** 品种类别（基金是 ETF）：板块筛选的「ETF」要它。 */
  kind?: Instrument['kind']
  /** A 股快照与涨停池里这一行的数；没取到是 undefined，cnWhy 说为什么（悬停用）。 */
  cn?: CnFields
  cnWhy?: string
  /** 涨停价、跌停价：行情给了昨收、规则表认得这个品种才有（rules.ts 的 limitPrices）。 */
  limit?: { up: number; down: number }
  /** 加入列表的时刻与那一刻的价（列表条目带的，旧条目没有）。 */
  addedAt?: number
  addedPrice?: number
  /** 财务列的读数：按数据源时钟那天对齐，PE、PB 用这一行的现价；没有时 finWhy 说为什么（不是 A 股股票、取不到、还在取）。 */
  fin?: FinReading
  finWhy?: string
}

/** 这一列是不是财务列。 */
export const isFinColumn = (column: string): column is FinReadingKey =>
  (FIN_READING_KEYS as readonly string[]).includes(column)

/** 「图」一组的列：分时小图、日 K 小图。 */
export const CHART_COLUMNS = ['intraday', 'dailyK'] as const
export type ChartColumn = (typeof CHART_COLUMNS)[number]
export const isChartColumn = (column: string): column is ChartColumn =>
  (CHART_COLUMNS as readonly string[]).includes(column)

/** A 股快照（cn.snapshot）与涨停池（cn.limitUp）里一只票的数；连板数 0 是今天不在涨停池。 */
export type CnFields = {
  turnoverRate: number | null
  volumeRatio: number | null
  marketCap: number | null
  floatMarketCap: number | null
  streak: number | null
}

/** 板块筛选与板块列用的编号：四个板块加 ETF；认不出的（加密、指数……）是 null。 */
export type BoardKey = Board | 'etf'
/** 自选板块筛选的五类（TSP W10）：主板、创业板、科创板、北交所、ETF，菜单照这个顺序。 */
export const BOARD_KEYS: readonly BoardKey[] = ['main', 'chinext', 'star', 'bse', 'etf']
/** 板块筛选的设置值（W10 多选）：'all' 或逗号隔开的几个板块；旧的单个板块照读。认不出的丢掉，空数组是不限。 */
export function parseBoards(value: unknown): BoardKey[] {
  if (typeof value !== 'string' || value === 'all') return []
  const picked = new Set(value.split(','))
  return BOARD_KEYS.filter((key) => picked.has(key))
}
/** 写回设置：一个都不选是 'all'。 */
export const boardsValue = (boards: readonly BoardKey[]): string =>
  boards.length ? BOARD_KEYS.filter((key) => boards.includes(key)).join(',') : 'all'
export const rowBoard = (row: Pick<WatchRow, 'board' | 'kind'>): BoardKey | null =>
  row.board ?? (row.kind === 'fund' ? 'etf' : null)

/**
 * 涨停价、跌停价：行情带了交易所口径的（Quote24h.limitUp / limitDown）就用它，null 是交易所说不设涨跌幅；
 * 没带的，行情有昨收、规则表认得它时按规则表算（at 是此刻，毫秒，新股前几天不设涨跌幅要按日子判，要目录给上市日期）。
 */
export function limitOf(
  instrument: Instrument | undefined,
  data: Quote24h | null,
  at: number,
): { up: number; down: number } | undefined {
  if (data?.limitUp !== undefined || data?.limitDown !== undefined)
    return typeof data.limitUp === 'number' && typeof data.limitDown === 'number'
      ? { up: data.limitUp, down: data.limitDown }
      : undefined
  if (!instrument || data?.prevClose === undefined) return undefined
  const rules = rulesFor(instrument, at)
  if (!rules) return undefined
  return limitPrices(rules, data.prevClose, tickSizeOf(instrument, at)) ?? undefined
}

export function watchRow(
  ref: string,
  instrument: Instrument | undefined,
  data: Quote24h | null,
  at?: number,
): WatchRow {
  const parsed = parseSymbolRef(ref)
  const limit = at === undefined ? undefined : limitOf(instrument, data, at)
  return {
    ref,
    code: symbolCode(ref),
    name: instrument?.name,
    alternateName: instrument?.alternateName,
    base: instrument?.base ?? null,
    quote: instrument?.quote ?? null,
    venue: instrument?.venue ?? parsed.venue?.id ?? null,
    product: instrument?.product ?? null,
    category: instrument?.category ?? null,
    precision: instrument ? pricePrecision(instrument, at) : null,
    data,
    board: instrument?.board,
    flags: instrument?.flags,
    ...(instrument?.kind ? { kind: instrument.kind } : {}),
    ...(limit ? { limit } : {}),
  }
}

/** 把列表条目带的加入时间与价放进行里。 */
export function withAdded(row: WatchRow, item: WatchlistItem | undefined): WatchRow {
  if (item?.type !== 'symbol') return row
  return {
    ...row,
    ...(item.addedAt === undefined ? {} : { addedAt: item.addedAt }),
    ...(item.addedPrice === undefined ? {} : { addedPrice: item.addedPrice }),
  }
}

/** 加入以来的涨跌（%）：现价对加入时的价；两样缺一样是 null。 */
export const sinceAdded = (row: Pick<WatchRow, 'data' | 'addedPrice'>): number | null =>
  row.data && row.addedPrice ? ((row.data.last - row.addedPrice) / row.addedPrice) * 100 : null

/** 现价离涨停价还差多少（%，涨停了是 0）：没有涨停价是 null。 */
export const gapToLimitUp = (row: Pick<WatchRow, 'data' | 'limit'>): number | null =>
  row.data && row.limit && row.data.last > 0
    ? Math.max(0, ((row.limit.up - row.data.last) / row.data.last) * 100)
    : null

/** 市场类型的字母（照 OpenMarket）：P 永续、S 现货、D 交割、O 期权。 */
export const MARKET_LETTER: Record<ProductType, string> = { perp: 'P', spot: 'S', future: 'D', option: 'O' }

/** 数值范围筛选能筛的三列（TSP 自选的涨幅、换手、量比，#2168）：key 同列编号，change 是涨跌幅（%）。 */
export const RANGE_KEYS = ['change', 'turnover', 'volRatio'] as const
export type RangeKey = (typeof RANGE_KEYS)[number]
/** 一列的上下限；null 是不限。 */
export type Range = { min: number | null; max: number | null }
export type Ranges = Partial<Record<RangeKey, Range>>

/** 存在面板设置里的写法：`change:-3:5,turnover:5:`（空的一头是不限）。认不得的段丢掉。 */
export function parseRanges(text: unknown): Ranges {
  const out: Ranges = {}
  if (typeof text !== 'string') return out
  for (const part of text.split(',')) {
    const [key, min, max] = part.split(':')
    if (!(RANGE_KEYS as readonly string[]).includes(key)) continue
    const bound = (value: string | undefined) => (value === undefined || value.trim() === '' ? null : Number(value))
    const range = { min: bound(min), max: bound(max) }
    if ((range.min !== null && !Number.isFinite(range.min)) || (range.max !== null && !Number.isFinite(range.max)))
      continue
    if (range.min !== null || range.max !== null) out[key as RangeKey] = range
  }
  return out
}

export const encodeRanges = (ranges: Ranges): string =>
  RANGE_KEYS.flatMap((key) => {
    const range = ranges[key]
    return range && (range.min !== null || range.max !== null) ? [`${key}:${range.min ?? ''}:${range.max ?? ''}`] : []
  }).join(',')

/** 这一行这一列的数；没有的是 null（有范围条件的行，缺这一列就不显示：不知道的不能算符合）。 */
export function rangeValue(row: WatchRow, key: RangeKey): number | null {
  switch (key) {
    case 'change':
      return row.data?.changePercent ?? null
    case 'turnover':
      return row.cn?.turnoverRate ?? null
    case 'volRatio':
      return row.cn?.volumeRatio ?? null
  }
}

const inRange = (value: number | null, range: Range) =>
  value !== null && (range.min === null || value >= range.min) && (range.max === null || value <= range.max)

/**
 * 筛选：名字里含的字（不分大小写），与资产类、交易所、市场类型（'all' 是不限）；
 * board 是板块（parseBoards 认的设置值：'all' 不限，或逗号隔开的几个，W10 多选），ranges 是涨幅、换手、量比的范围。
 */
export type RowFilter = {
  text: string
  assetClass: string
  venue: string
  product: string
  board?: string
  ranges?: Ranges
}

/** 开着多少项筛选（搜索字也算）：提示「已筛」与清除用。 */
export function filterActive(filter: RowFilter): boolean {
  return (
    filter.text.trim() !== '' ||
    [filter.assetClass, filter.venue, filter.product].some((value) => value !== 'all') ||
    parseBoards(filter.board).length > 0 ||
    Object.keys(filter.ranges ?? {}).length > 0
  )
}

export function filterRows(rows: readonly WatchRow[], filter: RowFilter): WatchRow[] {
  const text = filter.text.trim().toUpperCase()
  const ranges = Object.entries(filter.ranges ?? {}) as [RangeKey, Range][]
  const boards = parseBoards(filter.board)
  return rows.filter(
    (row) =>
      (!text ||
        [row.code, row.base, row.name, row.alternateName].some((field) => field?.toUpperCase().includes(text))) &&
      (filter.assetClass === 'all' || row.category === filter.assetClass) &&
      (filter.venue === 'all' || row.venue === filter.venue) &&
      (filter.product === 'all' || row.product === filter.product) &&
      (boards.length === 0 || boards.includes(rowBoard(row) as BoardKey)) &&
      ranges.every(([key, range]) => inRange(rangeValue(row, key), range)),
  )
}

// 涨跌额与涨跌幅使用同一基准。缺昨收的滚动行情按最新价与涨跌幅还原。
export function quoteDelta(data: Quote24h | null): number | null {
  if (!data || !Number.isFinite(data.last)) return null
  const base = 1 + data.changePercent / 100
  const previous = data.prevClose ?? (base > 0 ? data.last / base : NaN)
  return Number.isFinite(previous) ? data.last - previous : null
}

/** 排序用的值；没有的是 null。资金费率只有永续有。 */
function sortValue(row: WatchRow, column: string): number | string | null {
  const data = row.data
  switch (column) {
    case 'symbol':
      return row.code
    case 'price':
      return data?.last ?? null
    case 'delta':
      return quoteDelta(data)
    case 'change':
      return data?.changePercent ?? null
    case 'volume':
      return data?.quoteVolume ?? null
    case 'oi':
      return data?.openInterest ?? null
    case 'funding':
      return data?.fundingRate ?? null
    case 'board':
      return rowBoard(row)
    case 'turnover':
      return row.cn?.turnoverRate ?? null
    case 'volRatio':
      return row.cn?.volumeRatio ?? null
    case 'mcap':
      return row.cn?.marketCap ?? null
    case 'fmcap':
      return row.cn?.floatMarketCap ?? null
    case 'limit':
      return row.limit?.up ?? null
    case 'limitGap':
      return gapToLimitUp(row)
    case 'streak':
      return row.cn?.streak ?? null
    case 'addedAt':
      return row.addedAt ?? null
    case 'sinceAdded':
      return sinceAdded(row)
    default:
      // 财务列：空的（亏损的 PE、算不出的、不是 A 股的）一律排最后。
      return isFinColumn(column) ? (row.fin?.cells[column].value ?? null) : null
  }
}

/** 按列排序；没有值的总排在最后（正着反着都是），值一样的保持列表里的顺序。不认识的列不排。 */
export function sortRows(rows: readonly WatchRow[], sort: WatchlistSort | null): WatchRow[] {
  if (!sort || !(COLUMN_IDS as readonly string[]).includes(sort.column)) return [...rows]
  const sign = sort.descending ? -1 : 1
  return rows
    .map((row, index) => ({ row, index, value: sortValue(row, sort.column) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null)
        return a.value === b.value ? a.index - b.index : a.value === null ? 1 : -1
      const order =
        typeof a.value === 'string' ? a.value.localeCompare(b.value as string) : a.value - (b.value as number)
      return order === 0 ? a.index - b.index : order * sign
    })
    .map(({ row }) => row)
}

/** 点列头：先按这一列排（名字从 A 到 Z，数字从大到小），再点反过来，第三下回到加进来的顺序。 */
export function nextSort(current: WatchlistSort | null, column: ColumnId): WatchlistSort | null {
  const first = column !== 'symbol' && column !== 'board'
  if (current?.column !== column) return { column, descending: first }
  return current.descending === first ? { column, descending: !first } : null
}

/** 多选（照 OpenMarket：Shift 点选一段、Ctrl / Cmd 点选加减一行）。cursor 是键盘所在的那一行，anchor 是 Shift 选段的起点。 */
export type Selection = { selected: ReadonlySet<string>; anchor: string | null; cursor: string | null }
export const EMPTY_SELECTION: Selection = { selected: new Set(), anchor: null, cursor: null }

/** order 是现在显示的顺序（排序、筛选之后）。Shift 选段的起点没有时从键盘所在的那一行起。 */
export function clickSelection(
  order: readonly string[],
  current: Selection,
  ref: string,
  { range, toggle }: { range: boolean; toggle: boolean },
): Selection {
  const anchor = current.anchor ?? current.cursor
  if (range && anchor !== null && order.includes(anchor)) {
    const [from, to] = [order.indexOf(anchor), order.indexOf(ref)].sort((a, b) => a - b)
    return { selected: new Set(order.slice(from, to + 1)), anchor, cursor: ref }
  }
  if (toggle) {
    const selected = new Set(current.selected)
    if (selected.has(ref)) selected.delete(ref)
    else selected.add(ref)
    return { selected, anchor: ref, cursor: ref }
  }
  return { selected: new Set([ref]), anchor: ref, cursor: ref }
}

/** 键盘移动：上下一行、到头到尾。没有所在行时从第一行（往上是最后一行）开始。 */
export function moveCursor(
  order: readonly string[],
  cursor: string | null,
  to: 'up' | 'down' | 'first' | 'last',
): string | null {
  if (order.length === 0) return null
  if (to === 'first') return order[0]
  if (to === 'last') return order[order.length - 1]
  const index = cursor === null ? -1 : order.indexOf(cursor)
  if (index < 0) return to === 'down' ? order[0] : order[order.length - 1]
  return order[Math.max(0, Math.min(order.length - 1, index + (to === 'down' ? 1 : -1)))]
}

/** 去掉几行之后键盘落在哪：去掉的那几行后面的第一行，没有就是前面的最后一行。 */
export function cursorAfterRemove(order: readonly string[], removed: ReadonlySet<string>): string | null {
  const last = order.reduce((at, ref, index) => (removed.has(ref) ? index : at), -1)
  return (
    order.slice(last + 1).find((ref) => !removed.has(ref)) ??
    [...order].reverse().find((ref) => !removed.has(ref)) ??
    null
  )
}

/** 价格变了的行：true 是涨、false 是跌。第一次见到的不算（打开面板时不闪）。 */
export function priceMoves(previous: ReadonlyMap<string, number>, rows: readonly WatchRow[]): Map<string, boolean> {
  const moves = new Map<string, boolean>()
  for (const row of rows) {
    const last = row.data?.last
    const before = previous.get(row.ref)
    if (last !== undefined && before !== undefined && last !== before) moves.set(row.ref, last > before)
  }
  return moves
}

const DASH = '—'

export const formatPrice = (value: number | undefined, precision: number | null) =>
  value === undefined ? DASH : formatPriceText(value, { precision, fallback: { significant: 6 } })

export const formatChange = (value: number | undefined) => (value === undefined ? DASH : formatPercentChange(value))

/** 成交额、持仓量：一位小数加 K / M / B，不带货币符号（计价货币不一定是美元）。 */
export const formatAmount = (value: number | undefined) => (value === undefined ? DASH : formatCompact(value, 'base'))

/** 资金费率写成百分数，四位小数（0.0001 → +0.0100%）。 */
export const formatFunding = (value: number | undefined) =>
  value === undefined ? DASH : `${value > 0 ? '+' : ''}${(value * 100).toFixed(4)}%`

/**
 * 行模式 Aggregated（照 OpenMarket）：基础币与计价币均相同的市场合成一行，位置在第一次出现处。
 * 行情取成交额最大的那个市场的（价格、涨跌），成交额、持仓量是各市场相加；没有基础币的品种单独一行。
 */
export function aggregateRows(rows: readonly WatchRow[]): WatchRow[] {
  const groups = new Map<string, WatchRow[]>()
  for (const row of rows) {
    const key = row.base && row.quote ? JSON.stringify([row.base, row.quote]) : row.ref
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return [...groups.values()].map((group) => {
    if (group.length === 1) return group[0]
    const lead = group.reduce((best, row) =>
      (row.data?.quoteVolume ?? -1) > (best.data?.quoteVolume ?? -1) ? row : best,
    )
    const quoted = group.flatMap((row) => (row.data ? [row.data] : []))
    const withOi = quoted.filter((data) => data.openInterest !== undefined)
    const data = lead.data && {
      ...lead.data,
      quoteVolume: quoted.reduce((sum, item) => sum + item.quoteVolume, 0),
      openInterest: withOi.length ? withOi.reduce((sum, item) => sum + (item.openInterest ?? 0), 0) : undefined,
    }
    return { ...lead, data: data ?? null, members: group.map((row) => row.ref) }
  })
}

/** Σ 汇总行能算的统计，点一下换下一个。 */
export const SUMMARY_STATS = ['min', 'max', 'avg', 'median'] as const
export type SummaryStat = (typeof SUMMARY_STATS)[number]
export const SUMMARY_LABEL: Record<SummaryStat, string> = { min: 'Min', max: 'Max', avg: 'Avg', median: 'Median' }
export const nextStat = (stat: string): SummaryStat =>
  SUMMARY_STATS[(SUMMARY_STATS.indexOf(stat as SummaryStat) + 1) % SUMMARY_STATS.length]

/** 汇总只做有意义的列：不同品种的价格相加平均没有意义，不汇总；没有值的行不计入。 */
export const SUMMARY_COLUMNS: readonly ColumnId[] = ['change', 'volume', 'oi', 'funding']

export function summarize(rows: readonly WatchRow[], column: ColumnId, stat: SummaryStat): number | null {
  const currencies = new Set<string | null>()
  const values = rows
    .flatMap((row) => {
      const data = row.data
      if (!data) return []
      const value =
        column === 'change'
          ? data.changePercent
          : column === 'volume'
            ? data.quoteVolume
            : column === 'oi'
              ? data.openInterest
              : row.product === 'perp' || row.product === null
                ? data.fundingRate
                : undefined
      if (value === undefined || !Number.isFinite(value)) return []
      if (column === 'volume' || column === 'oi') currencies.add(row.quote)
      return [value]
    })
    .sort((a, b) => a - b)
  if (values.length === 0 || currencies.size > 1 || currencies.has(null)) return null
  switch (stat) {
    case 'min':
      return values[0]
    case 'max':
      return values[values.length - 1]
    case 'avg':
      return values.reduce((sum, value) => sum + value, 0) / values.length
    case 'median': {
      const mid = values.length >> 1
      return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2
    }
  }
}

/**
 * 一个分组显示出来的样子。rows 是筛选、合并、排序之后要显示的行（排序只在组内排，照 TradingView 分组后点列头的样子）；
 * total 是组里一共几个品种、average 是组里有行情的品种 24h 涨跌的等权平均（TSP 分组的平均涨跌，#305 ②），都不管筛选。
 * section 为 null 的是列表最上面不属于任何分组的那一段。
 */
export type RowGroup = {
  section: WatchlistSection | null
  rows: WatchRow[]
  total: number
  average: number | null
  stats: GroupStats
}

/** 组里有行情的品种的涨跌分布（W13，#2168）：等权平均、中位数、上涨占比（%）、最强与最弱（品种代码带涨跌幅）。没有行情都是 null。 */
export type GroupStats = {
  count: number
  avg: number | null
  median: number | null
  upShare: number | null
  up: number
  best: { code: string; change: number } | null
  worst: { code: string; change: number } | null
}
export const GROUP_STATS = ['avg', 'median', 'up', 'best', 'worst'] as const
export type GroupStatKey = (typeof GROUP_STATS)[number]

export function groupStats(rows: readonly WatchRow[]): GroupStats {
  const quoted = rows.flatMap((row) => (row.data ? [{ code: row.code, change: row.data.changePercent }] : []))
  if (quoted.length === 0) return { count: 0, avg: null, median: null, upShare: null, up: 0, best: null, worst: null }
  const sorted = [...quoted].sort((a, b) => a.change - b.change)
  const mid = sorted.length >> 1
  const up = quoted.filter((item) => item.change > 0).length
  return {
    count: quoted.length,
    avg: quoted.reduce((sum, item) => sum + item.change, 0) / quoted.length,
    median: sorted.length % 2 ? sorted[mid].change : (sorted[mid - 1].change + sorted[mid].change) / 2,
    upShare: (up / quoted.length) * 100,
    up,
    best: sorted[sorted.length - 1],
    worst: sorted[0],
  }
}

/**
 * 按分组切出要显示的行。不属于分组的那一段没有行时不显示；分组没有品种也显示标题行（照 TradingView，空分组留着等拖进来），
 * 但在筛选时，一行都没匹配上的分组整个藏起来。
 */
export function groupRows(
  list: Watchlist,
  rowOf: (ref: string) => WatchRow,
  filter: RowFilter,
  aggregated: boolean,
): RowGroup[] {
  const filtering = filterActive(filter)
  return watchlistGroups(list).flatMap(({ section, refs }) => {
    const all = refs.map(rowOf)
    const matched = filterRows(all, filter)
    const rows = sortRows(aggregated ? aggregateRows(matched) : matched, list.sort)
    if (rows.length === 0 && (section === null || filtering)) return []
    const stats = groupStats(all)
    return [{ section, rows, total: refs.length, average: stats.avg, stats }]
  })
}

/** 拖动时指针在哪：某一行或某个分组标题行的上沿一侧（after 为 false）还是下沿一侧；标题行怎么分由表定（WatchlistTable）。 */
export type DropOver = { ref: string; after: boolean } | { section: string; after: boolean }
/** 松手后挪到哪：给 watchlistAction 的 place（section 为 null 是不属于分组的那一段，before 不给是放在末尾）。 */
export type DropPlace = { section: string | null; before?: string }

/**
 * 拖放落点（照 TradingView 自选拖品种：横线画在哪就落在哪）：落在行的上半插在这一行前面，下半插在它后面；
 * 落在分组标题行的下半是这个分组的最前面，上半是上一个分组（没有就是不属于分组的那一段）的末尾——拖出分组就靠它。
 */
export function dropPlace(list: Watchlist, groups: readonly RowGroup[], over: DropOver): DropPlace | null {
  if ('ref' in over) {
    const group = groups.find((item) => item.rows.some((row) => row.ref === over.ref))
    if (!group) return null
    // 按列排序时组内顺序由排序定，看到的上下邻居不是存的先后：只换分组、放在组末尾，组内照旧按列排。
    if (list.sort) return { section: group.section?.id ?? null }
    const index = group.rows.findIndex((row) => row.ref === over.ref)
    const before = over.after ? group.rows[index + 1]?.ref : over.ref
    return { section: group.section?.id ?? null, ...(before === undefined ? {} : { before }) }
  }
  const all = watchlistGroups(list)
  const index = all.findIndex((group) => group.section?.id === over.section)
  if (index < 1) return null
  if (!over.after || list.sort) return { section: (over.after ? all[index] : all[index - 1]).section?.id ?? null }
  const first = all[index].refs[0]
  return { section: over.section, ...(first === undefined ? {} : { before: first }) }
}
