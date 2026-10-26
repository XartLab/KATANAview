// SPDX-License-Identifier: AGPL-3.0-only
import { hotkeyKeys, hotkeyText, matchHotkey } from '../../hotkeys/match'
import { ContextMenu } from '@base-ui/react/context-menu'
import { useSelector } from '@tanstack/react-store'
import { Bell, Flag, StickyNote } from 'lucide-react'
import type { BaseUIEvent } from '@base-ui/react/types'
import { productName, venueById } from '@katanaview/market'
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react'
import { AssetIcon } from '../../ui/AssetIcon'
import { Badges } from '../../ui/Badges'
import { VenueLogo } from '../../ui/VenueLogo'
import { resolveColumns } from '../kit/config'
import { usePanelHost } from '../kit/host'
import { MenuEntries } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import { FLAG_COLORS, FLAG_NAMES, flagOf, type FlagColor, type Watchlist } from '../kit/watchlists'
import {
  EMPTY_SELECTION,
  MARKET_LETTER,
  clickSelection,
  cursorAfterRemove,
  formatAmount,
  formatChange,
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
  type Selection,
  type SummaryStat,
  type WatchRow,
} from '../kit/watchlist-model'

// 自选的表（照 OpenMarket Watchlist）：一行一个品种，点列头排序（按列表各自记住）。键盘照它的键位表：
// ↑↓ 移一行并在图上打开、Home / End 到头到尾、Enter 打开、Delete / Backspace 移除、Esc 清掉选择；Shift / Ctrl 点选多行，
// 右键菜单对整个选择生效。「在图上打开」是换联动组里的品种（跟换品种走同一条 ctx.dispatch）。价格变了闪一下：涨绿、跌红。
// 语义是 ARIA grid：焦点停在表上，aria-activedescendant 指着键盘所在的那一行。

const DASH_HINT: Record<ColumnId, string> = {
  symbol: '',
  price: '还没有价格：数据源没连，或者还没推过来',
  change: '还没有 24 小时涨跌',
  volume: '还没有 24 小时成交额',
  oi: '数据源没给持仓量',
  funding: '数据源没给资金费率',
}

/** 一格的字与样子；没有的数写「—」，悬停说为什么。 */
function cell(row: WatchRow, column: ColumnId): { text: string; tone?: 'up' | 'down'; title?: string } {
  const data = row.data
  const dash = (title: string) => ({ text: '—', title })
  switch (column) {
    case 'symbol':
      return { text: row.code }
    case 'price':
      return data ? { text: formatPrice(data.last, row.precision) } : dash(DASH_HINT.price)
    case 'change':
      return data
        ? {
            text: formatChange(data.changePercent),
            tone: data.changePercent > 0 ? 'up' : data.changePercent < 0 ? 'down' : undefined,
          }
        : dash(DASH_HINT.change)
    case 'volume':
      return data ? { text: formatAmount(data.quoteVolume) } : dash(DASH_HINT.volume)
    case 'oi':
      return data?.openInterest !== undefined
        ? { text: formatAmount(data.openInterest) }
        : dash(row.product === 'spot' ? '现货没有持仓量' : DASH_HINT.oi)
    case 'funding': {
      if (row.product && row.product !== 'perp') return dash(`${productName(row.product)}没有资金费率，只有永续有`)
      if (data?.fundingRate === undefined) return dash(DASH_HINT.funding)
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
  /** 筛选、排序之后要显示的行。 */
  rows: readonly WatchRow[]
  tableRef: RefObject<HTMLDivElement | null>
  onAdd: () => void
  /** 改列表的结果说一句（复制、挪到别的列表放不下这种失败不能悄悄地）。 */
  onMessage: (message: string, bad: boolean) => void
}

export function WatchlistTable({ ctx, list, lists, rows, tableRef, onAdd, onMessage }: Props) {
  const host = usePanelHost()
  const notes = useSelector(host.store, (state) => state.prefs.symbolNotes)
  const id = useId()
  const order = rows.map((row) => row.ref)
  const opened = ctx.instance.symbol
  const [selection, setSelection] = useState<Selection>(() => ({
    ...EMPTY_SELECTION,
    cursor: opened !== null && order.includes(opened) ? opened : null,
  }))
  const [menuOn, setMenuOn] = useState<'rows' | 'panel'>('panel')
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
    (column) => column.visible && (!standard || ['symbol', 'price', 'change'].includes(column.id)),
  )
  const stat: SummaryStat = SUMMARY_STATS.find((item) => item === ctx.settings.summaryStat) ?? 'avg'
  const showSummary = ctx.settings.summary !== false
  // 合并行背后有几个市场：删除、复制、移动对它们一起生效。
  const expand = (refs: readonly string[]) =>
    refs.flatMap((ref) => rows.find((row) => row.ref === ref)?.members ?? [ref])
  const label = (column: string) => ctx.spec.columns?.find((spec) => spec.id === column)?.label ?? column
  const cursor = selection.cursor !== null && order.includes(selection.cursor) ? selection.cursor : null
  const rowId = (ref: string) => `${id}-${order.indexOf(ref)}`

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
  // 只在键盘所在的行变了时滚过去：行情每秒重画，不能每次都把用户滚开的表拉回来。
  useEffect(() => {
    if (cursor !== null) scrollTo(cursor)
  }, [cursor])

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
    onMessage(`已从「${list.name}」移除 ${all.length} 个`, false)
    setSelection({ selected: new Set(next === null ? [] : [next]), anchor: next, cursor: next })
  }
  const moveTo = (to: { id: string; name: string }, copy: boolean, refs: readonly string[]) => {
    const all = expand(refs)
    const result = host.watchlistAction(
      copy ? { type: 'add', list: to.id, symbols: all } : { type: 'move', from: list.id, to: to.id, symbols: all },
    )
    if (!result.ok) onMessage(result.message, true)
    else onMessage(result.message ?? `已${copy ? '复制' : '挪'}到「${to.name}」：${all.length} 个`, false)
  }
  const sortBy = (column: ColumnId) => {
    const result = host.watchlistAction({ type: 'sort', list: list.id, sort: nextSort(list.sort, column) })
    if (!result.ok) onMessage(result.message, true)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // 列头的按钮上按 Enter 是排序，不是打开。
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return
    const action = matchHotkey(event, ['watchlist'])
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
    const ref = (event.target as HTMLElement).closest<HTMLElement>('.kc-wl-row')?.dataset.ref
    if (ref !== undefined) {
      setMenuOn('rows')
      if (!selection.selected.has(ref)) setSelection({ selected: new Set([ref]), anchor: ref, cursor: ref })
    } else setMenuOn(fromKeyboard && targets().length ? 'rows' : 'panel')
  }

  const others = lists.filter((item) => item.id !== list.id)
  const flagged = (refs: readonly string[]) => {
    const flags = new Set(refs.map((ref) => flagOf(lists, ref)))
    return flags.size === 1 ? [...flags][0] : null
  }
  const flag = (refs: readonly string[], color: FlagColor | null) => {
    const result = host.watchlistAction({ type: 'flag', symbols: [...refs], color })
    if (!result.ok) onMessage(result.message, true)
  }
  const rowEntries = (refs: readonly string[]): MenuEntry[] => [
    {
      type: 'item',
      label: '在图上打开',
      hint: ctx.instance.group === null ? '先联动' : undefined,
      disabled: refs.length !== 1,
      onSelect: () => open(refs[0]),
    },
    { type: 'separator' },
    {
      type: 'submenu',
      label: '复制到列表',
      entries: others.length
        ? others.map((item): MenuEntry => ({
            type: 'item',
            label: item.name,
            onSelect: () => moveTo(item, true, refs),
          }))
        : [{ type: 'item', label: '没有别的列表', disabled: true, onSelect: () => {} }],
    },
    {
      type: 'submenu',
      label: '移到列表',
      entries: others.length
        ? others.map((item): MenuEntry => ({
            type: 'item',
            label: item.name,
            onSelect: () => moveTo(item, false, refs),
          }))
        : [{ type: 'item', label: '没有别的列表', disabled: true, onSelect: () => {} }],
    },
    {
      type: 'item',
      label: refs.length > 1 ? `从列表移除 ${refs.length} 个` : '从列表移除',
      keys: hotkeyKeys('watchlist.remove'),
      onSelect: () => remove(refs),
    },
    // 照 TradingView 自选的 Flag symbol：一个品种一种颜色，每种颜色自成一张列表（kit/watchlists.ts 的 flag 动作）。
    {
      type: 'submenu',
      label: '旗标',
      entries: [
        ...FLAG_COLORS.map((color): MenuEntry => ({
          type: 'item',
          label: FLAG_NAMES[color],
          icon: <Flag className={`kc-flag-icon is-flag-${color}`} aria-hidden="true" />,
          checked: flagged(refs) === color,
          onSelect: () => flag(refs, color),
        })),
        { type: 'separator' },
        {
          type: 'item',
          label: '摘掉旗标',
          disabled: refs.every((ref) => flagOf(lists, ref) === null),
          onSelect: () => flag(refs, null),
        },
      ],
    },
    {
      type: 'item',
      label: '笔记…',
      disabled: refs.length !== 1,
      onSelect: () => ctx.openPanelDialog('symbolNote', { symbol: refs[0] }),
    },
    { type: 'separator' },
    // 照 OpenMarket：在这个品种上建告警，填好现价，不管图上开着什么。
    {
      type: 'item',
      label: '添加告警…',
      disabled: refs.length !== 1,
      onSelect: () => ctx.openDialog({ type: 'alert', symbol: refs[0] }),
    },
  ]
  const panelEntries: MenuEntry[] = [
    { type: 'item', label: '添加品种…', onSelect: onAdd },
    { type: 'item', label: '管理列表…', onSelect: () => ctx.openPanelDialog('lists') },
    { type: 'item', label: '设置…', onSelect: () => ctx.toggleSettings() },
  ]
  // 列宽按设置的比例分；窄到放不下最小宽度时表横着滚（OpenMarket 是把放不下的列收进 +N，第二版再说）。
  const template = columns
    .map((column) => `minmax(${column.id === 'symbol' ? 140 : column.id === 'price' ? 88 : 76}px, ${column.width}fr)`)
    .join(' ')
  const selectedCount = order.filter((ref) => selection.selected.has(ref)).length

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={
          <div
            ref={tableRef}
            tabIndex={0}
            role="grid"
            aria-multiselectable="true"
            aria-rowcount={rows.length + 1 + (showSummary ? 1 : 0)}
            aria-label={`自选「${list.name}」：上下键挑一行并在图上打开，Enter 打开，Delete 移除，Shift 或 Ctrl 点选多行，右键或 ${hotkeyText('watchlist.contextMenu')} 打开菜单`}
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
                  title={`${label(column.id)}：点一下排序，再点反过来，第三下回到加进来的顺序`}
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
        {rows.map((row, index) => {
          const selected = selection.selected.has(row.ref)
          const venue = row.venue ? venueById(row.venue) : undefined
          const flash = flashes.get(row.ref)
          const classes = [
            'kc-wl-row',
            selected ? 'is-selected' : '',
            row.ref === cursor ? 'is-cursor' : '',
            row.ref === opened ? 'is-opened' : '',
            fired.has(row.ref) ? 'is-fired' : '',
          ]
            .filter(Boolean)
            .join(' ')
          const bells = armed.get(row.ref) ?? 0
          const rowFlag = flagOf(lists, row.ref)
          return (
            <div
              key={row.ref}
              id={rowId(row.ref)}
              data-ref={row.ref}
              role="row"
              aria-rowindex={index + 2}
              aria-selected={selected}
              className={classes}
              onClick={(event) => onRowClick(event, row.ref)}
            >
              {columns.map((column) => {
                const columnId = column.id as ColumnId
                if (columnId === 'symbol') {
                  const details = [
                    row.code,
                    venue?.name ?? row.venue,
                    row.product ? productName(row.product) : null,
                    row.quote ? `计价 ${row.quote}` : null,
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
                              <i className="kc-wl-merged" title={`合并了 ${row.members.length} 个市场`}>
                                ×{row.members.length}
                              </i>
                            )}
                          </span>
                          {row.product && (
                            <>
                              <i className="kc-wl-type" aria-hidden="true">
                                {MARKET_LETTER[row.product]}
                              </i>
                              <span className="kc-visually-hidden">{productName(row.product)}</span>
                            </>
                          )}
                          {rowFlag && (
                            <span className={`kc-wl-flag is-flag-${rowFlag}`} title={FLAG_NAMES[rowFlag]}>
                              <Flag aria-hidden="true" />
                              <span className="kc-visually-hidden">{FLAG_NAMES[rowFlag]}</span>
                            </span>
                          )}
                          {notes[row.ref] !== undefined && (
                            <span className="kc-wl-note" title={notes[row.ref]}>
                              <StickyNote aria-hidden="true" />
                              <span className="kc-visually-hidden">有笔记</span>
                            </span>
                          )}
                          {bells > 0 && (
                            <span className="kc-wl-bell" title={`${bells} 条告警生效中`}>
                              <Bell aria-hidden="true" />
                              {bells}
                              <span className="kc-visually-hidden"> 条告警</span>
                            </span>
                          )}
                        </span>
                        {comfortable && <small>{venue?.name ?? row.venue ?? ''}</small>}
                      </span>
                    </div>
                  )
                }
                const { text, tone, title } = cell(row, columnId)
                const flashClass = columnId === 'price' && flash ? ` is-flash-${flash.up ? 'up' : 'down'}` : ''
                return (
                  <div
                    key={column.id}
                    role="gridcell"
                    className={`kc-wl-num${tone ? ` is-${tone}` : ''}`}
                    title={title}
                  >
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
        })}
        {showSummary && (
          <div role="row" aria-rowindex={rows.length + 2} className="kc-wl-sum">
            {columns.map((column) => {
              const columnId = column.id as ColumnId
              if (columnId === 'symbol')
                return (
                  <div key={column.id} role="gridcell" className="kc-wl-symbol">
                    <button
                      type="button"
                      className="kc-wl-sum-stat"
                      title="汇总方式：点一下换 Min、Max、Avg、Median"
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
          <ContextMenu.Popup className="k-pop" aria-label={menuOn === 'rows' ? '自选行菜单' : '自选菜单'}>
            <MenuEntries entries={menuOn === 'rows' && targets().length ? rowEntries(targets()) : panelEntries} />
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
      <span className="kc-visually-hidden" role="status">
        {selectedCount > 1 ? `选了 ${selectedCount} 行` : ''}
      </span>
    </ContextMenu.Root>
  )
}
