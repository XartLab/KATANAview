// SPDX-License-Identifier: AGPL-3.0-only
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@katana-ui/react'
import { snappy } from '@katana-ui/react/motion'
import type { Quote24h } from '@katanaview/market/instruments'
import { plural, t } from '@lingui/core/macro'
import { i18n } from '@lingui/core'
import { useLingui } from '@lingui/react'
import { textOf } from '../../i18n/text'
import { translateText } from '../../i18n/translate-message'
import { hotkeyKeys, hotkeyText, matchHotkey } from '../../hotkeys/match'
import { useAlertBook } from '../../connections/service/use-alert-mirror'
import { Bell, ChevronDown, Flag } from 'lucide-react'
import { motion } from 'motion/react'
import { productName, venueById } from '@katanaview/market/catalog'
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, Stack } from '@katana-ui/react'
import { Button } from '../../ui/Button'
import { AssetIcon, assetName } from '../../ui/AssetIcon'
import { Badges } from '../../ui/Badges'
import { useNow } from '../../ui/use-now'
import { VenueLogo } from '../../ui/VenueLogo'
import { DailyStatusTag } from './DailyStatusTag'
import { MiniDaily } from './MiniDaily'
import { MiniIntraday } from './MiniIntraday'
import { createViewWindow, type ViewWindow } from './view-window'
import type { DataSource } from '../../connections/sources/source-types'
import { finCellText, finTip, finTipMissing } from './fin-columns'
import { SourcedNumberCard } from '../../ui/SourcedNumberCard'
import { hoverProps } from '../../ui/hover-props'
import type { FinReadingKey } from '@katanaview/market/cn-fin-reading'
import { RemoveSectionDialog } from './RemoveSectionDialog'
import type { DailyView } from './use-daily-prepare'
import { WatchlistSectionRow } from './WatchlistSectionRow'
import { resolveColumns } from '../kit/config'
import { MAX_COMPARE } from '../kit/compare-link'
import { usePanelHost } from '../kit/host'
import { MenuEntries } from '../kit/toolbar/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import {
  FLAG_COLORS,
  colorsOf,
  encodeViewSort,
  flagOf,
  isVirtualView,
  watchlistGroups,
  watchlistSections,
  type FlagColor,
  type Watchlist,
  type WatchlistAction,
} from '../kit/symbol/watchlists'
import {
  EMPTY_SELECTION,
  dropPlace,
  MARKET_LETTER,
  clickSelection,
  cursorAfterRemove,
  formatAmount,
  formatChange,
  formatFunding,
  formatPrice,
  GROUP_STATS,
  gapToLimitUp,
  isChartColumn,
  isFinColumn,
  moveCursor,
  rowBoard,
  sinceAdded,
  nextSort,
  nextStat,
  quoteDelta,
  priceMoves,
  summarize,
  SUMMARY_COLUMNS,
  SUMMARY_LABEL,
  SUMMARY_STATS,
  type ColumnId,
  type DropOver,
  type GroupStatKey,
  type RowGroup,
  type Selection,
  type SummaryStat,
  type WatchRow,
} from '../kit/symbol/watchlist-model'
import { orderBlock, orderBlockText, stepPlace } from './watchlist-order'
import { rowTops, rowWindow, WINDOW_MIN } from './row-window'
import { BOARD_NAME } from '../kit/table/cn-columns'
import { watchlistName } from '../kit/symbol/watchlist-name'
import { publishSequence, retractSequence, touchSequence } from '../kit/symbol/symbol-sequence'
import { usePreviewSource } from '../kit/symbol/stock-preview'
import { symbolTip } from '../kit/symbol/symbol-identity'
import { flagName } from '../kit/symbol/watchlist-name'

// 自选的表（照 OpenMarket Watchlist）：一行一个品种，点列头排序（按列表各自记住）。键盘照它的键位表：
// ↑↓ 移一行并在图上打开、Home / End 到头到尾、Enter 打开、Delete / Backspace 移除、Esc 清掉选择；Shift / Ctrl 点选多行，
// 右键菜单对整个选择生效。「在图上打开」是换联动组里的品种（跟换品种走同一条 ctx.dispatch）。价格变了闪一下：涨绿、跌红。
// 语义是 ARIA grid：焦点停在表上，aria-activedescendant 指着键盘所在的那一行。
// 分组（#468，照 TradingView 自选的 section）：标题行插在组前，折叠的组只剩标题行；品种拖到别的行或标题行上换位置、进出分组
// （HTML 拖放，跟工作区标签一样），右键菜单里也能「移到分组」，键盘用户不靠拖。落点怎么算在 kit/symbol/watchlist-model.ts 的 dropPlace。
// 手动排顺序的键盘与菜单（#704，算法在 watchlist-order.ts）：Alt+↑↓ 挪选中的行，行菜单里也有上移、下移（不靠拖也能排）；
// 按列排序、搜索筛选、合并行时挡住并说为什么，筛选、合并时行也不能拖。改顺序走列表的 place 动作。

/** 没有数时悬停说为什么：读的时候才取字，切语言跟着变。 */
const dashHint = (column: ColumnId): string => {
  switch (column) {
    case 'symbol':
      return ''
    case 'price':
      return t({ message: '还没有价格：数据源没连，或者还没推过来', context: 'tooltip' })
    case 'delta':
    case 'change':
      return t({ message: '还没有 24 小时涨跌', context: 'tooltip' })
    case 'volume':
      return t({ message: '还没有 24 小时成交额', context: 'tooltip' })
    case 'oi':
      return t({ message: '数据源没给持仓量', context: 'tooltip' })
    case 'funding':
      return t({ message: '数据源没给资金费率', context: 'tooltip' })
    case 'board':
      return t({ message: '品种目录没给板块（只有 A 股股票与 ETF 有）', context: 'tooltip' })
    case 'turnover':
    case 'volRatio':
    case 'mcap':
    case 'fmcap':
    case 'streak':
      return t({ message: '这个品种没有 A 股快照数据', context: 'tooltip' })
    case 'limit':
    case 'limitGap':
      return t({ message: '没有涨跌停价：行情没给昨收，或这个品种不设涨跌幅', context: 'tooltip' })
    case 'addedAt':
    case 'sinceAdded':
      return t({ message: '早先加进来的品种没有记加入时间与价', context: 'tooltip' })
    default:
      return t({ message: '没有这只品种的财务读数', context: 'tooltip' })
  }
}

/** 加入日：本地时区的 YYYY-MM-DD。 */
const dayText = (time: number): string => {
  const date = new Date(time)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function referenceCell(
  row: WatchRow,
  quote: Quote24h | null,
  source: string,
): ReturnType<typeof cell> & { label: string } {
  if (!quote) return { label: t`未接行情`, text: '—', title: t`未接行情` }
  const venue = row.venue ?? row.ref.split('.').at(-1)
  const unit = venue === 'UST' || venue === 'CGB' ? '%' : ''
  return {
    label: t`参考`,
    text: formatPrice(quote.last, row.precision) + unit,
    title: t`${source} · 参考值（非实时）`,
  }
}

/** 一格的字与样子；没有的数写「—」，悬停说为什么。 */
function cell(row: WatchRow, column: ColumnId): { text: string; tone?: 'up' | 'down'; title?: string; muted?: true } {
  const data = row.data
  const dash = (title: string) => ({ text: '—', title })
  /** A 股快照列：有数写数，没有写为什么（取不到的原因优先）。 */
  const cnCell = (value: number | null | undefined, format: (value: number) => string) =>
    value === null || value === undefined ? dash(row.cnWhy ?? dashHint(column)) : { text: format(value) }
  // 财务列：字在 fin-columns.ts，出处写在悬停卡上。
  if (isFinColumn(column)) return row.fin ? finCellText(column, row.fin.cells[column]) : { text: '—' }
  switch (column) {
    case 'symbol':
      return { text: row.code }
    case 'price':
      return data
        ? {
            text: formatPrice(data.last, row.precision),
            tone: data.changePercent > 0 ? 'up' : data.changePercent < 0 ? 'down' : undefined,
            title: t({
              message: '最新价是 24 小时最新成交价；图表取最后一根收盘，深度写买一和卖一，口径不同会差一点',
              context: 'tooltip',
            }),
          }
        : dash(dashHint('price'))
    case 'delta': {
      const delta = quoteDelta(data)
      if (delta === null) return dash(dashHint('delta'))
      return {
        text: (delta > 0 ? '+' : '') + formatPrice(delta, row.precision),
        tone: delta > 0 ? 'up' : delta < 0 ? 'down' : undefined,
      }
    }
    case 'change':
      return data
        ? {
            text: formatChange(data.changePercent),
            tone: data.changePercent > 0 ? 'up' : data.changePercent < 0 ? 'down' : undefined,
          }
        : dash(dashHint('change'))
    case 'volume':
      return data ? { text: formatAmount(data.quoteVolume) } : dash(dashHint('volume'))
    case 'oi':
      return data?.openInterest !== undefined
        ? { text: formatAmount(data.openInterest) }
        : dash(row.product === 'spot' ? t({ message: '现货没有持仓量', context: 'tooltip' }) : dashHint('oi'))
    case 'board': {
      const board = rowBoard(row)
      return board ? { text: i18n._(BOARD_NAME[board]) } : dash(dashHint('board'))
    }
    case 'turnover':
      return cnCell(row.cn?.turnoverRate, (value) => `${value.toFixed(2)}%`)
    case 'volRatio':
      return cnCell(row.cn?.volumeRatio, (value) => value.toFixed(2))
    case 'mcap':
      return cnCell(row.cn?.marketCap, formatAmount)
    case 'fmcap':
      return cnCell(row.cn?.floatMarketCap, formatAmount)
    case 'streak': {
      const streak = row.cn?.streak
      if (streak === 0) return dash(t({ message: '今天不在涨停池里', context: 'tooltip' }))
      return cnCell(streak, String)
    }
    case 'limit':
      return row.limit
        ? {
            text: `${formatPrice(row.limit.up, row.precision)} / ${formatPrice(row.limit.down, row.precision)}`,
            title: t({ message: '涨停价 / 跌停价：昨收按规则表的涨跌幅算', context: 'tooltip' }),
          }
        : dash(dashHint('limit'))
    case 'limitGap': {
      const gap = gapToLimitUp(row)
      if (gap === null) return dash(dashHint('limitGap'))
      return gap === 0
        ? { text: t`涨停`, tone: 'up' }
        : { text: `${gap.toFixed(2)}%`, title: t({ message: '现价到涨停价还差的比例', context: 'tooltip' }) }
    }
    case 'addedAt':
      return row.addedAt === undefined
        ? dash(dashHint('addedAt'))
        : { text: dayText(row.addedAt), title: new Date(row.addedAt).toLocaleString() }
    case 'sinceAdded': {
      const change = sinceAdded(row)
      return change === null
        ? dash(dashHint('sinceAdded'))
        : { text: formatChange(change), tone: change > 0 ? 'up' : change < 0 ? 'down' : undefined }
    }
    case 'intraday':
    case 'dailyK':
      // 小图列在 renderRow 里画图，不走这里。
      return { text: '' }
    case 'funding': {
      if (row.product && row.product !== 'perp') {
        const product = translateText(productName(row.product))
        return dash(t({ message: `${product}没有资金费率，只有永续有`, context: 'tooltip' }))
      }
      if (data?.fundingRate === undefined) return dash(dashHint('funding'))
      return { text: formatFunding(data.fundingRate), tone: data.fundingRate < 0 ? 'down' : undefined }
    }
  }
}

type Flash = { up: boolean; seq: number }

/** 财务格悬停卡的开、收延时：同来源角标，停 300ms 开、离开 150ms 收。 */
const HOVER_OPEN_MS = 300
const HOVER_CLOSE_MS = 150

/** 告警触发后这一行亮多久（毫秒）。 */
const FIRED_MS = 3000

const pricesOf = (rows: readonly WatchRow[]): ReadonlyMap<string, number> =>
  new Map(rows.flatMap((row) => (row.data ? [[row.ref, row.data.last] as const] : [])))
const samePrices = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>) =>
  a.size === b.size && [...a].every(([ref, last]) => b.get(ref) === last)

/**
 * 价格变了的行记一次闪烁（seq 换了，动画从头再来），闪完由 done 去掉，免得这一行重新挂上时又闪一次。
 * 只跟上一次显示出来、有价格的比：被筛掉、断开过的行回来时算第一次见到，不闪。
 * 跟上一次比是由 props 推导的状态，照 React 文档在渲染时调整（不走 effect，闪烁跟新价同一帧出来）。
 */
function usePriceFlash(rows: readonly WatchRow[]): {
  flashes: ReadonlyMap<string, Flash>
  done: (ref: string) => void
} {
  const [seen, setSeen] = useState<{ prices: ReadonlyMap<string, number>; flashes: ReadonlyMap<string, Flash> }>(
    () => ({ prices: pricesOf(rows), flashes: new Map() }),
  )
  const prices = pricesOf(rows)
  let current = seen
  if (!samePrices(prices, seen.prices)) {
    const moves = priceMoves(seen.prices, rows)
    const flashes = new Map(seen.flashes)
    for (const [ref, up] of moves) flashes.set(ref, { up, seq: (seen.flashes.get(ref)?.seq ?? 0) + 1 })
    current = { prices, flashes: moves.size ? flashes : seen.flashes }
    setSeen(current)
  }
  const done = (ref: string) =>
    setSeen((state) => {
      if (!state.flashes.has(ref)) return state
      const flashes = new Map(state.flashes)
      flashes.delete(ref)
      return { ...state, flashes }
    })
  return { flashes: current.flashes, done }
}

type Props = {
  ctx: PanelContext
  list: Watchlist
  lists: readonly Watchlist[]
  /** 按分组切开、筛选排序之后要显示的行（WatchlistBody 用 groupRows 算）。 */
  groups: readonly RowGroup[]
  references: ReadonlyMap<string, Quote24h | null>
  tableRef: RefObject<HTMLDivElement | null>
  onAdd: () => void
  onOpen: (symbol: string) => void
  /** 改列表的结果说一句（复制、挪到别的列表放不下这种失败不能悄悄地）。 */
  onMessage: (message: string, bad: boolean) => void
  /** 搜索或筛选开着：看到的不是整张列表，不能手动排顺序。 */
  filtered: boolean
  /** 缺日 K 的标记与重试（W19）；不给就不标。 */
  daily?: DailyView
  /** 「图」一组的小图从哪个数据源取（#2978）；不给就不画。 */
  sourceOf?: (ref: string) => DataSource | null
}

/** 列的最小宽度（像素），没写的 76；为什么是这些数见 columnMin 处的注释。 */
const COLUMN_MIN: Readonly<Record<string, number>> = {
  symbol: 128,
  price: 76,
  delta: 62,
  change: 62,
  addedAt: 96,
  mcap: 88,
  fmcap: 88,
  intraday: 112,
  dailyK: 84,
}

/** 拖动中的品种的 MIME：只认自己表里拖出来的，别的东西拖进来不接。 */
const DRAG_TYPE = 'application/x-katana-watchlist'

export function WatchlistTable({
  ctx,
  list,
  lists,
  groups,
  references,
  tableRef,
  onAdd,
  onOpen,
  onMessage,
  filtered,
  daily,
  sourceOf,
}: Props) {
  useLingui()
  const host = usePanelHost()
  const id = useId()
  /** 全部显示出来的行（折叠的组也算）：汇总、闪烁用它。 */
  const rows = groups.flatMap((group) => group.rows)
  /** 看得见的行（折叠的组不算）：键盘、多选按这个顺序走。 */
  const order = groups.flatMap((group) => (group.section?.collapsed ? [] : group.rows.map((row) => row.ref)))
  const opened = ctx.instance.symbol
  const [menuOpen, setMenuOpen] = useState(false)
  const [selection, setSelection] = useState<Selection>(() => ({
    ...EMPTY_SELECTION,
    cursor: opened !== null && order.includes(opened) ? opened : null,
  }))
  const [menuOn, setMenuOn] = useState<'rows' | 'panel' | { section: string }>('panel')
  /** 正在改名的分组。 */
  const [editing, setEditing] = useState<string | null>(null)
  // 删除分组连同品种之前要确认的那个分组（#1060）；null 是没在问。
  const [removing, setRemoving] = useState<{ section: string; name: string; count: number } | null>(null)
  /** 拖动中的品种与指针所在的落点（画横线用）。 */
  const [dragging, setDragging] = useState<string[] | null>(null)
  const [over, setOver] = useState<DropOver | null>(null)
  const { flashes, done } = usePriceFlash(rows)
  // 财务格的悬停卡：整张表一张卡，锚在指着的那一格上；键盘在所在行按 I 开，← → 换列、↑↓ 跟着行走、Esc 关。焦点仍在表上，读屏经 aria-describedby 读卡。
  const [finAt, setFinAt] = useState<{ ref: string; column: FinReadingKey; keyboard: boolean } | null>(null)
  const finTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(finTimer.current), [])
  const finLater = (next: typeof finAt, delay: number) => {
    clearTimeout(finTimer.current)
    if (delay <= 0) setFinAt(next)
    else finTimer.current = setTimeout(() => setFinAt(next), delay)
  }
  const alertBook = useAlertBook()
  // 照 OpenMarket：有生效告警的行带铃铛和条数；告警刚触发的那一行亮一下。
  const armed = new Map<string, number>()
  for (const alert of alertBook.alerts)
    if (alert.status === 'active') armed.set(alert.symbol, (armed.get(alert.symbol) ?? 0) + 1)
  // 按秒检查告警时效，只有参考数据、自选没有行情推送时也能熄灭。
  const now = useNow(1000)
  const fired = new Set(alertBook.log.filter((item) => now - item.at < FIRED_MS).map((item) => item.symbol))
  /** 键盘打开菜单时自己发的那个 contextmenu：落在表本身上，但菜单对行生效（鼠标点在空白处是面板的菜单）。 */
  const keyboardMenu = useRef(false)
  /** 上次按菜单键、Shift+F10 的时刻。 */
  const menuKeyAt = useRef(-Infinity)
  const comfortable = ctx.settings.density === 'comfortable'
  // 标准行（照 TradingView）：不带列头，一行只写品种、价格、涨跌。
  const standard = ctx.settings.layout === 'standard'
  const showLogo = ctx.settings.logo !== false
  const columns = resolveColumns(ctx.spec.columns, ctx.instance.config.columns).filter(
    (column) => column.visible && (!standard || ['symbol', 'price', 'change'].includes(column.id)),
  )
  const paired = !comfortable && !standard && columns.map(({ id }) => id).join(',') === 'symbol,price,delta,change'
  // 「图」一组（#2978）：有小图列显示着才按滚动位置算看得见哪几行（整张表一个窗口，滚动区是表的父元素 .kc-wl-body），
  // 只有窗口里的行挂小图（view-window.ts）。行情每秒重渲染、行增删排序之后都再算一次（二分查行，几微秒）。
  const charted = columns.some((column) => isChartColumn(column.id))
  const [view, setView] = useState<ViewWindow | null>(null)
  useEffect(() => {
    const grid = tableRef.current
    const body = grid?.parentElement
    if (!charted || !grid || !body) return
    const created = createViewWindow(body, grid)
    setView(created)
    return () => {
      created.disconnect()
      setView(null)
    }
  }, [charted, tableRef])
  useEffect(() => view?.update())
  const intradayAxis = ctx.settings.intradayAxis === 'limit' ? 'limit' : 'auto'
  const auctionPane = ctx.settings.auction === true
  const dailyBars = ctx.settings.dailyBars === '60' ? 60 : 20
  const stat: SummaryStat = SUMMARY_STATS.find((item) => item === ctx.settings.summaryStat) ?? 'avg'
  const showSummary = ctx.settings.summary === true
  const statKey: GroupStatKey = GROUP_STATS.find((item) => item === ctx.settings.groupStat) ?? 'avg'
  // 合并行背后有几个市场：删除、复制、移动对它们一起生效。
  const expand = (refs: readonly string[]) =>
    refs.flatMap((ref) => rows.find((row) => row.ref === ref)?.members ?? [ref])
  const label = (column: string) => {
    const spec = ctx.spec.columns?.find((item) => item.id === column)
    return spec ? textOf(spec.label) : column
  }
  const cursor = selection.cursor !== null && order.includes(selection.cursor) ? selection.cursor : null
  const finColumns = columns.map((column) => column.id).filter(isFinColumn)
  // 卡指着的那一格还在不在（行被筛掉、组折叠、列关掉了就不开）。
  const finRow = finAt && order.includes(finAt.ref) ? rows.find((row) => row.ref === finAt.ref) : undefined
  const finOpen = finAt !== null && finRow !== undefined && finColumns.includes(finAt.column)
  const finCardId = `${id}-fin`
  const rowId = (ref: string) => `${id}-${order.indexOf(ref)}`
  // 手动排顺序挡不挡：列表按列排着、合并行、搜索筛选开着时不能用键盘与菜单排；拖行在按列排着时只换分组（dropPlace），所以不看排序。
  const aggregated = ctx.settings.rowMode === 'aggregated'
  // 「全部」「未分组」（W12）是几个列表合起来的：不能手动排、不能拖、不能加分组，排序记在面板上
  const virtual = isVirtualView(list.id)
  const block = orderBlock({ sorted: list.sort !== null, filtered, aggregated, virtual })
  const canDrag = !filtered && !aggregated && !virtual

  // 换列表时选择清掉：父组件按列表给这张表换 key，状态从头来。
  // 面板外换了品种，键盘也挪到那一行：跟上一次的品种比，在渲染时调整。
  const [followed, setFollowed] = useState(opened)
  if (opened !== followed) {
    setFollowed(opened)
    if (opened !== null && order.includes(opened))
      setSelection((current) => (current.cursor === opened ? current : { ...current, cursor: opened, anchor: opened }))
  }
  // 行窗口（row-window.ts）：行多（「全部」视图几张列表合起来）时只渲染看得见的一段，上下各用一块空白顶住高度。
  // 每一项是分组标题行或品种行，按显示的次序排；高度取渲染出来的第一行、第一个标题行量到的（密度、主题换了跟着变）。
  const itemKeys: string[] = []
  const itemKinds: ('section' | 'row')[] = []
  for (const group of groups) {
    if (group.section) {
      itemKeys.push(`section-${group.section.id}`)
      itemKinds.push('section')
    }
    if (!group.section?.collapsed)
      for (const row of group.rows) {
        itemKeys.push(row.ref)
        itemKinds.push('row')
      }
  }
  const windowed = itemKeys.length > WINDOW_MIN
  // 起步的猜测值（宽松 40、紧凑 26，标题行 28，列头 26），渲染出来以后按量到的改。
  const [sizes, setSizes] = useState({ head: 26, row: comfortable ? 40 : 30, section: 28 })
  const headPx = sizes.head
  const itemTops = rowTops(itemKinds.map((kind) => (kind === 'row' ? sizes.row : sizes.section)))
  const [span, setSpan] = useState<{ start: number; end: number }>({ start: 0, end: 0 })
  const measureWindow = useEffectEvent(() => {
    const grid = tableRef.current
    const body = grid?.parentElement
    if (!grid || !body) return
    const px = (selector: string, fallback: number) =>
      (grid.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0) || fallback
    const measured = {
      head: standard ? 0 : px('.kc-wl-head', sizes.head),
      row: px('.kc-wl-row', sizes.row),
      section: px('.kc-wl-section', sizes.section),
    }
    if (measured.head !== sizes.head || measured.row !== sizes.row || measured.section !== sizes.section) {
      setSizes(measured)
      return
    }
    const next = rowWindow(itemTops, body.scrollTop - headPx, body.clientHeight)
    setSpan((before) => (before.start === next.start && before.end === next.end ? before : next))
  })
  useEffect(() => {
    const body = tableRef.current?.parentElement
    if (!windowed || !body) return
    let frame = 0
    const schedule = () => {
      if (frame === 0)
        frame = requestAnimationFrame(() => {
          frame = 0
          measureWindow()
        })
    }
    const resize = new ResizeObserver(schedule)
    resize.observe(body)
    body.addEventListener('scroll', schedule, { passive: true })
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      body.removeEventListener('scroll', schedule)
    }
  }, [windowed, tableRef])
  // 行变了（筛选、排序、换列表、折叠）窗口按新的行重算；没变时 setSpan 不重渲染。
  useEffect(() => {
    if (windowed) measureWindow()
  })
  const scrollTo = useEffectEvent((ref: string) => {
    const element = document.getElementById(rowId(ref))
    if (element) {
      element.scrollIntoView({ block: 'nearest' })
      return
    }
    // 行窗口开着、这一行还没渲染：按行高算出它在哪，滚到视口中间，窗口跟着渲染出来。
    const item = itemKeys.indexOf(ref)
    const body = tableRef.current?.parentElement
    if (item < 0 || !body) return
    body.scrollTo({ top: Math.max(0, headPx + itemTops[item] - body.clientHeight / 2) })
  })
  // 只在键盘所在的行变了时滚过去：行情每秒重画，不能每次都把用户滚开的表拉回来。手动顺序里键盘那一行被挪了位置（Alt+↑↓）也跟过去；
  // 按列排序时行情会把行换来换去，不跟。
  const cursorAt = block === null && cursor !== null ? order.indexOf(cursor) : -1
  useEffect(() => {
    if (cursor !== null) scrollTo(cursor)
  }, [cursor, cursorAt])

  // 品种详情的上一只 / 下一只（#2720）：把此刻显示的顺序（排序、折叠、筛选之后）报给 kit/symbol-sequence.ts；合并行时一行不是一只品种，不报。
  const panelId = ctx.instance.id
  const group = ctx.instance.group
  const sequenceName = watchlistName(list)
  const sequenceKey = aggregated ? '' : order.join('\n')
  useEffect(() => {
    if (sequenceKey === '') retractSequence(panelId)
    else publishSequence(panelId, group, sequenceName, sequenceKey.split('\n'))
  }, [panelId, group, sequenceName, sequenceKey])
  useEffect(() => () => retractSequence(panelId), [panelId])
  // 个股预览（#2985）：双击行或空格打开，翻的是此刻显示的顺序；关掉后选中行停在最后看的那只（键盘那一行跟过去，上面的 effect 滚进视野）。
  const preview = usePreviewSource({
    preview: host.stockPreview,
    source: panelId,
    widget: panelId,
    linked: group !== null,
    name: sequenceName,
    symbols: aggregated ? [] : order,
    onReturn: (ref) => setSelection({ selected: new Set([ref]), anchor: ref, cursor: ref }),
  })

  const open = (ref: string) => {
    touchSequence(panelId)
    if (ref !== opened) onOpen(ref)
  }
  /**
   * 多股对比（复盘吧 Z97，#3005）：这几只新开一页，每只一对日 K + 分时。合并行用它这一行的品种（几个市场里显示的那一个），不展开。
   * 最多 10 只，多的宿主不放并在结果里说；结果说一句。
   */
  const compare = (refs: readonly string[]) => {
    const result = host.openCompare(refs)
    if (!result.ok) onMessage(result.message, true)
    else if (result.message) onMessage(result.message, false)
  }
  /** 菜单里的「多股对比」（行菜单、分组菜单）：两只以上才能点。 */
  const compareEntry = (refs: readonly string[], label?: string): MenuEntry => ({
    type: 'item',
    label: label ?? (refs.length > 1 ? plural(refs.length, { other: '多股对比 # 只' }) : t`多股对比`),
    hint: refs.length < 2 ? t`先多选几只` : refs.length > MAX_COMPARE ? t`只取前 ${MAX_COMPARE} 只` : undefined,
    disabled: refs.length < 2,
    onSelect: () => compare(refs),
  })
  /** 右键菜单与 Delete 作用的行：有选择是选择，没有是键盘所在的那一行。 */
  const targets = (): string[] => {
    const picked = order.filter((ref) => selection.selected.has(ref))
    return picked.length ? picked : cursor !== null ? [cursor] : []
  }
  const remove = (refs: readonly string[]) => {
    if (refs.length === 0) return
    const next = cursorAfterRemove(order, new Set(refs))
    const all = expand(refs)
    const result = host.watchlistAction({ type: 'remove', list: list.id, symbols: all })
    if (!result.ok) {
      onMessage(result.message, true)
      return
    }
    const listName = watchlistName(list)
    const count = all.length
    onMessage(result.message ?? t`已从「${listName}」移除 ${plural(count, { other: '# 个' })}`, false)
    setSelection({ selected: new Set(next === null ? [] : [next]), anchor: next, cursor: next })
  }
  const moveTo = (to: { id: string; name: string }, copy: boolean, refs: readonly string[]) => {
    const all = expand(refs)
    const result = host.watchlistAction(
      copy ? { type: 'add', list: to.id, symbols: all } : { type: 'move', from: list.id, to: to.id, symbols: all },
    )
    if (!result.ok) onMessage(result.message, true)
    else {
      const listName = watchlistName(to)
      const count = all.length
      onMessage(
        result.message ??
          (copy
            ? t`已复制到「${listName}」：${plural(count, { other: '# 个' })}`
            : t`已挪到「${listName}」：${plural(count, { other: '# 个' })}`),
        false,
      )
    }
  }
  const sortBy = (column: ColumnId) => {
    if (virtual) {
      ctx.dispatch({ type: 'set', key: 'viewSort', value: encodeViewSort(nextSort(list.sort, column)) })
      return
    }
    const result = host.watchlistAction({ type: 'sort', list: list.id, sort: nextSort(list.sort, column) })
    if (!result.ok) onMessage(result.message, true)
  }
  /** 改列表、失败了说一句；done 是成功时说的话（不给就不说）。 */
  const act = (action: WatchlistAction, done?: string) => {
    const result = host.watchlistAction(action)
    if (!result.ok) onMessage(result.message, true)
    else if (done) onMessage(done, false)
    return result
  }
  /** 加分组后马上进改名（照 TradingView：新分组的名字直接可改）。 */
  const addSection = (before?: string) => {
    const result = act({ type: 'addSection', list: list.id, ...(before === undefined ? {} : { before }) })
    if (result.ok && result.id) setEditing(result.id)
  }
  const placeInto = (section: string | null, refs: readonly string[], name: string) => {
    const count = expand(refs).length
    return act(
      { type: 'place', list: list.id, symbols: expand(refs), section },
      t`已挪到「${name}」：${plural(count, { other: '# 个' })}`,
    )
  }

  /** Alt+↑ / Alt+↓、行菜单的上移下移：选中的行（没有选择是键盘所在的那一行）一起挪一格，选择和键盘留在它们上面。 */
  const nudge = (direction: 'up' | 'down', refs: readonly string[] = targets()) => {
    if (refs.length === 0) return
    if (block) {
      onMessage(orderBlockText(block), true)
      return
    }
    const picked = new Set(expand(refs))
    const step = stepPlace(watchlistGroups(list), picked, direction)
    if (!step) {
      onMessage(direction === 'up' ? t`已经在最上面` : t`已经在最下面`, false)
      return
    }
    // 目标分组折叠着，挪进去行就看不见了，键盘也跟丢。
    const position = step.position
    const folded = groups.find((group) => (group.section?.id ?? null) === step.section)?.section?.collapsed
    if (folded) {
      onMessage(t`目标分组折叠着：先展开再挪`, true)
      return
    }
    const count = refs.length
    const name =
      count > 1
        ? t`${plural(count, { other: '# 个品种' })}`
        : (rows.find((row) => row.ref === refs[0])?.code ?? refs[0])
    act(
      {
        type: 'place',
        list: list.id,
        symbols: [...picked],
        section: step.section,
        ...(step.before === undefined ? {} : { before: step.before }),
      },
      t`已把 ${name} 挪到第 ${position} 位`,
    )
  }
  /** 拖起的品种：按住的行在选择里就拖整个选择，不然只拖这一行。 */
  const onDragStart = (event: DragEvent<HTMLElement>, ref: string) => {
    const picked = selection.selected.has(ref) ? order.filter((item) => selection.selected.has(item)) : [ref]
    const refs = expand(picked)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(refs))
    setDragging(refs)
  }
  const endDrag = () => {
    setDragging(null)
    setOver(null)
  }
  /**
   * 指针在行的上半还是下半；标题行只有最上面四分之一算「上半」（落到上一个分组末尾），其余都算进这个分组：
   * 拖到标题行上就是进这个组（照 TradingView），拖出分组要贴着标题行的上沿。
   */
  const overOf = (event: DragEvent<HTMLElement>, target: { ref: string } | { section: string }): DropOver => {
    const box = event.currentTarget.getBoundingClientRect()
    const edge = 'section' in target ? box.height / 4 : box.height / 2
    return { ...target, after: event.clientY > box.top + edge }
  }
  const onDragOver = (event: DragEvent<HTMLElement>, target: { ref: string } | { section: string }) => {
    if (dragging === null || !event.dataTransfer.types.includes(DRAG_TYPE)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const next = overOf(event, target)
    if (
      over === null ||
      over.after !== next.after ||
      ('ref' in over ? over.ref : over.section) !== ('ref' in next ? next.ref : next.section)
    )
      setOver(next)
  }
  const onDrop = (event: DragEvent<HTMLElement>, target: { ref: string } | { section: string }) => {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
    event.preventDefault()
    const refs = dragging ?? droppedRefs(event.dataTransfer.getData(DRAG_TYPE))
    endDrag()
    if (refs.length === 0) return
    const place = dropPlace(list, groups, overOf(event, target))
    if (place) act({ type: 'place', list: list.id, symbols: refs, ...place })
  }
  /** 横线画在哪一行：落点在某行下半时画在它的下边。 */
  const dropMark = (target: { ref: string } | { section: string }): 'before' | 'after' | null => {
    if (over === null) return null
    // 按列排序时落在行上只是进那一组（dropPlace），横线画在那一组的标题行下边，不画在行与行之间。
    if (list.sort && 'ref' in over) {
      if ('ref' in target) return null
      const group = groups.find((item) => item.rows.some((row) => row.ref === over.ref))
      return group?.section?.id === target.section ? 'after' : null
    }
    const same =
      'ref' in target ? 'ref' in over && over.ref === target.ref : 'section' in over && over.section === target.section
    return same ? (over.after ? 'after' : 'before') : null
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // 列头的按钮上按 Enter 是排序，不是打开。
    if (event.target !== event.currentTarget) return
    const action = matchHotkey(event, ['watchlist'])
    if (action === 'watchlist.finInfo') {
      event.preventDefault()
      // 开着的是键盘开的就关；指针悬停开的换成键盘所在那一行，不当开关关掉。
      const first = finColumns[0]
      if (finOpen && finAt?.keyboard) setFinAt(null)
      else if (cursor !== null && first) setFinAt({ ref: cursor, column: first, keyboard: true })
      return
    }
    if (finOpen && finAt && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault()
      const at = finColumns.indexOf(finAt.column)
      const next = finColumns[Math.max(0, Math.min(finColumns.length - 1, at + (event.key === 'ArrowLeft' ? -1 : 1)))]
      if (next) setFinAt({ ...finAt, column: next, keyboard: true })
      return
    }
    if (finOpen && event.key === 'Escape') {
      event.stopPropagation()
      setFinAt(null)
      return
    }
    if (action === 'watchlist.preview' && cursor !== null && !aggregated) {
      event.preventDefault()
      preview(cursor, document.getElementById(rowId(cursor)))
      return
    }
    if (action === 'watchlist.moveUp' || action === 'watchlist.moveDown') {
      event.preventDefault()
      nudge(action === 'watchlist.moveUp' ? 'up' : 'down')
      return
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const step = ({ ArrowUp: 'up', ArrowDown: 'down', Home: 'first', End: 'last' } as const)[
      event.key as 'ArrowUp' | 'ArrowDown' | 'Home' | 'End'
    ]
    if (step) {
      event.preventDefault()
      const next = moveCursor(order, cursor, step)
      if (next === null) return
      setSelection({ selected: new Set([next]), anchor: next, cursor: next })
      if (finAt?.keyboard) setFinAt({ ...finAt, ref: next })
      // 照 OpenMarket：上下键移过去就在图上打开，Home / End 只跳过去。
      if (step === 'up' || step === 'down') open(next)
      return
    }
    if (event.key === 'Enter' && cursor !== null) {
      event.preventDefault()
      open(cursor)
      return
    }
    // 菜单键、Shift+F10（照 OpenMarket 的键位表）：在键盘所在的那一行下面打开行菜单。
    // 自己发一个 contextmenu，跟右键走同一条路；浏览器不是每个平台都替键盘发这个事件。
    if (action === 'watchlist.contextMenu') {
      event.preventDefault()
      const target = (cursor !== null ? document.getElementById(rowId(cursor)) : null) ?? event.currentTarget
      const box = target.getBoundingClientRect()
      keyboardMenu.current = true
      menuKeyAt.current = performance.now()
      target.dispatchEvent(
        new globalThis.MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: box.left + 24,
          clientY: box.bottom,
        }),
      )
      return
    }
    if (action === 'watchlist.remove') {
      event.preventDefault()
      remove(targets())
      return
    }
    // 右键菜单开着时 Esc 归菜单：弹层拿到焦点比弹层出现晚一拍，这一拍里的 Esc 落在表上，不能被「清选择」截走（#1839）。
    if (event.key === 'Escape' && selection.selected.size > 0 && !menuOpen) {
      event.stopPropagation()
      setSelection({ ...selection, selected: new Set() })
    }
  }
  const onRowClick = (event: MouseEvent, ref: string) => {
    const range = event.shiftKey
    const toggle = event.ctrlKey || event.metaKey
    setSelection(clickSelection(order, selection, ref, { range, toggle }))
    if (!range && !toggle) open(ref)
  }
  // 右键点在行上：这一行不在选择里就只选它，菜单对选择生效；点在空白、列头上是面板的菜单。
  // 键盘（Shift+F10、菜单键）打开时事件落在表本身上，菜单对选择或键盘所在的那一行生效。
  const onMenu = (event: MouseEvent<HTMLElement>) => {
    // 有的平台按菜单键时浏览器自己还会再发一个 contextmenu（松开时）：菜单已经在键盘那一行下面打开了，这一个不要，
    // 也不弹浏览器自己的菜单。
    if (event.nativeEvent.isTrusted && performance.now() - menuKeyAt.current < 1000) {
      event.preventDefault()
      return
    }
    const fromKeyboard = keyboardMenu.current
    keyboardMenu.current = false
    const section = (event.target as HTMLElement).closest<HTMLElement>('.kc-wl-section')?.dataset.section
    if (section !== undefined) {
      setMenuOn({ section })
      return
    }
    const ref = (event.target as HTMLElement).closest<HTMLElement>('.kc-wl-row')?.dataset.ref
    if (ref !== undefined) {
      setMenuOn('rows')
      if (!selection.selected.has(ref)) setSelection({ selected: new Set([ref]), anchor: ref, cursor: ref })
    } else setMenuOn(fromKeyboard && targets().length ? 'rows' : 'panel')
  }

  const others = lists.filter((item) => item.id !== list.id)
  const sections = watchlistSections(list)
  const flagged = (refs: readonly string[]) => {
    const flags = new Set(refs.map((ref) => flagOf(lists, ref)))
    return flags.size === 1 ? [...flags][0] : null
  }
  const flag = (refs: readonly string[], color: FlagColor | null) => {
    const result = host.watchlistAction({ type: 'flag', symbols: [...refs], color })
    if (!result.ok) onMessage(result.message, true)
  }
  /** 置顶（TSP 的移到顶部）：挪到列表最上面不属于分组的那一段的最前面；排序、筛选、合并行开着时挡住并说为什么，同上下移。 */
  const pin = (refs: readonly string[]) => {
    if (block) {
      onMessage(orderBlockText(block), true)
      return
    }
    const moving = new Set(expand(refs))
    const head = watchlistGroups(list)[0].refs.find((ref) => !moving.has(ref))
    act(
      {
        type: 'place',
        list: list.id,
        symbols: [...moving],
        section: null,
        ...(head === undefined ? {} : { before: head }),
      },
      t`已置顶`,
    )
  }
  /** 行菜单的尾巴：旗标、笔记、提醒（普通列表与「全部」「未分组」共用）。 */
  const tailEntries = (refs: readonly string[]): MenuEntry[] => [
    // 照 TradingView 自选的 Flag symbol：一个品种一种颜色，每种颜色自成一张列表（kit/watchlists.ts 的 flag 动作）。
    {
      type: 'submenu',
      label: t`旗标`,
      entries: [
        ...FLAG_COLORS.map((color): MenuEntry => ({
          type: 'item',
          label: flagName(color),
          icon: <Flag className={`kc-flag-icon is-flag-${color}`} aria-hidden="true" />,
          checked: flagged(refs) === color,
          onSelect: () => flag(refs, color),
        })),
        { type: 'separator' },
        {
          type: 'item',
          label: t`摘掉旗标`,
          disabled: refs.every((ref) => flagOf(lists, ref) === null),
          onSelect: () => flag(refs, null),
        },
      ],
    },
    {
      type: 'item',
      label: t`笔记…`,
      disabled: refs.length !== 1,
      onSelect: () => ctx.openPanelDialog('symbolNote', { symbol: refs[0] }),
    },
    { type: 'separator' },
    // 照 OpenMarket：在这个品种上建告警，填好现价，不管图上开着什么。
    {
      type: 'item',
      label: t`添加提醒…`,
      disabled: refs.length !== 1,
      onSelect: () => ctx.openDialog({ type: 'alert', symbol: refs[0] }),
    },
  ]
  /** 「全部」「未分组」里的行菜单：只能复制到列表（源不是一个列表，照 TSP 的批量分组「全部」里只能复制），移除是从所有列表去掉。 */
  const virtualEntries = (refs: readonly string[]): MenuEntry[] => [
    {
      type: 'item',
      label: t`在图上打开`,
      hint: ctx.instance.group === null ? t`先联动` : undefined,
      disabled: refs.length !== 1,
      onSelect: () => open(refs[0]),
    },
    compareEntry(refs),
    { type: 'separator' },
    {
      type: 'submenu',
      label: t`复制到列表`,
      entries: lists.map((item): MenuEntry => ({
        type: 'item',
        label: watchlistName(item),
        onSelect: () => moveTo(item, true, refs),
      })),
    },
    {
      type: 'item',
      label: refs.length > 1 ? t`从所有列表移除 ${plural(refs.length, { other: '# 个' })}` : t`从所有列表移除`,
      keys: hotkeyKeys('watchlist.remove'),
      onSelect: () => remove(refs),
    },
    ...tailEntries(refs),
  ]
  const rowEntries = (refs: readonly string[]): MenuEntry[] => [
    {
      type: 'item',
      label: t`在图上打开`,
      hint: ctx.instance.group === null ? t`先联动` : undefined,
      disabled: refs.length !== 1,
      onSelect: () => open(refs[0]),
    },
    compareEntry(refs),
    { type: 'separator' },
    {
      type: 'submenu',
      label: t`复制到列表`,
      entries: others.length
        ? others.map((item): MenuEntry => ({
            type: 'item',
            label: item.name,
            onSelect: () => moveTo(item, true, refs),
          }))
        : [{ type: 'item', label: t`没有别的列表`, disabled: true, onSelect: () => {} }],
    },
    {
      type: 'submenu',
      label: t`移到列表`,
      entries: others.length
        ? others.map((item): MenuEntry => ({
            type: 'item',
            label: item.name,
            onSelect: () => moveTo(item, false, refs),
          }))
        : [{ type: 'item', label: t`没有别的列表`, disabled: true, onSelect: () => {} }],
    },
    {
      type: 'submenu',
      label: t`移到分组`,
      entries: [
        {
          type: 'item',
          label: t({ message: '不分组', context: '分组' }),
          onSelect: () => placeInto(null, refs, t({ message: '不分组', context: '分组' })),
        },
        ...(sections.length ? [{ type: 'separator' } as const] : []),
        ...sections.map((section): MenuEntry => ({
          type: 'item',
          label: watchlistName(section),
          onSelect: () => placeInto(section.id, refs, watchlistName(section)),
        })),
      ],
    },
    {
      type: 'item',
      label: t`在上面加分组`,
      disabled: refs.length !== 1,
      onSelect: () => addSection(expand(refs)[0]),
    },
    { type: 'item', label: t`置顶`, onSelect: () => pin(refs) },
    // 不靠拖也能排顺序（WCAG 2.5.7 拖动动作要有单指针的替代）；挡住时点了说为什么。
    {
      type: 'item',
      label: t`上移一行`,
      keys: hotkeyKeys('watchlist.moveUp'),
      disabled: block === null && stepPlace(watchlistGroups(list), new Set(expand(refs)), 'up') === null,
      onSelect: () => nudge('up', refs),
    },
    {
      type: 'item',
      label: t`下移一行`,
      keys: hotkeyKeys('watchlist.moveDown'),
      disabled: block === null && stepPlace(watchlistGroups(list), new Set(expand(refs)), 'down') === null,
      onSelect: () => nudge('down', refs),
    },
    {
      type: 'item',
      label: refs.length > 1 ? t`从列表移除 ${plural(refs.length, { other: '# 个' })}` : t`从列表移除`,
      keys: hotkeyKeys('watchlist.remove'),
      onSelect: () => remove(refs),
    },
    ...tailEntries(refs),
  ]
  const sectionEntries = (sectionId: string): MenuEntry[] => {
    const group = groups.find((item) => item.section?.id === sectionId)
    const section = sections.find((item) => item.id === sectionId)
    if (!section) return panelEntries
    const count = group?.total ?? 0
    const sectionName = watchlistName(section)
    return [
      {
        type: 'item',
        label: section.collapsed ? t`展开` : t`折叠`,
        onSelect: () =>
          act({ type: 'collapseSection', list: list.id, section: section.id, collapsed: !section.collapsed }),
      },
      { type: 'item', label: t`改名`, onSelect: () => setEditing(section.id) },
      compareEntry(group?.rows.map((row) => row.ref) ?? [], t`多股对比这一组`),
      { type: 'separator' },
      {
        type: 'item',
        label: t`删除分组（品种留下）`,
        onSelect: () =>
          act({ type: 'removeSection', list: list.id, section: section.id }, t`已删分组「${sectionName}」`),
      },
      {
        type: 'item',
        label: count ? t`删除分组和其中 ${plural(count, { other: '# 个品种' })}` : t`删除分组和其中品种`,
        disabled: count === 0,
        // 会把品种一起删掉、没有撤销：先问一句（#1060），确认了才删。
        onSelect: () => setRemoving({ section: section.id, name: sectionName, count }),
      },
    ]
  }
  const panelEntries: MenuEntry[] = [
    { type: 'item', label: t`添加品种…`, onSelect: onAdd },
    ...(virtual ? [] : [{ type: 'item', label: t`添加分组`, onSelect: () => addSection() } satisfies MenuEntry]),
    { type: 'item', label: t`管理列表…`, onSelect: () => ctx.openPanelDialog('lists') },
    { type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() },
  ]
  // 列宽按设置的比例分，每列有放得下自己内容的最小宽度（日期 10 个字、市值带「亿」要宽一些）；总宽超出面板时表横着滚，列不重叠。
  // 最小宽度按 12px 数字字体下内容的实际宽度加两侧 8px 内边距取整，待定（返工时在 Chrome 里量，无出处）。
  // 小图列（#2978）：分时 112（开竞价窄栏时它占 24，连续竞价那一段还剩 80 多像素，240 分钟一像素不到三分钟）、日 K 84（60 根一根 1.4 像素，实体至少 1 像素）。
  // 品种与涨跌两列可由样式里的 --wl-symbol-min、--wl-change-min 压窄（交易栏的窄面板）。
  const columnMin = (id: string) => {
    const px = `${COLUMN_MIN[id] ?? 76}px`
    return id === 'symbol' || id === 'change' ? `var(--wl-${id}-min, ${px})` : px
  }
  const widths = columns.map((column) => columnMin(column.id))
  const template = columns.map((column, i) => `minmax(${widths[i]}, ${column.width}fr)`).join(' ')
  const minWidth = paired ? 0 : `calc(${widths.join(' + ')})`
  const listName = watchlistName(list)
  const moveUpKeys = hotkeyText('watchlist.moveUp')
  const moveDownKeys = hotkeyText('watchlist.moveDown')
  const menuKeys = hotkeyText('watchlist.contextMenu')
  const finKeys = hotkeyText('watchlist.finInfo')
  const selectedCount = order.filter((ref) => selection.selected.has(ref)).length
  // 行号（aria-rowindex）：列头是 1，标题行和品种行接着往下数，折叠的组只数标题行。
  const firstRowOf: number[] = []
  let nextRow = 2
  for (const group of groups) {
    firstRowOf.push(nextRow)
    nextRow += (group.section ? 1 : 0) + (group.section?.collapsed ? 0 : group.rows.length)
  }
  const rowCount =
    1 +
    groups.reduce(
      (sum, group) => sum + (group.section ? 1 : 0) + (group.section?.collapsed ? 0 : group.rows.length),
      0,
    ) +
    (showSummary ? 1 : 0)

  const start = windowed ? Math.min(span.start, itemKeys.length) : 0
  const end = windowed ? Math.min(Math.max(span.end, start), itemKeys.length) : itemKeys.length

  const renderRow = (row: WatchRow, index: number) => {
    const selected = selection.selected.has(row.ref)
    const venue = row.venue ? venueById(row.venue) : undefined
    const venueName = venue ? translateText(venue.name) : (row.venue ?? '')
    const shortName = row.name?.split(/ · |[（(]/, 1)[0]
    const instrumentLabel = row.name ? row.name + ' · ' + venueName : venueName
    const quote = references.get(row.ref)
    const hasChange = columns.some((column) => column.id === 'change')
    const reference = quote === undefined ? null : referenceCell(row, quote, instrumentLabel || row.ref)
    const flash = flashes.get(row.ref)
    const classes = [
      'kc-wl-row',
      'k-row-host',
      selected ? 'is-selected' : '',
      row.ref === cursor ? 'is-cursor' : '',
      row.ref === opened ? 'is-opened' : '',
      fired.has(row.ref) ? 'is-fired' : '',
      dragging?.includes(row.ref) ? 'is-dragging' : '',
      dropMark({ ref: row.ref }) ? `is-drop-${dropMark({ ref: row.ref })}` : '',
    ]
      .filter(Boolean)
      .join(' ')
    const bells = armed.get(row.ref) ?? 0
    const rowFlag = flagOf(lists, row.ref)
    // 还在哪些别的有颜色列表里（W12）：当前列表自己的颜色每行一样，不画
    const rowColors = colorsOf(lists, row.ref, virtual ? undefined : list.id)
    // 合并行背后是几个市场，不标
    const dailyEntry = row.members ? null : (daily?.of(row.ref) ?? null)
    const alsoIn = rowColors.map((item) => watchlistName(item.list)).join(t`、`)
    return (
      <div
        key={row.ref}
        id={rowId(row.ref)}
        data-ref={row.ref}
        role="row"
        aria-rowindex={index}
        aria-selected={selected}
        className={classes}
        draggable={canDrag}
        onClick={(event) => onRowClick(event, row.ref)}
        onDoubleClick={aggregated ? undefined : (event) => preview(row.ref, event.currentTarget)}
        onDragStart={(event) => onDragStart(event, row.ref)}
        onDragEnd={endDrag}
        onDragOver={(event) => onDragOver(event, { ref: row.ref })}
        onDrop={(event) => onDrop(event, { ref: row.ref })}
      >
        {columns.map((column) => {
          const columnId = column.id as ColumnId
          if (columnId === 'symbol') {
            const details = row.name ? row.name + ' · ' + symbolTip(row.ref, row) : symbolTip(row.ref, row)
            const useVenueLogo = !!venue && !!row.category && row.category !== 'crypto'
            return (
              <div key={column.id} role="gridcell" className="kc-wl-symbol" title={details}>
                {row.ref === opened && (
                  <motion.span
                    aria-hidden="true"
                    className="kc-wl-opened-marker"
                    layoutId={id}
                    layout="position"
                    layoutDependency={opened}
                    transition={snappy}
                  />
                )}
                {showLogo && (
                  <span className="kc-wl-logo">
                    {useVenueLogo ? (
                      <VenueLogo venue={venue} size={paired ? 24 : comfortable ? 22 : 18} />
                    ) : row.base ? (
                      <AssetIcon base={row.base} size={paired ? 24 : comfortable ? 22 : 18} />
                    ) : (
                      <span className="kc-wl-logo-blank" />
                    )}
                    {comfortable && venue && !useVenueLogo && (
                      <span className="kc-wl-venue-mark">
                        <VenueLogo venue={venue} size={comfortable ? 11 : 9} />
                      </span>
                    )}
                  </span>
                )}
                <Stack className="kc-wl-name" gap="space-1">
                  <span className="kc-wl-pair">
                    <span className="kc-wl-pair-text">
                      {/* 名字就是 row.code（永续带 .P，跟图表、市场深度同一个来源，#1645）；基础币加粗，后面的计价币与 .P 是正常粗细。 */}
                      {row.base && row.code.startsWith(row.base) ? (
                        <>
                          <b>{row.base}</b>
                          {row.code.slice(row.base.length)}
                        </>
                      ) : (
                        <b>{row.code}</b>
                      )}
                      {comfortable && <Badges instrument={row} />}
                      {row.members && (
                        <i
                          className="kc-wl-merged"
                          title={t({
                            message: `${plural(row.members.length, { other: '合并了 # 个市场' })}`,
                            context: 'tooltip',
                          })}
                        >
                          ×{row.members.length}
                        </i>
                      )}
                    </span>
                    {/* 永续的 P 已经写在名字后面（.P），不再重复一个字母徽标；别的产品类型照旧。 */}
                    {reference
                      ? !hasChange && (
                          <span className="kc-wl-type" title={reference.title}>
                            {reference.label}
                          </span>
                        )
                      : row.product && (
                          <>
                            {comfortable && row.product !== 'perp' && (
                              <i className="kc-wl-type" aria-hidden="true">
                                {MARKET_LETTER[row.product]}
                              </i>
                            )}
                            <span className="kc-visually-hidden">{translateText(productName(row.product))}</span>
                          </>
                        )}
                    {rowFlag && (
                      <span className={`kc-wl-flag is-flag-${rowFlag}`} title={flagName(rowFlag)}>
                        <Flag aria-hidden="true" />
                        <span className="kc-visually-hidden">{flagName(rowFlag)}</span>
                      </span>
                    )}
                    {rowColors.length > 0 && (
                      <span className="kc-wl-colors" title={t({ message: `也在：${alsoIn}`, context: 'tooltip' })}>
                        {rowColors.slice(0, 3).map((item) => (
                          <i key={item.list.id} className={`kc-list-dot is-flag-${item.color}`} aria-hidden="true" />
                        ))}
                        {rowColors.length > 3 && <small>+{rowColors.length - 3}</small>}
                        <span className="kc-visually-hidden">{t`也在：${alsoIn}`}</span>
                      </span>
                    )}
                    {dailyEntry && <DailyStatusTag entry={dailyEntry} onRetry={() => daily?.retry(row.ref)} />}
                    {bells > 0 && (
                      <span
                        className="kc-wl-bell"
                        title={t({ message: `${plural(bells, { other: '# 条提醒生效中' })}`, context: 'tooltip' })}
                      >
                        <Bell aria-hidden="true" />
                        {bells}
                        <span className="kc-visually-hidden"> {t`${plural(bells, { other: '条提醒' })}`}</span>
                      </span>
                    )}
                  </span>
                  {(paired || comfortable) && (
                    <small title={instrumentLabel}>
                      {paired ? row.name || (row.base && assetName(row.base)) || venueName : (shortName ?? venueName)}
                    </small>
                  )}
                </Stack>
              </div>
            )
          }
          if (isChartColumn(columnId)) {
            const source = sourceOf?.(row.ref) ?? null
            return (
              <div key={column.id} role="gridcell" className="kc-wl-chart">
                {columnId === 'intraday' ? (
                  <MiniIntraday
                    view={view}
                    index={index}
                    symbol={row.ref}
                    venue={row.venue}
                    source={source}
                    prevClose={row.data?.prevClose ?? null}
                    limitUp={row.limit?.up ?? null}
                    limitDown={row.limit?.down ?? null}
                    precision={row.precision}
                    axis={intradayAxis}
                    auction={auctionPane}
                  />
                ) : (
                  <MiniDaily
                    view={view}
                    index={index}
                    symbol={row.ref}
                    source={source}
                    count={dailyBars}
                    precision={row.precision}
                    last={row.data?.last ?? null}
                    prevClose={row.data?.prevClose ?? null}
                  />
                )}
              </div>
            )
          }
          if (isFinColumn(columnId)) {
            const shown = cell(row, columnId)
            const active = finOpen && finAt.ref === row.ref && finAt.column === columnId
            // 报告期旧的标记只标有数的格。
            const stale = row.fin?.stale === true && row.fin.cells[columnId].value !== null
            const classes = [
              'kc-wl-num is-fin',
              shown.tone ? `is-${shown.tone}` : '',
              shown.muted ? 'is-muted' : '',
              stale ? 'is-stale' : '',
              active ? 'is-tip' : '',
            ]
              .filter(Boolean)
              .join(' ')
            const value = <span className="kc-wl-value">{shown.text}</span>
            return (
              <div
                key={column.id}
                role="gridcell"
                className={classes}
                data-fin={columnId}
                {...hoverProps(
                  (event) => {
                    if (event.pointerType !== 'touch')
                      finLater({ ref: row.ref, column: columnId, keyboard: false }, finOpen ? 0 : HOVER_OPEN_MS)
                  },
                  (event) => {
                    if (event.pointerType !== 'touch') finLater(null, HOVER_CLOSE_MS)
                  },
                )}
              >
                {active ? <PopoverAnchor asChild>{value}</PopoverAnchor> : value}
              </div>
            )
          }
          if (reference && columnId === 'change') {
            return (
              <div key={column.id} role="gridcell" className="kc-wl-num">
                <span className="kc-wl-type" title={reference.title}>
                  {reference.label}
                </span>
              </div>
            )
          }
          const { text, tone, title } = reference && columnId === 'price' ? reference : cell(row, columnId)
          const flashClass = columnId === 'price' && flash ? ` is-flash-${flash.up ? 'up' : 'down'}` : ''
          return (
            <div key={column.id} role="gridcell" className={`kc-wl-num${tone ? ` is-${tone}` : ''}`} title={title}>
              <span
                key={columnId === 'price' ? flash?.seq : undefined}
                className={`kc-wl-value${flashClass}`}
                onAnimationEnd={flash ? () => done(row.ref) : undefined}
              >
                {text}
              </span>
            </div>
          )
        })}
      </div>
    )
  }

  const tip =
    finOpen && finAt
      ? finRow.fin
        ? finTip(finAt.column, finRow.fin, finRow.data?.last ?? null)
        : finTipMissing(finAt.column, finRow.finWhy ?? dashHint(finAt.column))
      : null
  return (
    <Popover
      open={finOpen}
      onOpenChange={(next) => {
        if (!next) finLater(null, 0)
      }}
    >
      <ContextMenu onOpenChange={setMenuOpen}>
        <ContextMenuTrigger asChild>
          <div
            ref={tableRef}
            tabIndex={0}
            role="grid"
            aria-multiselectable="true"
            aria-rowcount={rowCount}
            aria-label={t`「${listName}」↑↓开图，Enter 开，Delete 删，${moveUpKeys}或${moveDownKeys}移，Shift/Ctrl 选，右键或 ${menuKeys}开${finColumns.length ? t`，${finKeys} 看财务格的出处` : ''}`}
            aria-activedescendant={cursor !== null ? rowId(cursor) : undefined}
            aria-describedby={finOpen ? finCardId : undefined}

            className={`kc-wl-grid${paired ? ' is-paired' : ''}${comfortable ? '' : ' is-compact'}`}
            data-group={ctx.instance.group ?? ''}
            style={{ gridTemplateColumns: paired ? 'minmax(0,1fr) auto auto auto' : template, minWidth }}
            onKeyDown={onKeyDown}
            onContextMenu={onMenu}
          >
            <div role="row" aria-rowindex={1} className="kc-wl-head" hidden={standard}>
              {columns.map((column) => {
                if (paired && column.id !== 'symbol') return null
                const sorted = list.sort?.column === column.id ? list.sort : null
                const columnId = column.id as ColumnId
                if (isChartColumn(columnId)) {
                  // 小图列不排序：点列头换分时的纵轴、日 K 的根数（设置里也能改）。
                  const intraday = columnId === 'intraday'
                  const mode = intraday
                    ? intradayAxis === 'limit'
                      ? t({ message: '涨跌停', context: '分时纵轴' })
                      : t({ message: '自适应', context: '分时纵轴' })
                    : String(dailyBars)
                  return (
                    <div key={column.id} role="columnheader" className="kc-wl-col is-chart">
                      <button
                        type="button"
                        data-testid={`wl-chart-head-${columnId}`}
                        onClick={() => {
                          ctx.dispatch(
                            intraday
                              ? { type: 'set', key: 'intradayAxis', value: intradayAxis === 'limit' ? 'auto' : 'limit' }
                              : { type: 'set', key: 'dailyBars', value: dailyBars === 60 ? '20' : '60' },
                          )
                          tableRef.current?.focus()
                        }}
                        title={
                          intraday
                            ? t({
                                message:
                                  '分时纵轴：点一下在「自适应」与「涨跌停对称」之间换（涨跌停对称时上下沿是涨停价、跌停价）',
                                context: 'tooltip',
                              })
                            : t({ message: '日 K 小图：点一下在近 20 根与近 60 根之间换', context: 'tooltip' })
                        }
                      >
                        {label(column.id)}
                        <span className="kc-wl-col-mode">{mode}</span>
                      </button>
                    </div>
                  )
                }
                return (
                  <div
                    key={column.id}
                    role="columnheader"
                    aria-sort={sorted ? (sorted.descending ? 'descending' : 'ascending') : 'none'}
                    className={`kc-wl-col${column.id === 'symbol' ? '' : ' is-end'}`}
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      className={sorted ? 'is-sorted' : undefined}
                      onClick={() => {
                        sortBy(columnId)
                        tableRef.current?.focus()
                      }}
                      title={t({
                        message: `${label(column.id)}：点一下排序，再点反过来，第三下回到加进来的顺序`,
                        context: 'tooltip',
                      })}
                    >
                      {label(column.id)}
                      {sorted && (
                        <span className="kc-sort-mark" aria-hidden="true">
                          {sorted.descending ? '▼' : '▲'}
                        </span>
                      )}
                    </Button>
                  </div>
                )
              })}
              {paired && (
                <div role="columnheader" className="kc-wl-col is-end">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="sm" type="button">
                        {list.sort && list.sort.column !== 'symbol' ? label(list.sort.column) : t`视图排序`}
                        {<ChevronDown size={14} />}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {columns.map(({ id }) => (
                        <DropdownMenuItem key={id} onSelect={() => sortBy(id as ColumnId)}>
                          {label(id)}
                          {list.sort?.column === id && (list.sort.descending ? '▼' : '▲')}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            </div>
            {windowed && start > 0 && (
              <div
                role="presentation"
                className="kc-wl-gap"
                style={{ gridColumn: '1 / -1', height: itemTops[start] }}
              />
            )}
            {groups
              .flatMap((group, g) => [
                ...(group.section
                  ? [
                      <WatchlistSectionRow
                        key={`section-${group.section.id}`}
                        section={group.section}
                        total={group.total}
                        average={group.average}
                        stat={{ key: statKey, stats: group.stats }}
                        rowIndex={firstRowOf[g]}
                        columns={columns.map((column) => column.id)}
                        editing={editing === group.section.id}
                        drop={dropMark({ section: group.section.id })}
                        onToggle={() =>
                          group.section &&
                          act({
                            type: 'collapseSection',
                            list: list.id,
                            section: group.section.id,
                            collapsed: !group.section.collapsed,
                          })
                        }
                        onStartEdit={() => group.section && setEditing(group.section.id)}
                        onRename={(name) => {
                          if (!group.section) return false
                          const ok = act({ type: 'renameSection', list: list.id, section: group.section.id, name }).ok
                          if (ok) {
                            setEditing(null)
                            tableRef.current?.focus()
                          }
                          return ok
                        }}
                        onCancelEdit={() => setEditing(null)}
                        onDragOver={(event) => group.section && onDragOver(event, { section: group.section.id })}
                        onDrop={(event) => group.section && onDrop(event, { section: group.section.id })}
                      />,
                    ]
                  : []),
                ...(group.section?.collapsed ? [] : group.rows).map(
                  (row, k) => () => renderRow(row, firstRowOf[g] + (group.section ? 1 : 0) + k),
                ),
              ])
              .slice(start, end)
              .map((item) => (typeof item === 'function' ? item() : item))}
            {windowed && end < itemKeys.length && (
              <div
                role="presentation"
                className="kc-wl-gap"
                style={{ gridColumn: '1 / -1', height: itemTops[itemKeys.length] - itemTops[end] }}
              />
            )}
            {showSummary && (
              <div role="row" aria-rowindex={rowCount} className="kc-wl-sum">
                {columns.map((column) => {
                  const columnId = column.id as ColumnId
                  if (columnId === 'symbol')
                    return (
                      <div key={column.id} role="gridcell" className="kc-wl-symbol">
                        <button
                          type="button"
                          className="kc-wl-sum-stat"
                          title={t({ message: '汇总方式：点一下换 Min、Max、Avg、Median', context: 'tooltip' })}
                          onClick={(event) => {
                            event.stopPropagation()
                            ctx.dispatch({ type: 'set', key: 'summaryStat', value: nextStat(stat) })
                          }}
                        >
                          Σ {SUMMARY_LABEL[stat]}
                        </button>
                      </div>
                    )
                  if (isChartColumn(columnId)) return <div key={column.id} role="gridcell" className="kc-wl-chart" />
                  const value = SUMMARY_COLUMNS.includes(columnId) ? summarize(rows, columnId, stat) : null
                  const text =
                    value === null
                      ? '—'
                      : columnId === 'change'
                        ? formatChange(value)
                        : columnId === 'funding'
                          ? formatFunding(value)
                          : formatAmount(value)
                  return (
                    <div key={column.id} role="gridcell" className="kc-wl-num">
                      <span className="kc-wl-value">{text}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent
          aria-label={menuOn === 'rows' ? t`自选行菜单` : typeof menuOn === 'object' ? t`自选分组菜单` : t`自选菜单`}
        >
          <MenuEntries
            entries={
              typeof menuOn === 'object'
                ? sectionEntries(menuOn.section)
                : menuOn === 'rows' && targets().length
                  ? virtual
                    ? virtualEntries(targets())
                    : rowEntries(targets())
                  : panelEntries
            }
          />
        </ContextMenuContent>
        <span className="kc-visually-hidden" role="status">
          {selectedCount > 1 ? t`${plural(selectedCount, { other: '选了 # 行' })}` : ''}
        </span>
        {removing && (
          <RemoveSectionDialog
            name={removing.name}
            count={removing.count}
            onClose={() => setRemoving(null)}
            onConfirm={() => {
              const { section, name: sectionName, count } = removing
              setRemoving(null)
              act(
                { type: 'removeSection', list: list.id, section, withSymbols: true },
                t`已删分组「${sectionName}」和其中 ${plural(count, { other: '# 个品种' })}`,
              )
            }}
          />
        )}
      </ContextMenu>
      {tip && (
        <PopoverContent
          id={finCardId}
          role="tooltip"
          appearance={{ variant: 'bare' }}
          className="k-mat-overlay kc-numcard-pop"
          side="bottom"
          align="end"
          sideOffset={4}
          collisionPadding={8}
          data-testid="wl-fin-card"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onPointerEnter={() => clearTimeout(finTimer.current)}
          onPointerLeave={() => finLater(null, HOVER_CLOSE_MS)}
        >
          <SourcedNumberCard
            name={tip.name}
            value={tip.value}
            rows={tip.rows}
            notes={tip.notes}
            footer={finAt?.keyboard ? t`← → 换列 · ↑ ↓ 换行 · Esc 关` : t`键盘：在行上按 ${finKeys}`}
          />
        </PopoverContent>
      )}
    </Popover>
  )
}

/** 拖来的数据可能是别处拖进来的任何东西：不是字符串数组就当没有。 */
function droppedRefs(text: string): string[] {
  try {
    const value: unknown = JSON.parse(text)
    return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : []
  } catch {
    return []
  }
}
