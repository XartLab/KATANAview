// SPDX-License-Identifier: AGPL-3.0-only
import { useCanOpen } from './use-can-open'
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { textOf } from '../../i18n/text'
import { translateText } from '../../i18n/translate-message'
import { hotkeyKeys, hotkeyText, matchHotkey } from '../../hotkeys/match'
import { ContextMenu } from '@base-ui/react/context-menu'
import { useSelector } from '@tanstack/react-store'
import { Bell, Flag, StickyNote, X } from 'lucide-react'
import type { BaseUIEvent } from '@base-ui/react/types'
import { productName, venueById } from '@katanaview/market'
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
import { AssetIcon } from '../../ui/AssetIcon'
import { Badges } from '../../ui/Badges'
import { VenueLogo } from '../../ui/VenueLogo'
import { WatchlistSectionRow } from './WatchlistSectionRow'
import { resolveColumns } from '../kit/config'
import { usePanelHost } from '../kit/host'
import { MenuEntries } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import {
  FLAG_COLORS,
  flagOf,
  watchlistGroups,
  watchlistSections,
  type FlagColor,
  type Watchlist,
  type WatchlistAction,
} from '../kit/watchlists'
import {
  EMPTY_SELECTION,
  dropPlace,
  MARKET_LETTER,
  clickSelection,
  changeAmount,
  cursorAfterRemove,
  formatAmount,
  formatChangeAmount,
  formatChange,
  formatFunding,
  formatPrice,
  moveCursor,
  nextWrapping,
  nextSort,
  nextStat,
  priceMoves,
  summarize,
  SUMMARY_COLUMNS,
  SUMMARY_LABEL,
  SUMMARY_STATS,
  type ColumnId,
  type DropOver,
  type RowGroup,
  type Selection,
  type SummaryStat,
  type WatchRow,
} from '../kit/watchlist-model'
import { orderBlock, orderBlockText, stepPlace } from './watchlist-order'
import { autoGroupLabel, groupByOf } from './watchlist-filters'
import { watchlistName } from '../kit/watchlist-name'
import { flagName } from '../kit/watchlist-name'

// 自选的表（照 OpenMarket Watchlist）：一行一个品种，点列头排序（按列表各自记住）。键盘照它的键位表：
// ↑↓ 移一行并在图上打开、Home / End 到头到尾、Enter 打开、Delete / Backspace 移除、Esc 清掉选择；Shift / Ctrl 点选多行，
// 右键菜单对整个选择生效。「在图上打开」是换联动组里的品种（跟换品种走同一条 ctx.dispatch）。价格变了闪一下：涨绿、跌红。
// 语义是 ARIA grid：焦点停在表上，aria-activedescendant 指着键盘所在的那一行。
// 分组（#468，照 TradingView 自选的 section）：标题行插在组前，折叠的组只剩标题行；品种拖到别的行或标题行上换位置、进出分组
// （HTML 拖放，跟工作区标签一样），右键菜单里也能「移到分组」，键盘用户不靠拖。落点怎么算在 kit/watchlist-model.ts 的 dropPlace。
// 手动排顺序的键盘与菜单（#704，算法在 watchlist-order.ts）：Alt+↑↓ 挪选中的行，行菜单里也有上移、下移（不靠拖也能排）；
// 按列排序、搜索筛选、合并行时挡住并说为什么，筛选、合并时行也不能拖。改顺序走列表的 place 动作。

/** 没有数时悬停说为什么：读的时候才取字，切语言跟着变。 */
const dashHint = (column: ColumnId): string => {
  switch (column) {
    case 'symbol':
      return ''
    case 'price':
      return t({ message: '还没有价格：数据源没连，或者还没推过来', context: 'tooltip' })
    case 'changeAbs':
      return t({ message: '还没有 24 小时涨跌额：数据源没连，或者还没推过来', context: 'tooltip' })
    case 'change':
      return t({ message: '还没有 24 小时涨跌', context: 'tooltip' })
    case 'volume':
      return t({ message: '还没有 24 小时成交额', context: 'tooltip' })
    case 'oi':
      return t({ message: '数据源没给持仓量', context: 'tooltip' })
    case 'funding':
      return t({ message: '数据源没给资金费率', context: 'tooltip' })
  }
}

/** 一格的字与样子；没有的数写「—」，悬停说为什么。 */
function cell(row: WatchRow, column: ColumnId): { text: string; tone?: 'up' | 'down'; title?: string } {
  const data = row.data
  const dash = (title: string) => ({ text: '—', title })
  switch (column) {
    case 'symbol':
      return { text: row.code }
    case 'price':
      return data ? { text: formatPrice(data.last, row.precision) } : dash(dashHint('price'))
    case 'changeAbs': {
      if (!data) return dash(dashHint('changeAbs'))
      const amount = changeAmount(data)
      // 颜色跟同一行的涨跌%一致（同一个符号来源）。
      const tone = data.changePercent > 0 ? 'up' : data.changePercent < 0 ? 'down' : undefined
      return amount === null
        ? dash(t({ message: '算不出涨跌额：数据源没给，涨跌幅又不能倒推出 24 小时前的价', context: 'tooltip' }))
        : { text: formatChangeAmount(amount, row.precision), tone }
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
  tableRef: RefObject<HTMLDivElement | null>
  onAdd: () => void
  /** 改列表的结果说一句（复制、挪到别的列表放不下这种失败不能悄悄地）。 */
  onMessage: (message: string, bad: boolean) => void
  /** 搜索或筛选开着：看到的不是整张列表，不能手动排顺序。 */
  filtered: boolean
}

/** 拖动中的品种的 MIME：只认自己表里拖出来的，别的东西拖进来不接。 */
const DRAG_TYPE = 'application/x-katana-watchlist'

const noop = () => {}

export function WatchlistTable({ ctx, list, lists, groups, tableRef, onAdd, onMessage, filtered }: Props) {
  useLingui()
  const host = usePanelHost()
  const notes = useSelector(host.store, (state) => state.prefs.symbolNotes)
  const id = useId()
  /** 全部显示出来的行（折叠的组也算）：汇总、闪烁用它。 */
  const rows = groups.flatMap((group) => group.rows)
  /** 看得见的行（折叠的组不算）：键盘、多选按这个顺序走。 */
  const order = groups.flatMap((group) => (group.section?.collapsed ? [] : group.rows.map((row) => row.ref)))
  const opened = ctx.instance.symbol
  const [selection, setSelection] = useState<Selection>(() => ({
    ...EMPTY_SELECTION,
    cursor: opened !== null && order.includes(opened) ? opened : null,
  }))
  const [menuOn, setMenuOn] = useState<'rows' | 'panel' | { section: string }>('panel')
  /** 正在改名的分组。 */
  const [editing, setEditing] = useState<string | null>(null)
  /** 拖动中的品种与指针所在的落点（画横线用）。 */
  const [dragging, setDragging] = useState<string[] | null>(null)
  const [over, setOver] = useState<DropOver | null>(null)
  const { flashes, done } = usePriceFlash(rows)
  const alertBook = useSelector(host.store, (state) => state.prefs.alerts)
  // 照 OpenMarket：有生效告警的行带铃铛和条数；告警刚触发的那一行亮一下。
  const armed = new Map<string, number>()
  for (const alert of alertBook.alerts)
    if (alert.status === 'active') armed.set(alert.symbol, (armed.get(alert.symbol) ?? 0) + 1)
  // 亮不亮看告警触发了多久，要读当下的时间；行情每秒都在重画，过了 3 秒下一次重画就不亮了（亮本身是 CSS 动画，只播 3 秒）。
  // oxlint-disable-next-line react/purity
  const now = Date.now()
  const fired = new Set(alertBook.log.filter((item) => now - item.at < FIRED_MS).map((item) => item.symbol))
  /** 键盘打开菜单时自己发的那个 contextmenu：落在表本身上，但菜单对行生效（鼠标点在空白处是面板的菜单）。 */
  const keyboardMenu = useRef(false)
  /** 上次按菜单键、Shift+F10 的时刻。 */
  const menuKeyAt = useRef(-Infinity)
  const comfortable = ctx.settings.density !== 'compact'
  // 标准行（照 TradingView）：不带列头，一行只写品种、价格、涨跌。
  const standard = ctx.settings.layout === 'standard'
  const showLogo = ctx.settings.logo !== false
  const columns = resolveColumns(ctx.spec.columns, ctx.instance.config.columns).filter(
    (column) => column.visible && (!standard || ['symbol', 'price', 'changeAbs', 'change'].includes(column.id)),
  )
  const stat: SummaryStat = SUMMARY_STATS.find((item) => item === ctx.settings.summaryStat) ?? 'avg'
  const showSummary = ctx.settings.summary !== false
  // 合并行背后有几个市场：删除、复制、移动对它们一起生效。
  const expand = (refs: readonly string[]) =>
    refs.flatMap((ref) => rows.find((row) => row.ref === ref)?.members ?? [ref])
  /** 列头悬停里写的口径：这几列是 24 小时滚动的，不占列头。 */
  const caliber = (column: string): string =>
    column === 'changeAbs' || column === 'change' || column === 'volume'
      ? t({ message: '24 小时', context: 'tooltip' })
      : ''
  const label = (column: string) => {
    const spec = ctx.spec.columns?.find((item) => item.id === column)
    return spec ? textOf(spec.label) : column
  }
  const cursor = selection.cursor !== null && order.includes(selection.cursor) ? selection.cursor : null
  const rowId = (ref: string) => `${id}-${order.indexOf(ref)}`
  // 手动排顺序挡不挡：列表按列排着、合并行、搜索筛选开着时不能用键盘与菜单排；拖行在按列排着时只换分组（dropPlace），所以不看排序。
  const aggregated = ctx.settings.rowMode === 'aggregated'
  // 分组方式是资产类、交易所时组由程序算，不分组时列表里自己建的分组被藏起来：这两种情况里看到的先后不是列表里的先后，不能排。
  const groupBy = groupByOf(ctx)
  const grouped =
    groupBy === 'assetClass' || groupBy === 'venue' || (groupBy === 'none' && watchlistSections(list).length > 0)
  const block = orderBlock({ sorted: list.sort !== null, filtered, aggregated, grouped })
  const canDrag = !filtered && !aggregated && !grouped

  // 换列表时选择清掉：父组件按列表给这张表换 key，状态从头来。
  // 面板外换了品种，键盘也挪到那一行：跟上一次的品种比，在渲染时调整。
  const [followed, setFollowed] = useState(opened)
  if (opened !== followed) {
    setFollowed(opened)
    if (opened !== null && order.includes(opened))
      setSelection((current) => (current.cursor === opened ? current : { ...current, cursor: opened, anchor: opened }))
  }
  const scrollTo = useEffectEvent((ref: string) =>
    document.getElementById(rowId(ref))?.scrollIntoView({ block: 'nearest' }),
  )
  // 只在键盘所在的行变了时滚过去：行情每秒重画，不能每次都把用户滚开的表拉回来。手动顺序里键盘那一行被挪了位置（Alt+↑↓）也跟过去；
  // 按列排序时行情会把行换来换去，不跟。
  const cursorAt = block === null && cursor !== null ? order.indexOf(cursor) : -1
  useEffect(() => {
    if (cursor !== null) scrollTo(cursor)
  }, [cursor, cursorAt])

  const canOpen = useCanOpen(ctx)
  const open = (ref: string) => {
    if (ref !== opened) ctx.dispatch({ type: 'openSymbol', symbol: ref })
  }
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
    onMessage(t`已从「${listName}」移除 ${plural(count, { other: '# 个' })}`, false)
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
    const refs = dragging ?? (JSON.parse(event.dataTransfer.getData(DRAG_TYPE)) as string[])
    endDrag()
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
    if (action === 'watchlist.moveUp' || action === 'watchlist.moveDown') {
      event.preventDefault()
      nudge(action === 'watchlist.moveUp' ? 'up' : 'down')
      return
    }
    if (action === 'watchlist.flag') {
      // 照 TradingView 的 Alt+Enter（Flag/Unflag）：有旗就摘，没旗就插红旗（色点里的第一种）。
      event.preventDefault()
      const refs = targets()
      if (refs.length) flag(refs, flagged(refs) === null ? FLAG_COLORS[0] : null)
      return
    }
    if (action === 'watchlist.nextSymbol') {
      event.preventDefault()
      const next = nextWrapping(order, cursor)
      if (next === null) return
      setSelection({ selected: new Set([next]), anchor: next, cursor: next })
      open(next)
      return
    }
    if (action === 'watchlist.openLists') {
      event.preventDefault()
      ctx.openPanelDialog('lists')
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
      // 这是按键处理里，不在渲染里：React Compiler 在这个组件里把它当成渲染时调用（加了 Alt+↑↓ 之后才报，误报）。
      // oxlint-disable-next-line react/purity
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
    if (event.key === 'Escape' && selection.selected.size > 0) {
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
  const onMenu = (event: BaseUIEvent<MouseEvent<HTMLElement>>) => {
    // 有的平台按菜单键时浏览器自己还会再发一个 contextmenu（松开时）：菜单已经在键盘那一行下面打开了，这一个不要，
    // 也不弹浏览器自己的菜单。
    if (event.nativeEvent.isTrusted && performance.now() - menuKeyAt.current < 1000) {
      event.preventDefault()
      event.preventBaseUIHandler()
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
  // 行的右键菜单，次序照 TradingView 自选（tradingview.com/chart，2026-11-11 实操右键一行）：最上面 Flag/Unflag 一行加七个色点，
  // 然后 加到列表 ›、笔记，分隔线，添加分组、添加品种。它没有的（移到列表 / 分组、上下移、提醒、移除、在图上打开）排在后面。
  // 「加到对比」没做：要给图表面板发动作，另算。
  const rowEntries = (refs: readonly string[]): MenuEntry[] => {
    const all = rowEntriesAll(refs)
    const pick = (label: string): MenuEntry[] =>
      all.filter((entry) => (entry.type === 'item' || entry.type === 'submenu') && entry.label === label)
    const current = flagged(refs)
    return [
      {
        type: 'swatches',
        label: refs.length === 1 ? t`旗标 ${codeOf(refs[0])}` : t`旗标`,
        keys: hotkeyKeys('watchlist.flag'),
        options: FLAG_COLORS.map((color) => ({
          label: flagName(color),
          className: `is-flag-${color}`,
          checked: current === color,
          // 再点已有的那种颜色就摘掉（Flag/Unflag）。
          onSelect: () => flag(refs, current === color ? null : color),
        })),
      },
      { type: 'separator' },
      ...pick(t`复制到列表`).map((entry): MenuEntry =>
        entry.type === 'submenu' ? { ...entry, label: t`加到列表` } : entry,
      ),
      ...pick(t`笔记…`),
      ...pick(t`添加提醒…`),
      { type: 'separator' },
      ...pick(t`在上面加分组`),
      { type: 'item', label: t`添加品种…`, onSelect: onAdd },
      { type: 'separator' },
      ...pick(t`移到列表`),
      ...pick(t`移到分组`),
      ...pick(t`上移一行`),
      ...pick(t`下移一行`),
      ...pick(t`在图上打开`),
      { type: 'separator' },
      ...all.filter((entry) => entry.type === 'item' && entry.keys === hotkeyKeys('watchlist.remove')),
    ]
  }
  const codeOf = (ref: string) => groups.flatMap((group) => group.rows).find((row) => row.ref === ref)?.code ?? ref
  const rowEntriesAll = (refs: readonly string[]): MenuEntry[] => [
    {
      type: 'item',
      label: t`在图上打开`,
      hint: canOpen ? undefined : t`没有图表`,
      disabled: refs.length !== 1,
      onSelect: () => open(refs[0]),
    },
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
        onSelect: () =>
          act(
            { type: 'removeSection', list: list.id, section: section.id, withSymbols: true },
            t`已删分组「${sectionName}」和其中 ${plural(count, { other: '# 个品种' })}`,
          ),
      },
    ]
  }
  const panelEntries: MenuEntry[] = [
    { type: 'item', label: t`添加品种…`, onSelect: onAdd },
    { type: 'item', label: t`添加分组`, onSelect: () => addSection() },
    { type: 'item', label: t`管理列表…`, onSelect: () => ctx.openPanelDialog('lists') },
    { type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() },
  ]
  // 列宽按设置的比例分；窄到放不下最小宽度时表横着滚（OpenMarket 是把放不下的列收进 +N，第二版再说）。
  const template = columns
    // 照 TradingView 自选（tradingview.com/chart，2026-11-11 实操）：品种一列吃掉剩下的宽度，数值列只占内容的宽、靠右挤在一起，
    // 不按比例摊开。最小宽 120 / 72 是原来 140 / 76 收窄的，原型定的，待用户看过。
    .map((column) => (column.id === 'symbol' ? 'minmax(120px, 1fr)' : 'minmax(72px, max-content)'))
    .join(' ')
  // 标准行只有两格：品种一格吃掉剩下的宽度，报价一格只占内容的宽。
  const gridTemplate = standard ? 'minmax(120px, 1fr) max-content' : template
  const listName = watchlistName(list)
  const moveUpKeys = hotkeyText('watchlist.moveUp')
  const moveDownKeys = hotkeyText('watchlist.moveDown')
  const menuKeys = hotkeyText('watchlist.contextMenu')
  const selectedCount = order.filter((ref) => selection.selected.has(ref)).length
  // 行号（aria-rowindex）：列头是 1，标题行和品种行接着往下数，折叠的组只数标题行。
  let rowIndex = 1
  const rowCount =
    1 +
    groups.reduce(
      (sum, group) => sum + (group.section || group.auto ? 1 : 0) + (group.section?.collapsed ? 0 : group.rows.length),
      0,
    ) +
    (showSummary ? 1 : 0)

  const renderRow = (row: WatchRow, index: number) => {
    const selected = selection.selected.has(row.ref)
    const venue = row.venue ? venueById(row.venue) : undefined
    const flash = flashes.get(row.ref)
    const classes = [
      'kc-wl-row',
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
    // 标准行（照 TradingView 自选不开 Table view 时的样子，用户 2026-11-11 给的截图）：一行两层，左边旗标、圆图标、代码在上名称在下，
    // 右边现价在上、涨跌额与涨跌幅在下；选中的行是一圈描边。只有品种、现价、涨跌三样，别的列在表格样式里看。
    if (standard) {
      const price = cell(row, 'price')
      const amount = cell(row, 'changeAbs')
      const change = cell(row, 'change')
      const flashClass = flash ? ` is-flash-${flash.up ? 'up' : 'down'}` : ''
      const described = [
        row.base && row.quote ? `${row.base} / ${row.quote}` : null,
        row.product ? translateText(productName(row.product)) : null,
        venue ? translateText(venue.name) : row.venue,
      ]
        .filter(Boolean)
        .join(' · ')
      return (
        <div
          key={row.ref}
          id={rowId(row.ref)}
          data-ref={row.ref}
          role="row"
          aria-rowindex={index}
          aria-selected={selected}
          className={`${classes} is-card`}
          draggable={canDrag}
          onClick={(event) => onRowClick(event, row.ref)}
          onDragStart={(event) => onDragStart(event, row.ref)}
          onDragEnd={endDrag}
          onDragOver={(event) => onDragOver(event, { ref: row.ref })}
          onDrop={(event) => onDrop(event, { ref: row.ref })}
        >
          <div role="gridcell" className="kc-wl-card-symbol" title={described}>
            <span className={`kc-wl-card-flag${rowFlag ? ` is-flag-${rowFlag}` : ''}`} aria-hidden="true">
              {rowFlag && <Flag />}
            </span>
            {showLogo && (
              <span className="kc-wl-logo">
                {row.base ? <AssetIcon base={row.base} size={28} /> : <span className="kc-wl-logo-blank" />}
              </span>
            )}
            <span className="kc-wl-card-name">
              <span className="kc-wl-card-code">
                <b>{row.code}</b>
                <Badges instrument={row} />
                {notes[row.ref] !== undefined && (
                  <span className="kc-wl-note" title={notes[row.ref]}>
                    <StickyNote aria-hidden="true" />
                    <span className="kc-visually-hidden">{t`有笔记`}</span>
                  </span>
                )}
                {bells > 0 && (
                  <span
                    className="kc-wl-bell"
                    title={t({ message: `${plural(bells, { other: '# 条提醒生效中' })}`, context: 'tooltip' })}
                  >
                    <Bell aria-hidden="true" />
                    {bells}
                  </span>
                )}
              </span>
              <small>{described}</small>
            </span>
            <button
              type="button"
              tabIndex={-1}
              className="kc-wl-remove"
              aria-label={t`从列表移除：${row.code}`}
              title={t({ message: '从列表移除', context: 'tooltip' })}
              draggable={false}
              onClick={(event) => {
                event.stopPropagation()
                remove([row.ref])
              }}
            >
              <X aria-hidden="true" />
            </button>
          </div>
          <div role="gridcell" className="kc-wl-card-quote">
            <span
              key={flash?.seq}
              className={`kc-wl-card-last kc-wl-value${flashClass}`}
              onAnimationEnd={flash ? () => done(row.ref) : undefined}
            >
              {price.text}
            </span>
            <span className={`kc-wl-card-change${change.tone ? ` is-${change.tone}` : ''}`}>
              <span>{amount.text}</span>
              <span>{change.text}</span>
            </span>
          </div>
        </div>
      )
    }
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
        onDragStart={(event) => onDragStart(event, row.ref)}
        onDragEnd={endDrag}
        onDragOver={(event) => onDragOver(event, { ref: row.ref })}
        onDrop={(event) => onDrop(event, { ref: row.ref })}
      >
        {columns.map((column) => {
          const columnId = column.id as ColumnId
          if (columnId === 'symbol') {
            const details = [
              row.code,
              venue ? translateText(venue.name) : row.venue,
              row.product ? translateText(productName(row.product)) : null,
              row.quote ? t`计价 ${row.quote}` : null,
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <div key={column.id} role="gridcell" className="kc-wl-symbol" title={details}>
                {showLogo && (
                  <span className="kc-wl-logo">
                    {row.base ? (
                      <AssetIcon base={row.base} size={comfortable ? 22 : 18} />
                    ) : (
                      <span className="kc-wl-logo-blank" />
                    )}
                    {venue && (
                      <span className="kc-wl-venue-mark">
                        <VenueLogo venue={venue} size={comfortable ? 11 : 9} />
                      </span>
                    )}
                  </span>
                )}
                <span className="kc-wl-name">
                  <span className="kc-wl-pair">
                    <span className="kc-wl-pair-text">
                      {row.base && row.quote ? (
                        <>
                          <b>{row.base}</b>
                          {row.quote}
                        </>
                      ) : (
                        <b>{row.code}</b>
                      )}
                      <Badges instrument={row} />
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
                    {row.product && (
                      <>
                        <i className="kc-wl-type" aria-hidden="true">
                          {MARKET_LETTER[row.product]}
                        </i>
                        <span className="kc-visually-hidden">{translateText(productName(row.product))}</span>
                      </>
                    )}
                    {rowFlag && (
                      <span className={`kc-wl-flag is-flag-${rowFlag}`} title={flagName(rowFlag)}>
                        <Flag aria-hidden="true" />
                        <span className="kc-visually-hidden">{flagName(rowFlag)}</span>
                      </span>
                    )}
                    {notes[row.ref] !== undefined && (
                      <span className="kc-wl-note" title={notes[row.ref]}>
                        <StickyNote aria-hidden="true" />
                        <span className="kc-visually-hidden">{t`有笔记`}</span>
                      </span>
                    )}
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
                  {comfortable && <small>{venue ? translateText(venue.name) : (row.venue ?? '')}</small>}
                </span>
                {/* 悬停出的移除钮（照 TradingView 自选行悬停的 ×，tradingview.com/chart，2026-11-11 实操）：相对整行绝对定位，不占列；
                    只移这一行。键盘走 Delete，所以不进 Tab 顺序。 */}
                <button
                  type="button"
                  tabIndex={-1}
                  className="kc-wl-remove"
                  aria-label={t`从列表移除：${row.code}`}
                  title={t({ message: '从列表移除', context: 'tooltip' })}
                  draggable={false}
                  onClick={(event) => {
                    event.stopPropagation()
                    remove([row.ref])
                  }}
                >
                  <X aria-hidden="true" />
                </button>
              </div>
            )
          }
          const { text, tone, title } = cell(row, columnId)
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

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={
          <div
            ref={tableRef}
            tabIndex={0}
            role="grid"
            aria-multiselectable="true"
            aria-rowcount={rowCount}
            aria-label={t`自选「${listName}」：上下键挑一行并在图上打开，Enter 打开，Delete 移除，${moveUpKeys} 或 ${moveDownKeys} 上下挪，Shift 或 Ctrl 点选多行，右键或 ${menuKeys} 打开菜单`}
            aria-activedescendant={cursor !== null ? rowId(cursor) : undefined}
          />
        }
        className={`kc-wl-grid${standard ? ' is-cards' : comfortable ? '' : ' is-compact'}`}
        style={{ gridTemplateColumns: gridTemplate }}
        onKeyDown={onKeyDown}
        onContextMenu={onMenu}
      >
        <div role="row" aria-rowindex={1} className="kc-wl-head" hidden={standard}>
          {columns.map((column) => {
            const sorted = list.sort?.column === column.id ? list.sort : null
            const columnId = column.id as ColumnId
            return (
              <div
                key={column.id}
                role="columnheader"
                aria-sort={sorted ? (sorted.descending ? 'descending' : 'ascending') : 'none'}
                className={`kc-wl-col${column.id === 'symbol' ? '' : ' is-end'}`}
              >
                <button
                  type="button"
                  className={sorted ? 'is-sorted' : undefined}
                  onClick={() => {
                    sortBy(columnId)
                    tableRef.current?.focus()
                  }}
                  title={
                    caliber(column.id)
                      ? t({
                          message: `${label(column.id)}（${caliber(column.id)}）：点一下排序，再点反过来，第三下回到加进来的顺序`,
                          context: 'tooltip',
                        })
                      : t({
                          message: `${label(column.id)}：点一下排序，再点反过来，第三下回到加进来的顺序`,
                          context: 'tooltip',
                        })
                  }
                >
                  {label(column.id)}
                  {sorted && (
                    <span className="kc-sort-mark" aria-hidden="true">
                      {sorted.descending ? '▼' : '▲'}
                    </span>
                  )}
                </button>
              </div>
            )
          })}
        </div>
        {groups.map((group) => [
          group.auto && (
            <WatchlistSectionRow
              key={`auto-${group.auto.kind}-${group.auto.key}`}
              readOnly
              section={{
                type: 'section',
                id: `auto-${group.auto.key}`,
                name: autoGroupLabel(group.auto.kind, group.auto.key),
                collapsed: false,
              }}
              total={group.total}
              average={group.average}
              rowIndex={++rowIndex}
              columns={columns.map((column) => column.id)}
              editing={false}
              drop={null}
              onToggle={noop}
              onStartEdit={noop}
              onRename={() => false}
              onCancelEdit={noop}
              onDragOver={noop}
              onDrop={noop}
            />
          ),
          group.section && (
            <WatchlistSectionRow
              key={`section-${group.section.id}`}
              section={group.section}
              total={group.total}
              average={group.average}
              rowIndex={++rowIndex}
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
            />
          ),
          ...(group.section?.collapsed ? [] : group.rows).map((row) => renderRow(row, ++rowIndex)),
        ])}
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
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="kc-menu-positioner">
          <ContextMenu.Popup
            className="k-pop"
            aria-label={menuOn === 'rows' ? t`自选行菜单` : typeof menuOn === 'object' ? t`自选分组菜单` : t`自选菜单`}
          >
            <MenuEntries
              entries={
                typeof menuOn === 'object'
                  ? sectionEntries(menuOn.section)
                  : menuOn === 'rows' && targets().length
                    ? rowEntries(targets())
                    : panelEntries
              }
            />
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
      <span className="kc-visually-hidden" role="status">
        {selectedCount > 1 ? t`${plural(selectedCount, { other: '选了 # 行' })}` : ''}
      </span>
    </ContextMenu.Root>
  )
}
