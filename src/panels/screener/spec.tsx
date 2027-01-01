// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { groupTool } from '../kit/toolbar/common-tools'
import type { ColumnSpec, FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { ColumnsTool } from './ColumnsTool'
import { RefreshTool } from './RefreshTool'
import { columnEntries, REFRESH_OPTIONS, refreshEntries, refreshLabel } from './screener-menus'
import { DEFAULT_COLUMNS, fieldLabel, SCREENER_FIELDS } from './screener-model'
import { ScreensTool } from './ScreensTool'
import { lazyBody, lazyDialog } from '../kit/lazy-body'

const ConditionDialog = lazyDialog(() => import('./ConditionDialog'), 'ConditionDialog')
const ScreenNameDialog = lazyDialog(() => import('./ScreenNameDialog'), 'ScreenNameDialog')

const ScreenerBody = lazyBody(() => import('./ScreenerBody'), 'ScreenerBody')

// 筛选器（#705）：目录「研究」组。照 TradingView 的加密筛选器（Crypto / CEX screener，2026-10-26 读帮助页「TradingView Screeners walkthrough」）：
// 筛选条、方案菜单、列组合、按列排序、自动刷新（10 秒 / 1 分钟 / 不刷新）、导出 CSV、送进自选。第一版只有加密（标准数据集 crypto.tickers），股票另做（#626）。
// 要交互（改条件、存方案、送进自选），按决策记录 0030 的分界做成专门面板；数据仍走 0030 的数据集契约，换源不改面板。
// 结果图表视图（TradingView 的 Chart view，对齐表 8.1 第 8 行）这一版没做。

/** 列的名字在取的时候翻（getter），不在模块顶层定死。 */
const columnSpecs = (): ColumnSpec[] =>
  SCREENER_FIELDS.map((field) => ({
    id: field.id,
    label: fieldLabel(field.id),
    width: field.width,
    ...(field.kind === 'number' ? { align: 'right' as const } : {}),
    ...(field.id === 'symbol' ? { fixed: true } : {}),
    ...(DEFAULT_COLUMNS.includes(field.id) ? {} : { visible: false }),
  }))

/** 筛选条件（JSON，见 kit/screens.ts 的 ScreenCondition）、正在用的方案 id、排序、自动刷新：都在工具条和筛选条上改，设置页里不列。 */
const fields = (): FieldSpec[] => [
  { key: 'conditions', label: t`筛选条件`, tab: 'view', type: 'text', default: '[]', maxLength: 4000 },
  { key: 'screen', label: t`筛选方案`, tab: 'view', type: 'text', default: '', maxLength: 64 },
  { key: 'sort', label: t`排序`, tab: 'view', type: 'text', default: 'changePercent:desc', maxLength: 80 },
  {
    key: 'refresh',
    label: t`自动刷新`,
    tab: 'view',
    type: 'enum',
    default: '60',
    options: REFRESH_OPTIONS.map((value) => [value, refreshLabel(value)] as const),
  },
]

const tools = (): ToolSpec[] => [
  groupTool,
  { id: 'screens', label: t`筛选方案`, side: 'left', keep: true, render: (ctx) => <ScreensTool ctx={ctx} /> },
  {
    id: 'columns',
    label: t`列组合`,
    side: 'right',
    render: (ctx) => <ColumnsTool ctx={ctx} />,
    menu: (ctx) => ({ type: 'submenu', label: t`列组合`, entries: columnEntries(ctx) }),
  },
  {
    id: 'refresh',
    label: t`自动刷新`,
    side: 'right',
    render: (ctx) => <RefreshTool ctx={ctx} />,
    menu: (ctx) => ({ type: 'submenu', label: t`自动刷新`, entries: refreshEntries(ctx) }),
  },
]

// 列名、设置项、工具名都在取的时候翻（getter），不在模块顶层定死（docs/contributing/i18n.md）。
export const screenerSpec: PanelSpec = {
  kind: 'screener',
  tabs: [],
  get fields() {
    return fields()
  },
  get columns() {
    return columnSpecs()
  },
  get tools() {
    return tools()
  },
  Body: ScreenerBody,
  dialogs: { condition: ConditionDialog, screenName: ScreenNameDialog },
  status: () => 'ready',
}
