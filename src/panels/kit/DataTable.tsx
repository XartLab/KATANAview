// SPDX-License-Identifier: AGPL-3.0-only
import {
  DataGrid,
  DataGridHostProvider,
  type DataGridHost,
  type GridAction,
  type GridColumn,
  type GridColumnLayout,
  type GridMenuEntry,
} from '@katana-ui/react/blocks'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useMemo, type ReactNode } from 'react'
import { hotkeyKeys, hotkeyText, matchHotkey } from '../../hotkeys/match'
import { textOf } from '../../i18n/text'
import { useDisplayZone } from '../../time/use-display-zone'
import { askAgent, isAskAgentKey } from './ask-agent'
import { resolveColumns } from './config'
import { formatSort, parseSort } from './data-table-model'
import { downloadText } from './download'
import { usePanelHost } from './host'
import { MenuEntries } from './MenuEntries'
import type { ColumnSpec, MenuEntry, PanelContext } from './types'

// 数据表：账户、仓位、订单、交易几张表共用的表格（#237）。表本身是 @katana-ui/react/blocks 的 DataGrid（#1869 拆出去），
// 这里是应用侧的薄适配层：把面板的列配置、排序设置、「问 Agent」、快捷键表与 Lingui 文案接给它，调用方不用改。
// 列的排序、显隐、宽度、顺序由面板自己存（排序在面板设置 sort，列显隐 / 宽度 / 顺序在面板的列配置），所以改设置、Agent 的 panelAction 和表头上的操作是同一条路。
// 行为出处：ATAS X 8.0.15 Tables 四张表，2026-10-11 实测（#232），见 DataGrid。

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

// 旧的 kc-dt-* 类名留给应用的样式与浏览器测试当钩子（皮肤已经在包里，.k-grid-*）。
const HOOKS = {
  root: 'kc-dt',
  grid: 'kc-dt-grid',
  scroll: 'kc-dt-scroll',
  inner: 'kc-dt-inner',
  head: 'kc-dt-head',
  col: 'kc-dt-col',
  rows: 'kc-dt-rows',
  row: 'kc-dt-row',
  cell: 'kc-dt-cell',
  foot: 'kc-dt-foot',
} as const

const toGridColumn = <Row extends object>(column: DataColumn<Row>): GridColumn<Row> => ({
  id: column.id,
  type: column.kind ?? 'text',
  text: column.text,
  sort: column.sort,
  tone: column.tone,
  fill: column.fill,
  title: column.title,
  render: column.render,
  csv: column.csv,
  csvHeader: column.csvHeader,
})

const ACTION_IDS = {
  copy: 'table.copy',
  save: 'table.save',
  resetColumns: 'table.resetColumns',
  contextMenu: 'table.contextMenu',
  askAgent: 'agent.ask',
} as const

const matchKey = (event: Parameters<NonNullable<DataGridHost['matchKey']>>[0]): GridAction | null => {
  if (isAskAgentKey(event)) return 'askAgent'
  const action = matchHotkey(event, ['table'])
  return (Object.keys(ACTION_IDS) as GridAction[]).find((key) => ACTION_IDS[key] === action) ?? null
}
const keysOf = (action: GridAction): string | undefined => hotkeyKeys(ACTION_IDS[action])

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
  // 表里的时间文字按全局显示时区写：时区变了表要重画。
  const zone = useDisplayZone()
  const host = usePanelHost()
  const gridColumns = useMemo(() => columns.map(toGridColumn), [columns])
  const known = useMemo(() => columns.map((column) => column.id), [columns])
  const sort = parseSort(ctx.settings[sortKey], known) ?? parseSort(defaultSort, known)
  const resolved = resolveColumns(columnSpecs ?? ctx.spec.columns, ctx.instance.config.columns)
  const specs = ctx.spec.columns ?? []
  const fixedIds = new Set((columnSpecs ?? specs).filter((spec) => spec.fixed).map((spec) => spec.id))
  const layout: GridColumnLayout[] = resolved.map((column) => {
    const spec = specs.find((item) => item.id === column.id)
    return {
      ...column,
      label: textOf(spec?.label ?? column.id),
      align: spec?.align === 'right' ? 'end' : 'start',
      fixed: fixedIds.has(column.id),
    }
  })

  const resetColumns = () => {
    for (const spec of columnSpecs ?? specs) {
      ctx.dispatch({ type: 'column', id: spec.id, visible: spec.visible ?? true, width: spec.width })
      ctx.dispatch({ type: 'moveColumn', id: spec.id, to: specs.findIndex((item) => item.id === spec.id) })
    }
    ctx.dispatch({ type: 'set', key: sortKey, value: defaultSort })
  }

  const gridHost: DataGridHost = {
    matchKey,
    keysOf,
    askAgent: (text) => void askAgent(host, ctx.openDialog, text),
    renderMenu: (entries) => <MenuEntries entries={entries as MenuEntry[]} />,
    labels: {
      copy: t`复制`,
      save: t`导出 CSV…`,
      resetColumns: t`重置列`,
      askAgent: t`问 Agent`,
      gridLabel: (label) =>
        t`${label}：上下键挑一行，${hotkeyText('table.copy')} 复制，${hotkeyText('table.save')} 导出，${hotkeyText('table.resetColumns')} 重置列，右键或 ${hotkeyText('table.contextMenu')} 打开菜单`,
      menuLabel: (label) => t`${label}菜单`,
      sortTitle: (column) => t({ message: `${column.label}：点一下排序，再点反过来`, context: 'tooltip' }),
      resizeLabel: (column) => t`调整「${column.label}」列宽`,
      selectedRows: (selected) => t`${plural(selected.size, { other: '选了 # 行' })}`,
      // KatanaUI 0.4.0 起表会收列、挪行、收分节（KatanaUI #122、#84、#87），宿主不给就是英文默认。
      moreRows: (hidden) => t`${plural(hidden, { other: '另有 # 行' })}`,
      moreColumns: (hidden) => t`+${hidden} 列`,
      collapseColumns: t`收起列`,
      rowActions: t`行操作`,
      rowOrder: {
        moveUp: t`上移`,
        moveDown: t`下移`,
        moveTop: t`移到最前`,
        moveBottom: t`移到最后`,
        sorted: t`先清掉列排序才能挪行`,
        moved: ({ count, position, total }) =>
          count > 1
            ? t`${count} 行已挪到第 ${position} 位，共 ${total} 行`
            : t`已挪到第 ${position} 位，共 ${total} 行`,
        cancelled: t`已取消挪动`,
      },
      sections: { collapse: t`收起分节`, expand: t`展开分节` },
      columnMenu: {
        sortAsc: t`升序`,
        sortDesc: t`降序`,
        clearSort: t`清除排序`,
        pin: t`固定到左边`,
        unpin: t`取消固定`,
        hide: t`隐藏列`,
        moveLeft: t`左移`,
        moveRight: t`右移`,
        fitContent: t`适应内容`,
        fitAll: t`全部列适应内容`,
        label: (column) => t`${column.label}列菜单`,
      },
    },
  }

  return (
    <DataGridHostProvider value={gridHost}>
      <DataGrid
        // KatanaUI 0.4.0 起表默认收列（KatanaUI #122）；哪些表收、列怎么排优先级在 #2274 定，先保持原来的横向滚动。
        collapseColumns={false}
        columns={gridColumns}
        layout={layout}
        rows={rows}
        rowId={rowId}
        label={label}
        sort={sort}
        sortRemovable={defaultSort === ''}
        onSortChange={(next) => ctx.dispatch({ type: 'set', key: sortKey, value: formatSort(next) })}
        onResize={(id, width) => ctx.dispatch({ type: 'column', id, width })}
        onResetColumns={resetColumns}
        onOpen={onOpen}
        restoreRow={restoreRow}
        isOpened={isOpened}
        rowClass={rowClass}
        menu={menu as ((rows: Row[]) => readonly GridMenuEntry[]) | undefined}
        extrasFirst={extrasFirst}
        menuTail={menuTail}
        panelMenu={panelMenu}
        rowInfo={rowInfo}
        askText={askText}
        exportName={exportName}
        onExport={downloadText}
        foot={foot}
        presorted={presorted}
        rowTree={rowTree}
        timeZone={zone}
        sortLocale="zh-CN"
        classNames={HOOKS}
      />
    </DataGridHostProvider>
  )
}
