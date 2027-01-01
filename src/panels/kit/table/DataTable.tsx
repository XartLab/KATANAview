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
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { useTableDensity } from '../../../analysis/adapters/density'
import { hotkeyKeys, hotkeyText, matchHotkey } from '../../../hotkeys/match'
import { textOf } from '../../../i18n/text'
import { useDisplayZone } from '../../../time/use-display-zone'
import { useGridCountTexts } from '../../../ui/grid-texts'
import { askAgent, isAskAgentKey, panelQuestion } from '../ask-agent'
import { registerDragSource } from '../agent-drag-source'
import { resolveColumns } from '../config'
import { fitWidth, formatSort, parseSort } from './data-table-model'
import { useRevealRow } from './reveal-row'
import { TableFootHintContext } from './table-foot-hint'
import { downloadText } from '../download'
import { usePanelHost } from '../host'
import { MenuEntries } from '../toolbar/MenuEntries'
import type { ColumnSpec, MenuEntry, PanelContext } from '../types'

// 数据表：账户、仓位、订单、交易几张表共用的表格（#237）。表本身是 @katana-ui/react/blocks 的 DataGrid（#1869 拆出去），
// 这里是应用侧的薄适配层：把面板的列配置、排序设置、「问 Agent」、快捷键表与 Lingui 文案接给它，调用方不用改。
// 列的排序、显隐、宽度、顺序由面板自己存（排序在面板设置 sort，列显隐 / 宽度 / 顺序在面板的列配置），所以改设置、Agent 的 panelAction 和表头上的操作是同一条路。
// 行为出处：ATAS X 8.0.15 Tables 四张表，2026-10-11 实测（#232），见 DataGrid。

/** buy、sell 是买卖方向的颜色（买蓝卖橙，跟盘口、下单键一样），不随涨跌配色变；up、down 只给涨跌和盈亏。 */
export type Tone = 'up' | 'down' | 'muted' | 'buy' | 'sell'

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
  /** 嵌入的表独立使用自己声明的列，不套用或改动面板主表的列配置。 */
  fixedLayout?: boolean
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
  /**
   * 从别处打开这张表时落到的那一行：滚进可见区并留在那里，直到人自己滚这张表（规则见 reveal-row.ts）；不动选择与焦点。
   * 行的次序按 rows 算，只给 presorted 的表用（表自己排序时画出来的次序和 rows 不一样）。
   */
  revealRow?: string | null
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
  /** 实时表（DataGrid 的 live）：新来的行亮一下、数字列变了闪涨跌色。只给事件驱动的表（订单、成交），逐笔跳价的表不开。 */
  live?: boolean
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
  // 网格把 tone 原样拼成类名 is-<tone>；buy、sell 的颜色在 styles/panel.css。
  tone: column.tone as GridColumn<Row>['tone'],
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
  fixedLayout = false,
  sortKey = 'sort',
  rows,
  rowId,
  label,
  defaultSort = '',
  onOpen,
  restoreRow,
  revealRow = null,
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
  live,
}: Props<Row>) {
  const { t } = useLingui()
  // 表里的时间文字按全局显示时区写：时区变了表要重画。
  const zone = useDisplayZone()
  const host = usePanelHost()
  const gridColumns = useMemo(() => columns.map(toGridColumn), [columns])
  const known = useMemo(() => columns.map((column) => column.id), [columns])
  const sort = parseSort(ctx.settings[sortKey], known) ?? parseSort(defaultSort, known)
  const specs = (fixedLayout ? columnSpecs : ctx.spec.columns) ?? []
  const resolved = resolveColumns(columnSpecs ?? ctx.spec.columns, fixedLayout ? [] : ctx.instance.config.columns)
  const fixedIds = new Set((columnSpecs ?? specs).filter((spec) => spec.fixed).map((spec) => spec.id))
  // 数字列（右对齐）放不下就加宽：量格子里实际的字（scrollWidth 比 clientWidth 宽就是被截了），把列宽写进列设置（同拖宽），
  // 表自己横向滚动。用户拖窄、数字写长了都不截头几位。量的是 DOM，不调列的 text()（有的列取值会去拉行情）。
  const measure = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!measure.current || !askText) return
    return registerDragSource(measure.current, (event) => {
      if (!(event.target instanceof Element)) return null
      const id = event.target.closest<HTMLElement>('[data-row]')?.dataset.row
      if (id === undefined) return null
      const row = rows.find((item) => rowId(item) === id)
      return row ? askText([row]) : null
    })
  }, [askText, rowId, rows])
  const layout: GridColumnLayout[] = resolved.map((column) => {
    const spec = specs.find((item) => item.id === column.id)
    return {
      ...column,
      label: textOf(spec?.label ?? column.id),
      align: spec?.align === 'right' ? 'end' : 'start',
      fixed: fixedIds.has(column.id),
    }
  })

  useLayoutEffect(() => {
    const rowsEl = measure.current?.querySelectorAll<HTMLElement>('.kc-dt-row')
    if (!rowsEl || fixedLayout) return
    const shown = layout.filter((column) => column.visible)
    const wanted = new Map<string, number>()
    let ruler: CanvasRenderingContext2D | null = null
    for (const row of rowsEl)
      row.querySelectorAll<HTMLElement>('.kc-dt-cell').forEach((cell, index) => {
        const column = shown[index]
        if (!column || column.align !== 'end' || cell.scrollWidth <= cell.clientWidth + 1) return
        const style = getComputedStyle(cell)
        const font = (ruler ??= document.createElement('canvas').getContext('2d'))
        if (!font) return
        font.font = style.font
        const width = fitWidth(
          {
            text: font.measureText(cell.textContent ?? '').width,
            padding: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
            content: cell.scrollWidth,
          },
          Math.max(column.width, wanted.get(column.id) ?? 0),
        )
        if (width !== null) wanted.set(column.id, width)
      })
    for (const [id, width] of wanted) ctx.dispatch({ type: 'column', id, width })
  })

  useRevealRow(measure, revealRow === null ? -1 : rows.findIndex((row) => rowId(row) === revealRow))

  const resetColumns = () => {
    for (const spec of columnSpecs ?? specs) {
      ctx.dispatch({ type: 'column', id: spec.id, visible: spec.visible ?? true, width: spec.width })
      ctx.dispatch({ type: 'moveColumn', id: spec.id, to: specs.findIndex((item) => item.id === spec.id) })
    }
    ctx.dispatch({ type: 'set', key: sortKey, value: defaultSort })
  }

  // 矮面板（面板用 TableDensityContext 给 compact）：行用 DataGrid 最紧的一档；底部说明交给面板收成「?」
  const density = useTableDensity()
  const hintSink = useContext(TableFootHintContext)
  const hint = density === 'compact' && hintSink && typeof foot === 'string' ? foot : null
  useEffect(() => {
    if (hint === null || !hintSink) return
    hintSink(hint)
    return () => hintSink(null)
  }, [hint, hintSink])

  const countTexts = useGridCountTexts()
  const gridHost: DataGridHost = {
    matchKey,
    keysOf,
    askAgent: (text) => void askAgent(host, ctx.openDialog, text === null ? null : panelQuestion(ctx, text)),
    renderMenu: (entries) => <MenuEntries entries={entries as MenuEntry[]} />,
    texts: {
      ...countTexts,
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
    },
  }

  return (
    <DataGridHostProvider value={gridHost}>
      <div ref={measure} style={{ display: 'contents' }}>
        <DataGrid
          columns={gridColumns}
          layout={layout}
          rows={rows}
          rowId={rowId}
          label={label}
          sort={sort}
          sortRemovable={defaultSort === ''}
          onSortChange={(next) => ctx.dispatch({ type: 'set', key: sortKey, value: formatSort(next) })}
          onResize={fixedLayout ? undefined : (id, width) => ctx.dispatch({ type: 'column', id, width })}
          onResetColumns={fixedLayout ? undefined : resetColumns}
          onOpen={onOpen}
          restoreRow={restoreRow}
          rowState={{ isOpened: isOpened }}
          rowClass={rowClass}
          menu={menu as ((rows: Row[]) => readonly GridMenuEntry[]) | undefined}
          extrasFirst={extrasFirst}
          menuTail={menuTail}
          panelMenu={panelMenu}
          rowInfo={rowInfo}
          askText={askText}
          exportName={exportName}
          onExport={downloadText}
          foot={hint === null ? foot : undefined}
          density={density}
          presorted={presorted}
          rowTree={rowTree}
          live={live}
          // 台账表先不收列：按声明顺序收会最先收走「操作」（平仓按钮），看不见平仓比截半列更糟；各表的列优先级另做（#2277）。
          collapseColumns={false}
          timeZone={zone}
          sortLocale="zh-CN"
          classNames={HOOKS}
        />
      </div>
    </DataGridHostProvider>
  )
}
