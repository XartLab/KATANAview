// SPDX-License-Identifier: AGPL-3.0-only
import { translateText } from '../../i18n/translate-message'
import { CATEGORIES, PRODUCTS, VENUES } from '@katanaview/market'
import { Flame, Plus, Settings } from 'lucide-react'
import { groupTool } from '../kit/common-tools'
import { ToolButton } from '../kit/PanelToolbar'
import type { ColumnSpec, FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { SymbolNoteDialog } from '../kit/SymbolNoteDialog'
import { HotListsDialog } from './HotListsDialog'
import { ListsDialog } from './ListsDialog'
import { parseHot } from './hot-lists'
import { filterEntries, type FilterKind } from './watchlist-filters'
import { WatchlistFilterTool } from './WatchlistFilterTool'
import { WatchlistListTool } from './WatchlistListTool'
import { WatchlistView } from './WatchlistView'

// 自选：目录里的「自选」（OpenMarket Watchlist，2026-10-08 读自其用户指南与截图）。第一版（#39 决定 1）：
// 多个列表、增删品种、价格 / 24h 涨跌 / 24h 成交额 / 市场类型字母、持仓量与资金费率（数据源没有就是「—」）、价格闪烁、
// 点列头排序（按列表各自记住）、键盘、多选、联动开图、筛选 chip。列表跟账户走（kit/watchlists.ts），面板只记显示哪一个。
// 工具条就是 OpenMarket 的控制条：列表、筛选 chip、添加、齿轮。

const fields: FieldSpec[] = [
  {
    key: 'density',
    label: '行距',
    tab: 'table',
    type: 'enum',
    default: 'comfortable',
    options: [
      ['comfortable', '宽松'],
      ['compact', '紧凑'],
    ],
    tip: '宽松：名字下面写交易所；紧凑：一行一个品种',
  },
  {
    key: 'layout',
    label: '行样式',
    tab: 'table',
    type: 'enum',
    default: 'table',
    options: [
      ['table', '表格'],
      ['standard', '标准行'],
    ],
    tip: '表格：带列头，可排序、可开关列；标准行：不带列头，一行只写品种、价格和涨跌',
  },
  {
    key: 'rowMode',
    label: '行模式',
    tab: 'table',
    type: 'enum',
    default: 'normal',
    options: [
      ['normal', '普通'],
      ['aggregated', '合并'],
    ],
    tip: '合并：同一个币在多个市场的行合成一行，成交额与持仓量相加',
  },
  { key: 'logo', label: '显示图标', tab: 'table', type: 'bool', default: true },
  {
    key: 'summary',
    label: '汇总行',
    tab: 'table',
    type: 'bool',
    default: true,
    tip: '表尾的 Σ 行：点它换 Min / Max / Avg / Median',
  },
  {
    key: 'summaryStat',
    label: '汇总方式',
    tab: 'view',
    type: 'enum',
    default: 'avg',
    options: [
      ['min', 'Min'],
      ['max', 'Max'],
      ['avg', 'Avg'],
      ['median', 'Median'],
    ],
  },
  // 下面这些在工具条上改，不进设置窗（view 不在 tabs 里），跟着面板存。
  { key: 'list', label: '列表', tab: 'view', type: 'text', default: '', maxLength: 64 },
  {
    key: 'assetClass',
    label: '资产类',
    tab: 'view',
    type: 'enum',
    default: 'all',
    get options(): (readonly [string, string])[] {
      return [
        ['all', '全部资产'],
        ...CATEGORIES.filter(([id]) => id !== 'all').map(([id, label]) => [id, translateText(label)] as const),
      ]
    },
  },
  { key: 'venue', label: '交易所', tab: 'view', type: 'text', default: 'all', maxLength: 32 },
  // 热门榜（#464）：'市场:榜单'（cn:gain），空是显示自选列表；交易所药丸选中的，逗号隔开，空是全部。
  { key: 'hot', label: '热门榜', tab: 'view', type: 'text', default: '', maxLength: 32 },
  { key: 'hotVenues', label: '热门榜的交易所', tab: 'view', type: 'text', default: '', maxLength: 64 },
  {
    key: 'product',
    label: '市场类型',
    tab: 'view',
    type: 'enum',
    default: 'all',
    get options(): (readonly [string, string])[] {
      return [['all', '全部类型'], ...PRODUCTS.map(([id, label]) => [id, translateText(label)] as const)]
    },
  },
]

const columns: ColumnSpec[] = [
  { id: 'symbol', label: '品种', width: 180, fixed: true },
  { id: 'price', label: '价格', width: 110, align: 'right' },
  { id: 'change', label: '24h 涨跌', width: 90, align: 'right' },
  { id: 'volume', label: '24h 成交额', width: 100, align: 'right' },
  { id: 'oi', label: '持仓量', width: 100, align: 'right', visible: false },
  { id: 'funding', label: '资金费率', width: 90, align: 'right', visible: false },
]

/** 面板现在显示的是热门榜（只读，不能筛、不能加品种）。 */
const showingHot = (ctx: PanelContext) => parseHot(ctx.settings.hot, ctx.settings.hotVenues) !== null

const filterTool = (kind: FilterKind, label: string): ToolSpec => ({
  id: kind,
  label,
  side: 'left',
  available: (ctx) => !showingHot(ctx),
  render: (ctx) => <WatchlistFilterTool ctx={ctx} kind={kind} />,
  // ⋮ 菜单里没法读列表，交易所列全部。
  menu: (ctx) => ({
    type: 'submenu',
    label,
    entries: filterEntries(ctx, kind, kind === 'venue' ? VENUES.map((venue) => venue.id) : null),
  }),
})

const addSymbols = (ctx: PanelContext) =>
  ctx.openDialog({ type: 'instruments', mode: 'watchlist', list: String(ctx.settings.list ?? '') })

const tools: ToolSpec[] = [
  groupTool,
  {
    id: 'list',
    label: '列表',
    side: 'left',
    keep: true,
    render: (ctx) => <WatchlistListTool ctx={ctx} />,
    menu: (ctx): MenuEntry => ({ type: 'item', label: '列表…', onSelect: () => ctx.openPanelDialog('lists') }),
  },
  {
    id: 'hot',
    label: '热门榜',
    side: 'left',
    render: (ctx) => (
      <ToolButton
        label="热门榜"
        title="热门榜：涨幅、跌幅、成交量、换手、涨停……选一个榜单，在这里显示成只读的列表"
        onClick={() => ctx.openPanelDialog('hot')}
      >
        <Flame />
      </ToolButton>
    ),
    menu: (ctx): MenuEntry => ({ type: 'item', label: '热门榜…', onSelect: () => ctx.openPanelDialog('hot') }),
  },
  filterTool('assetClass', '资产类'),
  filterTool('venue', '交易所'),
  filterTool('product', '市场类型'),
  {
    id: 'add',
    label: '添加品种',
    side: 'right',
    available: (ctx) => !showingHot(ctx),
    render: (ctx) => (
      <ToolButton label="添加品种" title="添加品种：打开品种搜索，点一下加进这个列表" onClick={() => addSymbols(ctx)}>
        <Plus />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: '添加品种…', onSelect: () => addSymbols(ctx) }),
  },
  {
    id: 'settings',
    label: '设置',
    side: 'right',
    render: (ctx) => (
      <ToolButton label="设置" title="表格设置：列、行距" onClick={() => ctx.toggleSettings()}>
        <Settings />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: '设置', onSelect: () => ctx.toggleSettings() }),
  },
]

export const watchlistSpec: PanelSpec = {
  kind: 'watchlist',
  settingsTitle: '表格',
  tabs: [['table', '表格']],
  fields,
  columns,
  tools,
  dialogs: { lists: ListsDialog, symbolNote: SymbolNoteDialog, hot: HotListsDialog },
  Body: WatchlistView,
  // 列表不要连接也能看能改，价格才要连接。
  status: () => 'ready',
}
