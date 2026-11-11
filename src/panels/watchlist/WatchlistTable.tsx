// SPDX-License-Identifier: AGPL-3.0-only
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
  cursorAfterRemove,
  formatAmount,
  formatChange,
  formatChangeAmount,
  changeAmount,
  formatFunding,
  formatPrice,
  moveCursor,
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
import { rowBadges } from './row-badges'
import { useMinute } from './use-minute'
import { orderBlock, orderBlockText, stepPlace } from './watchlist-order'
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
      return t({ message: '还没有 24 小时涨跌额', context: 'tooltip' })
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
function cell(
  row: WatchRow,
  column: ColumnId,
): { text: string; tone?: 'up' | 'down'; tail?: 'up' | 'down'; title?: string } {
  const data = row.data
  const dash = (title: string) => ({ text: '—', title })
  switch (column) {
    case 'symbol':
      return { text: row.code }
    case 'price':
      // 价格末位按涨跌变色（照 TradingView 自选），涨跌看 24h 涨跌幅；平的不变色。
      return data
        ? {
            text: formatPrice(data.last, row.precision),
            tail: data.changePercent > 0 ? 'up' : data.changePercent < 0 ? 'down' : undefined,
          }
        : dash(dashHint('price'))
    case 'changeAbs': {
      const amount = data ? changeAmount(data) : null
      return data && amount !== null
        ? {
            text: formatChangeAmount(amount, row.precision),
            tone: data.changePercent > 0 ? 'up' : data.changePercent < 0 ? 'down' : undefined,
          }
        : dash(dashHint('changeAbs'))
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
  /** 分组依据不是「自定义分组」：标题行是算出来的（或没有），不能拖放、改名、删，列表里的顺序也看不出来。 */
  regrouped: boolean
  /** 折叠 / 展开一个自动分出来的组（不存进列表，由面板记）。 */
  onToggleAuto: (section: string) => void
}

/**
 * 各列的最小宽（px）：窄到放不下时表横着滚。品种 112 放得下 22px 的图标加一个短代码和两个小标；
 * 价格、涨跌额、涨跌幅按 TradingView 默认列量到的宽（2026-11-10，价格约 75、涨跌约 70、涨跌% 约 60）取整。其余列没量过，沿用原来的 76。
 */
const COLUMN_MIN: Partial<Record<string, number>> = { symbol: 112, price: 76, changeAbs: 64, change: 64 }

/** 拖动中的品种的 MIME：只认自己表里拖出来的，别的东西拖进来不接。 */
const DRAG_TYPE = 'application/x-katana-watchlist'
/** 拖分组标题行（整组一起挪，#1062）的 MIME。 */
const SECTION_DRAG_TYPE = 'application/x-katana-watchlist-section'

export function WatchlistTable({
  ctx,
  list,
  lists,
  groups,
  tableRef,
  onAdd,
  onMessage,
  filtered,
  regrouped,
  onToggleAuto,
}: Props) {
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
  /** 拖动中的分组与指针所在的分组（横线画在它的上边或下边）。 */
  const [draggingSection, setDraggingSection] = useState<string | null>(null)
  const [overSection, setOverSection] = useState<{ section: string; after: boolean } | null>(null)
  const { flashes, done } = usePriceFlash(rows)
  const minute = useMinute()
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
  const showName = ctx.settings.symbolText === 'name'
  const columns = resolveColumns(ctx.spec.columns, ctx.instance.config.columns).filter(
    (column) => column.visible && (!standard || ['symbol', 'price', 'change'].includes(column.id)),
  )
  const stat: SummaryStat = SUMMARY_STATS.find((item) => item === ctx.settings.summaryStat) ?? 'avg'
  const showSummary = ctx.settings.summary !== false
  // 合并行背后有几个市场：删除、复制、移动对它们一起生效。
  const expand = (refs: readonly string[]) =>
    refs.flatMap((ref) => rows.find((row) => row.ref === ref)?.members ?? [ref])
  const label = (column: string) => {
    const spec = ctx.spec.columns?.find((item) => item.id === column)
    return spec ? textOf(spec.label) : column
  }
  const cursor = selection.cursor !== null && order.includes(selection.cursor) ? selection.cursor : null
  const rowId = (ref: string) => `${id}-${order.indexOf(ref)}`
  // 手动排顺序挡不挡：列表按列排着、合并行、搜索筛选开着时不能用键盘与菜单排；拖行在按列排着时只换分组（dropPlace），所以不看排序。
  const aggregated = ctx.settings.rowMode === 'aggregated'
  const block = orderBlock({ sorted: list.sort !== null, filtered, aggregated, regrouped })
  const canDrag = !filtered && !aggregated && !regrouped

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

  const open = (ref: string) => {
    if (ref !== opened) ctx.dispatch({ type: 'symbol', symbol: ref })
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
  /** 拖起一个分组：整组（标题加组内品种）一起挪。 */
  const onSectionDragStart = (event: DragEvent<HTMLElement>, section: string) => {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(SECTION_DRAG_TYPE, section)
    setDraggingSection(section)
  }
  const endSectionDrag = () => {
    setDraggingSection(null)
    setOverSection(null)
  }
  /** 拖分组落在哪个分组前面：指针在标题行上半是它前面，下半是它后面（下一个分组前面，最后一个是列表末尾）。 */
  const sectionBefore = (target: string, after: boolean): string | undefined => {
    if (!after) return target
    const all = sections.map((section) => section.id)
    return all[all.indexOf(target) + 1]
  }
  const moveSectionTo = (section: string, before: string | undefined) =>
    act({ type: 'moveSection', list: list.id, section, ...(before === undefined ? {} : { before }) })
  const onDragOver = (event: DragEvent<HTMLElement>, target: { ref: string } | { section: string }) => {
    if (draggingSection !== null && 'section' in target && event.dataTransfer.types.includes(SECTION_DRAG_TYPE)) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      const box = event.currentTarget.getBoundingClientRect()
      const after = event.clientY > box.top + box.height / 2
      if (overSection?.section !== target.section || overSection.after !== after)
        setOverSection({ section: target.section, after })
      return
    }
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
    if (event.dataTransfer.types.includes(SECTION_DRAG_TYPE)) {
      event.preventDefault()
      const moving = draggingSection ?? event.dataTransfer.getData(SECTION_DRAG_TYPE)
      const mark = overSection
      endSectionDrag()
      if ('section' in target && moving && mark) moveSectionTo(moving, sectionBefore(target.section, mark.after))
      return
    }
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
    event.preventDefault()
    const refs = dragging ?? (JSON.parse(event.dataTransfer.getData(DRAG_TYPE)) as string[])
    endDrag()
    const place = dropPlace(list, groups, overOf(event, target))
    if (place) act({ type: 'place', list: list.id, symbols: refs, ...place })
  }
  /** 横线画在哪一行：落点在某行下半时画在它的下边。 */
  const dropMark = (target: { ref: string } | { section: string }): 'before' | 'after' | null => {
    if (overSection !== null && 'section' in target)
      return overSection.section === target.section ? (overSection.after ? 'after' : 'before') : null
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
    // Shift+W 打开列表（TradingView 列表菜单里写的键）：打开管理列表窗，点一行就在这个面板里显示它。
    if (action === 'watchlist.open') {
      event.preventDefault()
      ctx.openPanelDialog('lists')
      return
    }
    if (action === 'watchlist.flag') {
      event.preventDefault()
      const refs = targets()
      if (refs.length === 0) return
      // 已经全是同一种旗就摘掉，否则标成第一种颜色（TradingView 的 Alt+Enter 同样一键切换）。
      flag(refs, flagged(refs) !== null ? null : FLAG_COLORS[0])
      return
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return
    // 空格同下箭头：看下一个品种（TradingView 自选的 Space）。
    const step =
      action === 'watchlist.next'
        ? 'down'
        : ({ ArrowUp: 'up', ArrowDown: 'down', Home: 'first', End: 'last' } as const)[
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
  const extraRowEntries = (refs: readonly string[]): MenuEntry[] => [
    {
      type: 'item',
      label: t`在图上打开`,
      hint: ctx.instance.group === null ? t`先联动` : undefined,
      disabled: refs.length !== 1,
      onSelect: () => open(refs[0]),
    },
    { type: 'separator' },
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
    // 自动分组或不分组时没有「自己的分组」可移、可加。
    ...(regrouped
      ? []
      : ([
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
        ] as MenuEntry[])),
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
    // 照 OpenMarket：在这个品种上建告警，填好现价，不管图上开着什么。
    {
      type: 'item',
      label: t`添加提醒…`,
      disabled: refs.length !== 1,
      onSelect: () => ctx.openDialog({ type: 'alert', symbol: refs[0] }),
    },
  ]
  const rowEntries = (refs: readonly string[]): MenuEntry[] => {
    const target = refs.length === 1 ? (rows.find((row) => row.ref === refs[0])?.code ?? refs[0]) : null
    const subject = target ?? plural(refs.length, { other: '# 个品种' })
    const current = flagged(refs)
    return [
      // 照 TradingView 自选右键（2026-11-11 读自 cn.tradingview.com）：标记/取消标记（Alt+↵）加七色点、添加到自选表 ▸、添加进行比较、
      // 添加笔记，分隔线，添加板块、添加商品代码；下面一道线之后是我们多出来的行操作。「添加进行比较」要图表侧的入口，待做（#1735）。
      {
        type: 'swatches',
        label: t`标记/取消标记 ${subject}`,
        keys: hotkeyKeys('watchlist.flag'),
        swatches: FLAG_COLORS.map((color) => ({
          label: flagName(color),
          className: `is-flag-${color}`,
          active: current === color,
          onSelect: () => flag(refs, current === color ? null : color),
        })),
      },
      {
        type: 'submenu',
        label: t`添加 ${subject} 到其他列表`,
        entries: others.length
          ? others.map((item): MenuEntry => ({
              type: 'item',
              label: item.name,
              onSelect: () => moveTo(item, true, refs),
            }))
          : [{ type: 'item', label: t`没有别的列表`, disabled: true, onSelect: () => {} }],
      },
      {
        type: 'item',
        label: t`为 ${subject} 添加笔记`,
        disabled: refs.length !== 1,
        onSelect: () => ctx.openPanelDialog('symbolNote', { symbol: refs[0] }),
      },
      { type: 'separator' },
      ...(regrouped
        ? []
        : ([
            {
              type: 'item',
              label: t`添加板块`,
              disabled: refs.length !== 1,
              onSelect: () => addSection(expand(refs)[0]),
            },
          ] as MenuEntry[])),
      {
        type: 'item',
        label: t`添加商品代码`,
        onSelect: () => ctx.openDialog({ type: 'instruments', mode: 'watchlist', list: list.id }),
      },
      { type: 'separator' },
      ...extraRowEntries(refs),
    ]
  }
  const sectionEntries = (sectionId: string): MenuEntry[] => {
    const group = groups.find((item) => item.section?.id === sectionId)
    if (group?.auto && group.section) {
      const auto = group.section
      return [{ type: 'item', label: auto.collapsed ? t`展开` : t`折叠`, onSelect: () => onToggleAuto(auto.id) }]
    }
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
      // 不靠拖也能挪分组（WCAG 2.5.7）：整组（标题加品种）一起挪一格。
      {
        type: 'item',
        label: t`上移分组`,
        disabled: sections[0]?.id === section.id,
        onSelect: () =>
          moveSectionTo(section.id, sections[sections.findIndex((item) => item.id === section.id) - 1]?.id),
      },
      {
        type: 'item',
        label: t`下移分组`,
        disabled: sections[sections.length - 1]?.id === section.id,
        onSelect: () =>
          moveSectionTo(section.id, sections[sections.findIndex((item) => item.id === section.id) + 2]?.id),
      },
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
          ctx.openPanelDialog('sectionDelete', { list: list.id, section: section.id, name: sectionName, count }),
      },
    ]
  }
  const panelEntries: MenuEntry[] = [
    { type: 'item', label: t`添加品种…`, onSelect: onAdd },
    ...(regrouped ? [] : [{ type: 'item', label: t`添加分组`, onSelect: () => addSection() } as MenuEntry]),
    { type: 'item', label: t`管理列表…`, onSelect: () => ctx.openPanelDialog('lists') },
    { type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() },
  ]
  // 列宽按设置的比例分；窄到放不下最小宽度时表横着滚（OpenMarket 是把放不下的列收进 +N，第二版再说）。
  const template = columns.map((column) => `minmax(${COLUMN_MIN[column.id] ?? 76}px, ${column.width}fr)`).join(' ')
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
      (sum, group) => sum + (group.section ? 1 : 0) + (group.section?.collapsed ? 0 : group.rows.length),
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
    const badges = rowBadges(row, minute)
    // 悬停行尾的「×」一键移除（照 TradingView 自选的悬停删除钮，2026-11-10 量到悬停行尾出现 removeButton）；
    // 不进 Tab 顺序（键盘走 Delete），放在最后一个单元格里，行的结构仍是行 > 单元格。
    const removeButton = (
      <button
        type="button"
        tabIndex={-1}
        className="kc-wl-remove"
        aria-label={t`从列表移除 ${row.code}`}
        onClick={(event) => {
          event.stopPropagation()
          remove([row.ref])
        }}
        onDoubleClick={(event) => event.stopPropagation()}
        draggable={false}
      >
        <X aria-hidden="true" />
      </button>
    )
    const lastColumn = columns[columns.length - 1]?.id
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
                      <AssetIcon base={row.base} size={comfortable ? 22 : 16} />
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
                      {showName && row.instrument?.name ? (
                        <b>{row.instrument.name}</b>
                      ) : row.base && row.quote ? (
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
                    {badges.delay && (
                      <i className={`kc-wl-delay is-${badges.delay.kind}`} title={badges.delay.title}>
                        {badges.delay.letter}
                        <span className="kc-visually-hidden">{badges.delay.title}</span>
                      </i>
                    )}
                    {badges.status && (
                      <span
                        className={`kc-wl-status is-${badges.status.status}`}
                        title={badges.status.title}
                        data-market-status={badges.status.status}
                      >
                        <span className="kc-visually-hidden">{badges.status.title}</span>
                      </span>
                    )}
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
                </span>
                {lastColumn === column.id && removeButton}
              </div>
            )
          }
          const { text, tone, tail, title } = cell(row, columnId)
          const flashClass = columnId === 'price' && flash ? ` is-flash-${flash.up ? 'up' : 'down'}` : ''
          return (
            <div key={column.id} role="gridcell" className={`kc-wl-num${tone ? ` is-${tone}` : ''}`} title={title}>
              <span
                key={columnId === 'price' ? flash?.seq : undefined}
                className={`kc-wl-value${flashClass}`}
                onAnimationEnd={flash ? () => done(row.ref) : undefined}
              >
                {tail ? (
                  <>
                    {text.slice(0, -1)}
                    <span className={`kc-wl-tail is-${tail}`}>{text.slice(-1)}</span>
                  </>
                ) : (
                  text
                )}
              </span>
              {lastColumn === column.id && removeButton}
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
        className={`kc-wl-grid${comfortable ? '' : ' is-compact'}`}
        style={{ gridTemplateColumns: template }}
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
                </button>
              </div>
            )
          })}
        </div>
        {groups.map((group) => [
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
              onToggle={() => {
                if (!group.section) return
                if (group.auto) onToggleAuto(group.section.id)
                else
                  act({
                    type: 'collapseSection',
                    list: list.id,
                    section: group.section.id,
                    collapsed: !group.section.collapsed,
                  })
              }}
              onStartEdit={() => group.section && !group.auto && setEditing(group.section.id)}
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
              onDragStart={
                canDrag && !group.auto && group.section
                  ? (event) => group.section && onSectionDragStart(event, group.section.id)
                  : undefined
              }
              onDragEnd={endSectionDrag}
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
