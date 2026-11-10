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
import { t } from '@lingui/core/macro'
import { categoryName } from '@katanaview/market'
import { translateText } from '../../i18n/translate-message'
import { formatCompact } from './quantity-format'
import { watchlistGroups, type Watchlist, type WatchlistSection, type WatchlistSort } from './watchlists'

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
  /** 品种目录里的这个品种（延迟标记、开休市要用）；目录里没有时没有。 */
  instrument?: Instrument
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
    instrument,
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
 * 24 小时涨跌额：由 last 和涨跌幅倒推（last − last / (1 + 涨跌幅)），跟同一行显示的涨跌幅对得上；
 * 不用 prevClose：它是交易所口径的昨收（涨跌停的基准），跟 24 小时涨跌幅不是同一个基准。涨跌幅是 −100% 或更低时算不出，是 null。
 */
export function changeAmount(data: Quote24h): number | null {
  const base = 1 + data.changePercent / 100
  if (!(base > 0)) return null
  return data.last - data.last / base
}

/** 排序用的值；没有的是 null。资金费率只有永续有。 */
function sortValue(row: WatchRow, column: string): number | string | null {
  const data = row.data
  switch (column) {
    case 'symbol':
      return row.code
    case 'price':
      return data?.last ?? null
    case 'changeAbs':
      return data ? changeAmount(data) : null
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

/** 涨跌额：带符号，位数同价格。 */
export const formatChangeAmount = (value: number | null, precision: number | null) =>
  value === null ? DASH : `${value > 0 ? '+' : ''}${formatPrice(value, precision)}`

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
export type RowGroup = {
  section: WatchlistSection | null
  rows: WatchRow[]
  total: number
  average: number | null
  /** 按属性（币种、品种类型、交易所）自动分出来的组：标题行不是列表里存的分组，不能改名、拖放、删除，折叠也不存进列表。 */
  auto?: boolean
}

/** GROUP BY（照 TradingView 自选「⋯」菜单）：custom 是列表里自己加的分组，none 是不分组，其余按品种目录里的属性自动分。没有板块：加密板块的数据来源未定（#839）。 */
export const GROUP_BYS = ['custom', 'none', 'currency', 'type', 'exchange'] as const
export type GroupBy = (typeof GROUP_BYS)[number]
export const isAutoGroupBy = (by: GroupBy): by is 'currency' | 'type' | 'exchange' =>
  by === 'currency' || by === 'type' || by === 'exchange'
export const AUTO_PREFIX = 'auto:'

/** 一行在这种分组下属于哪一组：目录里没有这个属性的归「其他」，不编（实现决定 4）。 */
function autoKey(row: WatchRow, by: 'currency' | 'type' | 'exchange'): { key: string; name: string } {
  const other = { key: '', name: t`其他` }
  switch (by) {
    case 'currency':
      return row.quote ? { key: row.quote, name: row.quote } : other
    case 'exchange':
      return row.venue ? { key: row.venue, name: row.venue } : other
    case 'type':
      return row.category ? { key: row.category, name: translateText(categoryName(row.category)) } : other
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
  by: GroupBy = 'custom',
  /** 自动分组里折叠着的组（标题行的 id，AUTO_PREFIX 开头）；自动分组不存进列表，折叠由面板自己记。 */
  folded: ReadonlySet<string> = new Set(),
): RowGroup[] {
  const filtering =
    filter.text.trim() !== '' || [filter.assetClass, filter.venue, filter.product].some((v) => v !== 'all')
  if (by !== 'custom') {
    const all = watchlistGroups(list).flatMap((group) => group.refs.map(rowOf))
    const matched = filterRows(all, filter)
    const shown = sortRows(aggregated ? aggregateRows(matched) : matched, list.sort)
    if (by === 'none')
      return shown.length === 0 ? [] : [{ section: null, rows: shown, total: all.length, average: null }]
    const buckets = new Map<string, { name: string; all: WatchRow[]; rows: WatchRow[] }>()
    const bucket = (row: WatchRow) => {
      const { key, name } = autoKey(row, by)
      let found = buckets.get(key)
      if (!found) buckets.set(key, (found = { name, all: [], rows: [] }))
      return found
    }
    for (const row of all) bucket(row).all.push(row)
    for (const row of shown) bucket(row).rows.push(row)
    // 按名字排，「其他」放最后。
    return [...buckets.entries()]
      .sort(([a, x], [b, y]) => (a === '' ? 1 : b === '' ? -1 : x.name.localeCompare(y.name)))
      .filter(([, item]) => item.rows.length > 0)
      .map(([key, item]) => {
        const id = `${AUTO_PREFIX}${by}:${key}`
        return {
          section: { type: 'section', id, name: item.name, collapsed: folded.has(id) },
          rows: item.rows,
          total: item.all.length,
          average: summarize(item.all, 'change', 'avg'),
          auto: true,
        }
      })
  }
  return watchlistGroups(list).flatMap(({ section, refs }) => {
    const all = refs.map(rowOf)
    const matched = filterRows(all, filter)
    const rows = sortRows(aggregated ? aggregateRows(matched) : matched, list.sort)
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
