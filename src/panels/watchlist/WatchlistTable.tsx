// SPDX-License-Identifier: AGPL-3.0-only
import { useCanOpen } from './use-can-open'
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { textOf } from '../../i18n/text'
import { hotkeyText } from '../../hotkeys/match'
import { ContextMenu } from '@base-ui/react/context-menu'
import { useSelector } from '@tanstack/react-store'
import { useId, useState, type RefObject } from 'react'
import { WatchlistSectionRow } from './WatchlistSectionRow'
import { resolveColumns } from '../kit/config'
import { usePanelHost } from '../kit/host'
import { MenuEntries } from '../kit/MenuEntries'
import type { PanelContext } from '../kit/types'
import { flagOf, watchlistSections, type Watchlist } from '../kit/watchlists'
import { SUMMARY_STATS, type RowGroup, type SummaryStat } from '../kit/watchlist-model'
import { orderBlock } from './watchlist-order'
import { autoGroupLabel, groupByOf } from './watchlist-filters'
import { watchlistName } from '../kit/watchlist-name'
import { usePriceFlash } from './use-price-flash'
import { useWatchlistSelection } from './use-watchlist-selection'
import { useWatchlistActions } from './use-watchlist-actions'
import { useWatchlistFocus } from './use-watchlist-focus'
import { useWatchlistDrag } from './use-watchlist-drag'
import { useWatchlistKeys, type MenuOn } from './use-watchlist-keys'
import { panelMenuEntries, sectionMenuEntries, type MenuModel } from './watchlist-menu-entries'
import { rowMenuEntries } from './watchlist-row-menu'
import { WatchlistColumnHeader } from './WatchlistColumnHeader'
import { WatchlistRow } from './WatchlistRow'
import { WatchlistSummaryRow } from './WatchlistSummaryRow'

// 自选的表（照 OpenMarket Watchlist）：一行一个品种，点列头排序（按列表各自记住）。键盘照它的键位表（use-watchlist-keys）；
// 「在图上打开」是换联动组里的品种（跟换品种走同一条 ctx.dispatch）。价格变了闪一下：涨绿、跌红。
// 语义是 ARIA grid：焦点停在表上，aria-activedescendant 指着键盘所在的那一行。
// 分组（#468，照 TradingView 自选的 section）：标题行插在组前，折叠的组只剩标题行；品种拖到别的行或标题行上换位置、进出分组
// （HTML 拖放，跟工作区标签一样），右键菜单里也能「移到分组」，键盘用户不靠拖。落点怎么算在 kit/watchlist-model.ts 的 dropPlace。
// 手动排顺序的键盘与菜单（#704，算法在 watchlist-order.ts）：Alt+↑↓ 挪选中的行，行菜单里也有上移、下移（不靠拖也能排）；
// 按列排序、搜索筛选、合并行时挡住并说为什么，筛选、合并时行也不能拖。改顺序走列表的 place 动作。
// 这个文件只管把几块拼起来：行（WatchlistRow）、列头、汇总行、选择（use-watchlist-selection）、动作（use-watchlist-actions）、
// 拖动（use-watchlist-drag）、键盘与右键入口（use-watchlist-keys）、菜单项（watchlist-menu-entries）。

/** 告警触发后这一行亮多久（毫秒）。 */
const FIRED_MS = 3000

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
  const rowId = (ref: string) => `${id}-${order.indexOf(ref)}`
  const [menuOn, setMenuOn] = useState<MenuOn>('panel')
  const { flashes, ticks, done } = usePriceFlash(rows)
  const alertBook = useSelector(host.store, (state) => state.prefs.alerts)
  // 照 OpenMarket：有生效告警的行带铃铛和条数；告警刚触发的那一行亮一下。
  const armed = new Map<string, number>()
  for (const alert of alertBook.alerts)
    if (alert.status === 'active') armed.set(alert.symbol, (armed.get(alert.symbol) ?? 0) + 1)
  // 亮不亮看告警触发了多久，要读当下的时间；行情每秒都在重画，过了 3 秒下一次重画就不亮了（亮本身是 CSS 动画，只播 3 秒）。
  // oxlint-disable-next-line react/purity
  const now = Date.now()
  const fired = new Set(alertBook.log.filter((item) => now - item.at < FIRED_MS).map((item) => item.symbol))
  const comfortable = ctx.settings.density !== 'compact'
  // 标准行（照 TradingView）：不带列头，一行只写品种、价格、涨跌。
  const standard = ctx.settings.layout === 'standard'
  const showLogo = ctx.settings.logo !== false
  const columns = resolveColumns(ctx.spec.columns, ctx.instance.config.columns).filter(
    (column) => column.visible && (!standard || ['symbol', 'price', 'changeAbs', 'change'].includes(column.id)),
  )
  const stat: SummaryStat = SUMMARY_STATS.find((item) => item === ctx.settings.summaryStat) ?? 'avg'
  const showSummary = ctx.settings.summary !== false
  /** 列头悬停里写的口径：这几列是 24 小时滚动的，不占列头。 */
  const caliber = (column: string): string =>
    column === 'changeAbs' || column === 'change' || column === 'volume'
      ? t({ message: '24 小时', context: 'tooltip' })
      : ''
  const label = (column: string) => {
    const spec = ctx.spec.columns?.find((item) => item.id === column)
    return spec ? textOf(spec.label) : column
  }
  // 手动排顺序挡不挡：合并行、搜索筛选开着时不能用键盘与菜单排。排序是一次性的（排完的顺序就存在列表里），不挡。
  const aggregated = ctx.settings.rowMode === 'aggregated'
  // 分组方式是资产类、交易所时组由程序算，不分组时列表里自己建的分组被藏起来：这两种情况里看到的先后不是列表里的先后，不能排。
  const groupBy = groupByOf(ctx)
  const grouped =
    groupBy === 'assetClass' || groupBy === 'venue' || (groupBy === 'none' && watchlistSections(list).length > 0)
  const block = orderBlock({ filtered, aggregated, grouped })
  const canDrag = !filtered && !aggregated && !grouped

  const picking = useWatchlistSelection({ ctx, order, rowId, followMoves: block === null })
  const { selection, opened, cursor, targets, onRowClick } = picking
  const actions = useWatchlistActions({ list, lists, groups, rows, order, block, picking, onMessage })
  const drag = useWatchlistDrag({ list, groups, order, picking, actions })
  const found = useWatchlistFocus({ list, groups, picking, act: actions.act })
  const { onKeyDown, onMenu } = useWatchlistKeys({ ctx, lists, order, rowId, picking, actions, setMenuOn })
  const canOpen = useCanOpen(ctx)
  const model: MenuModel = { ctx, list, lists, groups, actions, block, canOpen, host, open: picking.open, onAdd }
  const { editing, setEditing, act, remove, sortBy } = actions

  // 列宽按设置的比例分；窄到放不下最小宽度时表横着滚（OpenMarket 是把放不下的列收进 +N，第二版再说）。
  const template = columns
    // 照 TradingView 自选（tradingview.com/chart，2026-11-11 实操）：品种一列吃掉剩下的宽度，数值列只占内容的宽、靠右挤在一起，
    // 不按比例摊开。最小宽 120 / 72 是原来 140 / 76 收窄的，原型定的，待用户看过。
    .map((column) =>
      column.id === 'symbol'
        ? 'minmax(120px, 1fr)'
        : // 拖过列宽的列按存的宽（跟默认宽不一样就是拖过的），没拖过的照内容。
          column.width !== ctx.spec.columns?.find((item) => item.id === column.id)?.width
          ? `${column.width}px`
          : 'minmax(72px, max-content)',
    )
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

  const renderRow = (row: (typeof rows)[number], index: number) => (
    <WatchlistRow
      key={row.ref}
      row={row}
      index={index}
      domId={rowId(row.ref)}
      selected={selection.selected.has(row.ref)}
      isCursor={row.ref === cursor}
      isOpened={row.ref === opened}
      fired={fired.has(row.ref)}
      found={found.has(row.ref)}
      dragging={drag.dragging?.includes(row.ref) ?? false}
      mark={drag.dropMark({ ref: row.ref })}
      flash={flashes.get(row.ref)}
      tick={ticks.get(row.ref)}
      onFlashDone={done}
      bells={armed.get(row.ref) ?? 0}
      flag={flagOf(lists, row.ref)}
      note={notes[row.ref]}
      standard={standard}
      showLogo={showLogo}
      byName={ctx.settings.symbolDisplay === 'name'}
      comfortable={comfortable}
      columns={columns}
      canDrag={canDrag}
      onClick={onRowClick}
      onDragStart={drag.onDragStart}
      onDragEnd={drag.endDrag}
      onDragOver={drag.onDragOver}
      onDrop={drag.onDrop}
      onRemove={(ref) => remove([ref])}
    />
  )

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
        <WatchlistColumnHeader
          columns={columns}
          sort={list.sort}
          hidden={standard}
          label={label}
          caliber={caliber}
          onResize={(column, width) => ctx.dispatch({ type: 'column', id: column, width })}
          widthOf={(column) => columns.find((item) => item.id === column)?.width ?? 90}
          onSort={(column) => {
            sortBy(column)
            tableRef.current?.focus()
          }}
        />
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
              drop={drag.dropMark({ section: group.section.id })}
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
              onDragStart={
                canDrag ? (event) => group.section && drag.onSectionDragStart(event, group.section.id) : undefined
              }
              onDragEnd={drag.endDrag}
              onDragOver={(event) => group.section && drag.onDragOver(event, { section: group.section.id })}
              onDrop={(event) => group.section && drag.onDrop(event, { section: group.section.id })}
            />
          ),
          ...(group.section?.collapsed ? [] : group.rows).map((row) => renderRow(row, ++rowIndex)),
        ])}
        {showSummary && (
          <WatchlistSummaryRow
            columns={columns}
            rows={rows}
            stat={stat}
            rowCount={rowCount}
            onStat={(next) => ctx.dispatch({ type: 'set', key: 'summaryStat', value: next })}
          />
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
                  ? sectionMenuEntries(model, menuOn.section)
                  : menuOn === 'rows' && targets().length
                    ? rowMenuEntries(model, targets())
                    : panelMenuEntries(model)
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
