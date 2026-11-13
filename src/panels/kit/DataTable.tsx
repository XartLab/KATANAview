// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { hotkeyKeys, hotkeyText, matchHotkey } from '../../hotkeys/match'
import { ContextMenu } from '@base-ui/react/context-menu'
import type { BaseUIEvent } from '@base-ui/react/types'
import {
  columnOrderingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type ColumnSizingState,
  type SortingState,
  type ColumnVisibilityState,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { parseDec } from '@katanaview/ledger'
import { resolveColumns } from './config'
import { downloadText } from './download'
import { textOf } from '../../i18n/text'
import { MenuEntries } from './MenuEntries'
import { askAgent, askAgentEntry, isAskAgentKey } from './ask-agent'
import { usePanelHost } from './host'
import {
  EMPTY_SELECTION,
  clickSelection,
  formatSort,
  moveCursor,
  parseSort,
  tableCsv,
  tableTsv,
  type Selection,
} from './data-table-model'
import type { ColumnSpec, MenuEntry, PanelContext } from './types'
import { useDisplayZone } from '../../time/use-display-zone'

// 数据表：账户、仓位、订单、交易四张表共用的表格（#237）。列的排序、显隐、宽度、顺序交给 @tanstack/react-table（v9 的 headless 表），
// 状态都由面板自己存（排序在面板设置 sort，列显隐 / 宽度 / 顺序在面板的列配置），所以改设置、Agent 的 panelAction 和表头上的操作是同一条路。
// 行多时只画看得见的那一段（@tanstack/react-virtual，行高固定）。
// 行为出处：ATAS X 8.0.15 Tables 四张表，2026-10-11 实测（#232）：列可排序、可调宽、可隐藏；行右键 Copy (Ctrl+C)、
// Save to file… (Ctrl+S)、Reset (Ctrl+R)；Trades 的右键底部灰字显示 Id 与 Exec id。
// 键盘与多选照自选表（WatchlistTable）：↑↓ 移一行、Home / End、Enter 打开、Shift / Ctrl 点选多行、Esc 清掉选择、菜单键 / Shift+F10 开右键菜单。
// 语义是 ARIA grid：焦点停在表上，aria-activedescendant 指着键盘所在的那一行。

export type Tone = 'up' | 'down' | 'muted'

export type DataColumn<Row extends object> = {
  id: string
  /** 排序按什么比：text 按字，number 按十进制数（用 BigNumber，不转 JS 数字），time 按毫秒数。 */
  kind?: 'text' | 'number' | 'time'
  /** 屏幕上的字；复制与导出的也是它（隐私模式遮住的就是遮住的）。 */
  text: (row: Row) => string
  /** 排序用的值：number 列给十进制字符串，time 列给毫秒数；没有值给 undefined，排在最后。省略时用 text。 */
  sort?: (row: Row) => string | number | undefined
  /** 字的颜色（涨绿跌红、灰）。 */
  tone?: (row: Row) => Tone | undefined
  /** 整格的底色（ATAS 的盈亏是整格绿底 / 红底）。 */
  fill?: (row: Row) => 'up' | 'down' | undefined
  title?: (row: Row) => string | undefined
  /** 代替文字的内容（状态灯、置灰的入口）；复制与导出仍用 text。 */
  render?: (row: Row) => ReactNode
  /** 导出 CSV 用的格与表头（原始数值、带单位的表头，方便表格软件再算）；省略时导出屏幕上的字与列名。复制仍是屏幕上的字。 */
  csv?: (row: Row) => string
  csvHeader?: () => string
}

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  columnVisibilityFeature,
  columnSizingFeature,
  columnOrderingFeature,
})

/** 十进制字符串按数值比；有一边不是数就把它当没有。 */
const compareDecimal = (a: unknown, b: unknown): number => {
  const left = typeof a === 'string' ? parseDec(a) : null
  const right = typeof b === 'string' ? parseDec(b) : null
  if (left && right) return left.comparedTo(right) ?? 0
  return left ? 1 : right ? -1 : 0
}
const asText = (value: unknown): string => (typeof value === 'string' ? value : '')
const compareText = (a: unknown, b: unknown): number => asText(a).localeCompare(asText(b), 'zh-CN', { numeric: true })
const compareNumber = (a: unknown, b: unknown): number => Number(a) - Number(b)

export const ROW_HEIGHT = 24
const MIN_WIDTH = 24

type Props<Row extends object> = {
  ctx: PanelContext
  /** 列的定义，模块级常量（表里的列对象要稳定）。顺序、显隐、宽度由面板的列配置定。 */
  columns: readonly DataColumn<Row>[]
  rows: readonly Row[]
  rowId: (row: Row) => string
  /** 屏幕阅读器念的表名。 */
  label: string
  /** 这张表用面板列配置里的哪几列（一个面板里有几张表时各用各的，列 id 在面板里不重复）；省略时是面板的全部列。 */
  columnSpecs?: readonly ColumnSpec[]
  /** 排序存在面板设置的哪个键；省略时是 sort。 */
  sortKey?: string
  /** 默认排序（「列:desc」）；有默认排序的表不允许“不排”，点到第三下回到正序。 */
  defaultSort?: string
  /** 点一行（不带修饰键）做的事：仓位、交易换联动组里图表的品种。 */
  onOpen?: (row: Row) => void
  /**
   * 从这一行打开的详情返回时，把键盘所在的行和焦点放回它（WCAG 2.4.3，同 src/ui/focus-return.ts 的对话框）：表重新挂上来时选中这一行、焦点落到表上。
   * 只在挂上来那一刻管用；这一行不在表里（被过滤掉了）就什么也不做。
   */
  restoreRow?: string | null
  /** 正开在图上的那一行（左边一道强调色）。 */
  isOpened?: (row: Row) => boolean
  rowClass?: (row: Row) => string | undefined
  /** 右键菜单里标准项之后追加的项，对选中的行生效。 */
  menu?: (rows: Row[]) => MenuEntry[]
  /** 菜单里的次序：默认标准项（复制、导出、重置列）在前，menu 的项在后；设 true 反过来，menu 的项在前（表自己的操作在前、表格工具垫底，照 TradingView）。 */
  extrasFirst?: boolean
  /** extrasFirst 时垫在标准项后面的项（如展开全部、折叠全部）。 */
  menuTail?: () => MenuEntry[]
  /** 点在空白处时菜单里追加的项。 */
  panelMenu?: () => MenuEntry[]
  /** 右键菜单底部的灰字（交易表的 Id、Exec id）。 */
  rowInfo?: (row: Row) => string
  /**
   * 「问 Agent」（#786）：给了它，行的右键菜单多一项「问 Agent」，表获得焦点时按快捷键（Ctrl+I）也一样；
   * 它把选中的行写成摘要文字（没有可写的返回 null，只打开对话面板）。
   */
  askText?: (rows: Row[]) => string | null
  /** 导出的文件名（不含扩展名）。 */
  exportName: string
  /** 表下面的一行说明。 */
  foot?: ReactNode
  /**
   * 行已经由调用方排好（分组行带子行：排序只在分组层，子行跟着，仓位簿）：表照样记排序状态、画表头的标记，但不再自己排。
   * 调用方要自己读同一个排序设置（sortKey）来排。
   */
  presorted?: boolean
  /** 树形行：给了它，表按 ARIA treegrid 读，行带 aria-level 与 aria-expanded（展开收起由调用方在 onOpen 里做）。 */
  rowTree?: (row: Row) => { level: number; expanded?: boolean }
}

/** 一页要用的列、排序、宽度；面板设置与列配置里读出来。 */
function useTableConfig<Row extends object>(
  ctx: PanelContext,
  columns: readonly DataColumn<Row>[],
  defaultSort: string,
  specs: readonly ColumnSpec[] | undefined,
  sortKey: string,
) {
  const known = useMemo(() => columns.map((column) => column.id), [columns])
  const sort = parseSort(ctx.settings[sortKey], known) ?? parseSort(defaultSort, known)
  const resolved = resolveColumns(specs ?? ctx.spec.columns, ctx.instance.config.columns)
  return { sort, resolved }
}

export function DataTable<Row extends object>({
  ctx,
  columns,
  columnSpecs,
  sortKey = 'sort',
  rows,
  rowId,
  label,
  defaultSort = '',
  onOpen,
  restoreRow,
  isOpened,
  rowClass,
  menu,
  extrasFirst,
  menuTail,
  panelMenu,
  rowInfo,
  askText,
  exportName,
  foot,
  presorted,
  rowTree,
}: Props<Row>) {
  const { t } = useLingui()
  useDisplayZone()
  const host = usePanelHost()
  const id = useId()
  const { sort, resolved } = useTableConfig(ctx, columns, defaultSort, columnSpecs, sortKey)
  const byId = useMemo(() => new Map(columns.map((column) => [column.id, column])), [columns])
  const labelOf = (column: string) => textOf(ctx.spec.columns?.find((spec) => spec.id === column)?.label ?? column)
  const alignOf = (column: string) => ctx.spec.columns?.find((spec) => spec.id === column)?.align ?? 'left'

  const defs = useMemo(() => {
    const helper = createColumnHelper<typeof features, Row>()
    return helper.columns(
      columns.map((column) =>
        helper.accessor((row) => (column.sort ? column.sort(row) : column.text(row)), {
          id: column.id,
          header: column.id,
          sortUndefined: 'last',
          sortDescFirst: false,
          sortFn:
            column.kind === 'number'
              ? (a, b, columnId) => compareDecimal(a.getValue(columnId), b.getValue(columnId))
              : column.kind === 'time'
                ? (a, b, columnId) => compareNumber(a.getValue(columnId), b.getValue(columnId))
                : (a, b, columnId) => compareText(a.getValue(columnId), b.getValue(columnId)),
        }),
      ),
    )
  }, [columns])

  const sorting: SortingState = sort ? [{ id: sort.id, desc: sort.desc }] : []
  const visibility: ColumnVisibilityState = Object.fromEntries(resolved.map((column) => [column.id, column.visible]))
  const [drag, setDrag] = useState<{ id: string; width: number } | null>(null)
  const sizing: ColumnSizingState = Object.fromEntries(
    resolved.map((column) => [column.id, drag?.id === column.id ? drag.width : column.width]),
  )
  const table = useTable({
    features,
    columns: defs,
    data: rows as Row[],
    getRowId: rowId,
    state: { sorting, columnVisibility: visibility, columnSizing: sizing, columnOrder: resolved.map((c) => c.id) },
    enableSortingRemoval: defaultSort === '',
    manualSorting: presorted === true,
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater
      ctx.dispatch({
        type: 'set',
        key: sortKey,
        value: formatSort(next[0] ? { id: next[0].id, desc: next[0].desc } : null),
      })
    },
  })

  const modelRows = table.getRowModel().rows
  const order = modelRows.map((row) => row.id)
  const [selection, setSelection] = useState<Selection>(() =>
    restoreRow != null && rows.some((row) => rowId(row) === restoreRow)
      ? { selected: new Set([restoreRow]), anchor: restoreRow, cursor: restoreRow }
      : EMPTY_SELECTION,
  )
  const [menuOn, setMenuOn] = useState<'rows' | 'panel'>('panel')
  const keyboardMenu = useRef(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const cursor = selection.cursor !== null && order.includes(selection.cursor) ? selection.cursor : null
  const rowDomId = (rowKey: string) => `${id}-${order.indexOf(rowKey)}`

  // initialRect：没量到滚动区之前（第一帧、服务端渲染）按 20 行高估，量到以后以真实高度为准。
  // 返回的函数不能被 React Compiler 记忆化，只在这个组件里用，不传给别的记忆化组件。
  const virtualizer = useVirtualizer({
    count: modelRows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 0, height: ROW_HEIGHT * 20 },
    getItemKey: (index) => modelRows[index].id,
  })

  const visibleColumns = table.getVisibleLeafColumns()
  const totalWidth = visibleColumns.reduce((sum, column) => sum + column.getSize(), 0)
  const template = visibleColumns.map((column) => `${column.getSize()}px`).join(' ')
  // 标了 fixed 的列横向滚动时粘在左边（#248）：靠前的固定列挨着排，每列的 left 是它前面固定列的宽度之和。
  const fixedIds = new Set((columnSpecs ?? ctx.spec.columns ?? []).filter((spec) => spec.fixed).map((spec) => spec.id))
  const stuck = new Map<string, number>()
  for (let at = 0, left = 0; at < visibleColumns.length; at++) {
    const column = visibleColumns[at]
    if (!fixedIds.has(column.id)) continue
    stuck.set(column.id, left)
    left += column.getSize()
  }
  const stuckIds = visibleColumns.filter((column) => stuck.has(column.id)).map((column) => column.id)
  const stickClass = (columnId: string) =>
    stuck.has(columnId)
      ? ` is-fixed${columnId === stuckIds[0] ? ' is-fixed-first' : ''}${columnId === stuckIds.at(-1) ? ' is-fixed-last' : ''}`
      : ''
  const stickStyle = (columnId: string) => (stuck.has(columnId) ? { left: stuck.get(columnId) } : undefined)

  const targetRows = (): Row[] => {
    const picked = modelRows.filter((row) => selection.selected.has(row.id))
    if (picked.length) return picked.map((row) => row.original)
    const at = cursor !== null ? modelRows.find((row) => row.id === cursor) : undefined
    return at ? [at.original] : []
  }
  const header = visibleColumns.map((column) => labelOf(column.id))
  const lines = (list: readonly Row[]) =>
    list.map((row) => visibleColumns.map((column) => byId.get(column.id)?.text(row) ?? ''))

  const copy = () => {
    const target = targetRows()
    if (target.length === 0) return
    void navigator.clipboard?.writeText(tableTsv(header, lines(target))).catch(() => {})
  }
  const save = () => {
    const csvHeader = visibleColumns.map((column) => byId.get(column.id)?.csvHeader?.() ?? labelOf(column.id))
    const csvLines = modelRows.map(({ original }) =>
      visibleColumns.map((column) => {
        const spec = byId.get(column.id)
        return (spec?.csv ?? spec?.text)?.(original) ?? ''
      }),
    )
    downloadText(tableCsv(csvHeader, csvLines), `${exportName}.csv`)
  }
  const resetColumns = () => {
    const all = ctx.spec.columns ?? []
    for (const spec of columnSpecs ?? all) {
      ctx.dispatch({ type: 'column', id: spec.id, visible: spec.visible ?? true, width: spec.width })
      ctx.dispatch({ type: 'moveColumn', id: spec.id, to: all.findIndex((item) => item.id === spec.id) })
    }
    ctx.dispatch({ type: 'set', key: sortKey, value: defaultSort })
  }

  const open = (row: Row) => onOpen?.(row)
  const ask = (target: Row[]) => askAgent(host, ctx.openDialog, askText?.(target) ?? null)
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return
    if (askText && isAskAgentKey(event)) {
      event.preventDefault()
      ask(targetRows())
      return
    }
    const action = matchHotkey(event, ['table'])
    if (action === 'table.copy') copy()
    else if (action === 'table.save') save()
    else if (action === 'table.resetColumns') resetColumns()
    if (action === 'table.copy' || action === 'table.save' || action === 'table.resetColumns') {
      event.preventDefault()
      return
    }
    // 其余的键是选行与导航：带 Alt、Ctrl、⌘ 的不是。
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const step = ({ ArrowUp: 'up', ArrowDown: 'down', Home: 'first', End: 'last' } as const)[
      event.key as 'ArrowUp' | 'ArrowDown' | 'Home' | 'End'
    ]
    if (step) {
      event.preventDefault()
      const next = moveCursor(order, cursor, step)
      if (next === null) return
      setSelection({ selected: new Set([next]), anchor: next, cursor: next })
      virtualizer.scrollToIndex(order.indexOf(next), { align: 'auto' })
      return
    }
    if (event.key === 'Enter' && cursor !== null) {
      event.preventDefault()
      const row = modelRows.find((entry) => entry.id === cursor)
      if (row) open(row.original)
      return
    }
    if (action === 'table.contextMenu') {
      event.preventDefault()
      const target = (cursor !== null ? document.getElementById(rowDomId(cursor)) : null) ?? event.currentTarget
      const box = target.getBoundingClientRect()
      keyboardMenu.current = true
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
    // 右键菜单开着时 Esc 归菜单：弹层拿到焦点比弹层出现晚一拍，这一拍里的 Esc 落在表上，不能被「清选择」截走（#1839）。
    if (event.key === 'Escape' && selection.selected.size > 0 && !menuOpen) {
      event.stopPropagation()
      setSelection({ ...selection, selected: new Set() })
    }
  }
  const onRowClick = (event: MouseEvent, row: { id: string; original: Row }) => {
    const range = event.shiftKey
    const toggle = event.ctrlKey || event.metaKey
    setSelection(clickSelection(order, selection, row.id, { range, toggle }))
    if (!range && !toggle) open(row.original)
  }
  const onMenu = (event: BaseUIEvent<MouseEvent<HTMLElement>>) => {
    const fromKeyboard = keyboardMenu.current
    keyboardMenu.current = false
    const rowKey = (event.target as HTMLElement).closest<HTMLElement>('[data-row]')?.dataset.row
    if (rowKey !== undefined) {
      setMenuOn('rows')
      if (!selection.selected.has(rowKey)) setSelection({ selected: new Set([rowKey]), anchor: rowKey, cursor: rowKey })
    } else setMenuOn(fromKeyboard && targetRows().length ? 'rows' : 'panel')
  }

  const standard = (hasRows: boolean): MenuEntry[] => [
    { type: 'item', label: t`复制`, keys: hotkeyKeys('table.copy'), disabled: !hasRows, onSelect: copy },
    { type: 'item', label: t`导出 CSV…`, keys: hotkeyKeys('table.save'), onSelect: save },
    { type: 'item', label: t`重置列`, keys: hotkeyKeys('table.resetColumns'), onSelect: resetColumns },
  ]
  const entries = (): MenuEntry[] => {
    const tail = extrasFirst ? (menuTail?.() ?? []) : []
    const withTail = (list: MenuEntry[]): MenuEntry[] => [
      ...list,
      ...(tail.length ? [{ type: 'separator' } as const, ...tail] : []),
    ]
    if (menuOn === 'panel' || targetRows().length === 0) {
      const extra = panelMenu?.() ?? []
      if (extrasFirst)
        return withTail([...extra, ...(extra.length ? [{ type: 'separator' } as const] : []), ...standard(false)])
      return [...standard(false), ...(extra.length ? [{ type: 'separator' } as const, ...extra] : [])]
    }
    const target = targetRows()
    const extra = [...(menu?.(target) ?? []), ...(askText ? [askAgentEntry(() => ask(target))] : [])]
    const info = target.length === 1 ? rowInfo?.(target[0]) : undefined
    const body: MenuEntry[] = extrasFirst
      ? withTail([...extra, ...(extra.length ? [{ type: 'separator' } as const] : []), ...standard(true)])
      : [...standard(true), ...(extra.length ? [{ type: 'separator' } as const, ...extra] : [])]
    return [
      ...body,
      ...(info
        ? [{ type: 'separator' } as const, { type: 'item', label: info, disabled: true, onSelect: () => {} } as const]
        : []),
    ]
  }

  const startResize = (event: PointerEvent<HTMLElement>, columnId: string, width: number) => {
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const target = event.currentTarget
    target.setPointerCapture(event.pointerId)
    let latest = width
    const move = (next: globalThis.PointerEvent) => {
      latest = Math.max(MIN_WIDTH, Math.round(width + next.clientX - startX))
      setDrag({ id: columnId, width: latest })
    }
    const finish = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', finish)
      target.removeEventListener('pointercancel', finish)
      setDrag(null)
      if (latest !== width) ctx.dispatch({ type: 'column', id: columnId, width: latest })
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', finish)
    target.addEventListener('pointercancel', finish)
  }

  // 行变少时选择里不在的行去掉：由 props 推导，在渲染时调整。
  const present = new Set(order)
  if ([...selection.selected].some((key) => !present.has(key)))
    setSelection({
      ...selection,
      selected: new Set([...selection.selected].filter((key) => present.has(key))),
    })

  useEffect(() => {
    if (restoreRow != null && cursor === restoreRow) scroller.current?.parentElement?.focus({ preventScroll: true })
    // 只在挂上来时：之后键盘和鼠标自己带着焦点走
    // oxlint-disable-next-line react/exhaustive-deps
  }, [])

  // 第一次有行时不用滚；之后只在键盘所在的行变了才跟着，行情每秒重画不能把用户滚开的表拉回来。
  useEffect(() => {
    if (cursor !== null) virtualizer.scrollToIndex(order.indexOf(cursor), { align: 'auto' })
    // oxlint-disable-next-line react/exhaustive-deps
  }, [cursor])

  return (
    <ContextMenu.Root onOpenChange={setMenuOpen}>
      <div className="kc-dt">
        <ContextMenu.Trigger
          render={
            <div
              tabIndex={0}
              role={rowTree ? 'treegrid' : 'grid'}
              aria-multiselectable="true"
              aria-rowcount={modelRows.length + 1}
              aria-label={t`${label}：上下键挑一行，${hotkeyText('table.copy')} 复制，${hotkeyText('table.save')} 导出，${hotkeyText('table.resetColumns')} 重置列，右键或 ${hotkeyText('table.contextMenu')} 打开菜单`}
              aria-activedescendant={cursor !== null ? rowDomId(cursor) : undefined}
            />
          }
          className="kc-dt-grid"
          onKeyDown={onKeyDown}
          onContextMenu={onMenu}
        >
          <div
            ref={scroller}
            className="kc-dt-scroll"
            // 横向滚开了才给固定列不透明的底和右边的分隔线（样式在 panel.css）；直接改属性，不为它重画整张表。
            onScroll={(event) =>
              event.currentTarget.toggleAttribute('data-scrolled', event.currentTarget.scrollLeft > 0)
            }
          >
            <div className="kc-dt-inner" style={{ width: totalWidth, minWidth: '100%' }}>
              {table.getHeaderGroups().map((group) => (
                <div
                  key={group.id}
                  role="row"
                  aria-rowindex={1}
                  className="kc-dt-head"
                  style={{ gridTemplateColumns: template }}
                >
                  {group.headers.map((head) => {
                    const column = head.column
                    const state = column.getIsSorted()
                    return (
                      <div
                        key={head.id}
                        role="columnheader"
                        aria-sort={state ? (state === 'desc' ? 'descending' : 'ascending') : 'none'}
                        className={`kc-dt-col${alignOf(column.id) === 'right' ? ' is-end' : ''}${stickClass(column.id)}`}
                        style={stickStyle(column.id)}
                      >
                        <button
                          type="button"
                          className={state ? 'is-sorted' : undefined}
                          title={t({ message: `${labelOf(column.id)}：点一下排序，再点反过来`, context: 'tooltip' })}
                          onClick={() => column.toggleSorting()}
                        >
                          {labelOf(column.id)}
                          {state && (
                            <span className="kc-sort-mark" aria-hidden="true">
                              {state === 'desc' ? '▼' : '▲'}
                            </span>
                          )}
                        </button>
                        <span
                          className="kc-dt-resize"
                          role="separator"
                          aria-orientation="vertical"
                          aria-label={t`调整「${labelOf(column.id)}」列宽`}
                          onPointerDown={(event) => startResize(event, column.id, column.getSize())}
                        />
                      </div>
                    )
                  })}
                </div>
              ))}
              <div className="kc-dt-rows" role="rowgroup" style={{ height: virtualizer.getTotalSize() }}>
                {virtualizer.getVirtualItems().map((item) => {
                  const row = modelRows[item.index]
                  const selected = selection.selected.has(row.id)
                  const classes = [
                    'kc-dt-row',
                    selected ? 'is-selected' : '',
                    row.id === cursor ? 'is-cursor' : '',
                    isOpened?.(row.original) ? 'is-opened' : '',
                    rowClass?.(row.original) ?? '',
                  ]
                    .filter(Boolean)
                    .join(' ')
                  const tree = rowTree?.(row.original)
                  return (
                    <div
                      key={row.id}
                      id={rowDomId(row.id)}
                      data-row={row.id}
                      role="row"
                      aria-rowindex={item.index + 2}
                      aria-selected={selected}
                      aria-level={tree?.level}
                      aria-expanded={tree?.expanded}
                      className={classes}
                      style={{ top: item.start, height: ROW_HEIGHT, gridTemplateColumns: template }}
                      onClick={(event) => onRowClick(event, row)}
                    >
                      {row.getVisibleCells().map((cell) => {
                        const column = byId.get(cell.column.id)!
                        const tone = column.tone?.(row.original)
                        const fill = column.fill?.(row.original)
                        return (
                          <div
                            key={cell.id}
                            role="gridcell"
                            data-col={column.id}
                            className={`kc-dt-cell${alignOf(column.id) === 'right' ? ' is-end' : ''}${tone ? ` is-${tone}` : ''}${fill ? ` fill-${fill}` : ''}${stickClass(column.id)}`}
                            style={stickStyle(column.id)}
                            title={column.title?.(row.original)}
                          >
                            {column.render ? column.render(row.original) : column.text(row.original)}
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </ContextMenu.Trigger>
        {foot && <div className="kc-dt-foot">{foot}</div>}
      </div>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="kc-menu-positioner">
          <ContextMenu.Popup className="k-pop" aria-label={t`${label}菜单`}>
            <MenuEntries entries={entries()} />
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
      <span className="kc-visually-hidden" role="status">
        {selection.selected.size > 1 ? t`${plural(selection.selected.size, { other: '选了 # 行' })}` : ''}
      </span>
    </ContextMenu.Root>
  )
}
