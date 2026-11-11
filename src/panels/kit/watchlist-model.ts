// SPDX-License-Identifier: AGPL-3.0-only
import {
  parseSymbolRef,
  type AssetClass,
  type Board,
  type InstrumentFlag,
  type Instrument,
  type ProductType,
  type Quote24h,
} from '@katanaview/market'
import { formatCompact } from './quantity-format'
import {
  FLAG_COLORS,
  flagOf,
  watchlistGroups,
  watchlistSymbols,
  type Watchlist,
  type WatchlistItem,
  type WatchlistSection,
  type WatchlistSort,
} from './watchlists'

// 自选面板的纯逻辑（照 OpenMarket Watchlist，2026-10-08 读自其用户指南）：一行的数据、筛选、排序、多选与键盘移动、价格闪烁。
// 列表本身（增删改、存哪）在 kit/watchlists.ts，这里只管怎么显示。分组（#468）的显示与拖放落点也在这里。

export const COLUMN_IDS = ['symbol', 'price', 'changeAbs', 'change', 'volume', 'oi', 'funding'] as const
export type ColumnId = (typeof COLUMN_IDS)[number]

/** 一行。品种目录里没有的（数据源没连、品种下架）只有代码与交易所，其余是 null，数字显示「—」。 */
export type WatchRow = {
  ref: string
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
}

export function watchRow(ref: string, instrument: Instrument | undefined, data: Quote24h | null): WatchRow {
  const parsed = parseSymbolRef(ref)
  return {
    ref,
    code: instrument?.code ?? parsed.code,
    base: instrument?.base ?? null,
    quote: instrument?.quote ?? null,
    venue: instrument?.venue ?? parsed.venue?.id ?? null,
    product: instrument?.product ?? null,
    category: instrument?.category ?? null,
    precision: instrument?.precision ?? null,
    data,
    board: instrument?.board,
    flags: instrument?.flags,
  }
}

/** 市场类型的字母（照 OpenMarket）：P 永续、S 现货、D 交割、O 期权。 */
export const MARKET_LETTER: Record<ProductType, string> = { perp: 'P', spot: 'S', future: 'D', option: 'O' }

/** 筛选：名字里含的字（不分大小写），与资产类、交易所、市场类型（'all' 是不限）。 */
export type RowFilter = { text: string; assetClass: string; venue: string; product: string }

export function filterRows(rows: readonly WatchRow[], filter: RowFilter): WatchRow[] {
  const text = filter.text.trim().toUpperCase()
  return rows.filter(
    (row) =>
      (!text || row.code.toUpperCase().includes(text) || (row.base?.toUpperCase().includes(text) ?? false)) &&
      (filter.assetClass === 'all' || row.category === filter.assetClass) &&
      (filter.venue === 'all' || row.venue === filter.venue) &&
      (filter.product === 'all' || row.product === filter.product),
  )
}

/**
 * 涨跌额（自选的「涨跌」列，计价货币）：数据源给了就用；没给就由最新价与涨跌幅（百分数）倒推：最新价 − 最新价 ÷ (1 + 涨跌幅 ÷ 100)，
 * 即 24 小时前的价。涨跌幅 ≤ −100% 或不是有限数时算不出，返回 null。
 */
export function changeAmount(data: Pick<Quote24h, 'last' | 'changePercent' | 'change'>): number | null {
  if (data.change !== undefined && Number.isFinite(data.change)) return data.change
  const ratio = 1 + data.changePercent / 100
  if (!Number.isFinite(data.last) || !Number.isFinite(ratio) || ratio <= 0) return null
  return data.last - data.last / ratio
}

/** 排序用的值；没有的是 null。资金费率只有永续有。 */
export function sortValue(row: WatchRow, column: string): number | string | null {
  const data = row.data
  switch (column) {
    case 'symbol':
      return row.code
    case 'price':
      return data?.last ?? null
    case 'changeAbs':
      return data ? (changeAmount(data) ?? null) : null
    case 'change':
      return data?.changePercent ?? null
    case 'volume':
      return data?.quoteVolume ?? null
    case 'oi':
      return data?.openInterest ?? null
    case 'funding':
      return data?.fundingRate ?? null
    default:
      return null
  }
}

/**
 * 排序要的值：每个品种这一列的值（合并行背后的每个市场都记同一个值）。不认识的列没有值。
 * 旗标不是列：值是旗在七色里的先后（没旗是 null，排最后）。
 */
export function sortValues(
  rows: readonly WatchRow[],
  column: string,
  lists: readonly Watchlist[] = [],
): Record<string, number | string | null> {
  const out: Record<string, number | string | null> = {}
  if (column !== 'flag' && !(COLUMN_IDS as readonly string[]).includes(column)) return out
  for (const row of rows)
    for (const ref of row.members ?? [row.ref]) {
      if (column === 'flag') {
        const color = flagOf(lists, ref)
        out[ref] = color === null ? null : FLAG_COLORS.indexOf(color)
      } else out[ref] = sortValue(row, column)
    }
  return out
}

/** 点列头：先按这一列排（名字从 A 到 Z，数字从大到小），再点反过来，第三下回到排序前的顺序（Customized order）。 */
export function nextSort(current: WatchlistSort | null, column: ColumnId): WatchlistSort | null {
  const first = column !== 'symbol'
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

/** Space：换到下一行，到底绕回第一行。没有所在行时是第一行。 */
export function nextWrapping(order: readonly string[], cursor: string | null): string | null {
  if (order.length === 0) return null
  const index = cursor === null ? -1 : order.indexOf(cursor)
  return order[(index + 1) % order.length]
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
  value === undefined
    ? DASH
    : value.toLocaleString(
        'en-US',
        precision === null
          ? { maximumSignificantDigits: 6 }
          : { minimumFractionDigits: precision, maximumFractionDigits: precision },
      )

/** 带正负号的价差，精度跟价格一样（没有精度时跟价格一样取 6 位有效数字）。 */
export const formatChangeAmount = (value: number, precision: number | null) =>
  `${value > 0 ? '+' : ''}${formatPrice(value, precision)}`

export const formatChange = (value: number | undefined) =>
  value === undefined ? DASH : `${value > 0 ? '+' : ''}${value.toFixed(2)}%`

/** 成交额、持仓量：一位小数加 K / M / B，不带货币符号（计价货币不一定是美元）。 */
export const formatAmount = (value: number | undefined) => (value === undefined ? DASH : formatCompact(value, 'base'))

/** 资金费率写成百分数，四位小数（0.0001 → +0.0100%）。 */
export const formatFunding = (value: number | undefined) =>
  value === undefined ? DASH : `${value > 0 ? '+' : ''}${(value * 100).toFixed(4)}%`

/**
 * 行模式 Aggregated（照 OpenMarket）：同一个基础币在多个市场的行合成一行，位置在第一次出现处。
 * 行情取成交额最大的那个市场的（价格、涨跌），成交额、持仓量是各市场相加；没有基础币的品种单独一行。
 */
export function aggregateRows(rows: readonly WatchRow[]): WatchRow[] {
  const groups = new Map<string, WatchRow[]>()
  for (const row of rows) {
    const key = row.base ?? row.ref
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
      return value === undefined ? [] : [value]
    })
    .sort((a, b) => a - b)
  if (values.length === 0) return null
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
/** 设置里的「分组方式」：不分组、自定义分组（列表里自己建的分组）、按资产类、按交易所（后两种由程序按行算出来）。 */
export type GroupBy = 'none' | 'custom' | 'assetClass' | 'venue'

export type RowGroup = {
  section: WatchlistSection | null
  /** 程序按资产类 / 交易所算出来的组（key 是资产类或交易所 id，没有的是空串）：只读，不是列表里的分组，不能折叠、改名、拖进。 */
  auto?: { kind: 'assetClass' | 'venue'; key: string }
  rows: WatchRow[]
  total: number
  average: number | null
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
  groupBy: GroupBy = 'custom',
): RowGroup[] {
  const filtering =
    filter.text.trim() !== '' || [filter.assetClass, filter.venue, filter.product].some((v) => v !== 'all')
  if (groupBy !== 'custom') {
    const all = watchlistSymbols(list).map(rowOf)
    const buckets = new Map<string, WatchRow[]>()
    for (const row of all) {
      const key = groupBy === 'none' ? '' : ((groupBy === 'assetClass' ? row.category : row.venue) ?? '')
      buckets.set(key, [...(buckets.get(key) ?? []), row])
    }
    return [...buckets].flatMap(([key, members]): RowGroup[] => {
      const matched = filterRows(members, filter)
      const rows = aggregated ? aggregateRows(matched) : matched
      if (rows.length === 0) return []
      return [
        {
          section: null,
          ...(groupBy === 'none' ? {} : { auto: { kind: groupBy, key } }),
          rows,
          total: members.length,
          average: summarize(members, 'change', 'avg'),
        },
      ]
    })
  }
  return watchlistGroups(list).flatMap(({ section, refs }) => {
    const all = refs.map(rowOf)
    const matched = filterRows(all, filter)
    const rows = aggregated ? aggregateRows(matched) : matched
    if (rows.length === 0 && (section === null || filtering)) return []
    return [{ section, rows, total: refs.length, average: summarize(all, 'change', 'avg') }]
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
    const index = group.rows.findIndex((row) => row.ref === over.ref)
    const before = over.after ? group.rows[index + 1]?.ref : over.ref
    return { section: group.section?.id ?? null, ...(before === undefined ? {} : { before }) }
  }
  const all = watchlistGroups(list)
  const index = all.findIndex((group) => group.section?.id === over.section)
  if (index < 1) return null
  if (!over.after) return { section: (over.after ? all[index] : all[index - 1]).section?.id ?? null }
  const first = all[index].refs[0]
  return { section: over.section, ...(first === undefined ? {} : { before: first }) }
}

/**
 * 拖分组标题行的落点：落在某一行或另一个分组标题上，上半是它前面、下半是它后面（后面一条是什么就插在它前面，
 * 没有就是列表最后）。返回给 moveSection 的 before；落在拖动的标题自己身上返回 null（不动）。
 * 标题行单独挪，所以落点按列表里平铺的条目算，不看分组。
 */
export function sectionDropBefore(
  items: readonly WatchlistItem[],
  moving: string,
  over: DropOver,
): { before?: { ref: string } | { section: string } } | null {
  const key = (item: WatchlistItem) => (item.type === 'section' ? `s:${item.id}` : `r:${item.ref}`)
  const target = 'ref' in over ? `r:${over.ref}` : `s:${over.section}`
  if (target === `s:${moving}`) return null
  const flat = items.filter((item) => !(item.type === 'section' && item.id === moving))
  const at = flat.findIndex((item) => key(item) === target)
  if (at < 0) return null
  const next = flat[over.after ? at + 1 : at]
  if (next === undefined) return {}
  return { before: next.type === 'section' ? { section: next.id } : { ref: next.ref } }
}

/**
 * 现价按「上一口价」拆成不变的前缀与变了的尾巴：从第一个不同的字符起到末尾都算变了的。
 * 照 TradingView 自选的现价：新价比上一口价变了的那几位尾数按涨跌着色，前面不变的位照常（tradingview.com/chart，2026-11-11 实操：
 * 「4,038.7」黑色、「10」红色）；没有上一口价或一样时整个价都是不变的。
 */
export function tickSplit(previous: string | null, next: string): [same: string, changed: string] {
  if (previous === null || previous === next) return [next, '']
  let at = 0
  while (at < next.length && at < previous.length && next[at] === previous[at]) at++
  return [next.slice(0, at), next.slice(at)]
}
