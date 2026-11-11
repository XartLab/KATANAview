// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { textOf } from '../../i18n/text'
import type { Text } from '../../i18n/text'
import { translateText } from '../../i18n/translate-message'
import { CATEGORIES, PRODUCTS, VENUES } from '@katanaview/market'
import { Flame, Plus, Settings } from 'lucide-react'
import { groupTool } from '../kit/common-tools'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import type { ColumnSpec, FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { SymbolNoteDialog } from '../kit/SymbolNoteDialog'
import { HotListsDialog } from './HotListsDialog'
import { ListAlertDialog } from './ListAlertDialog'
import { ListPromptDialog } from './ListPromptDialog'
import { ListsDialog } from './ListsDialog'
import { parseHot } from './hot-lists'
import { watchlistSettingsEntries } from './watchlist-settings-entries'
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
    label: msg`行距`,
    tab: 'table',
    type: 'enum',
    // 默认紧凑（一行一个品种）：TradingView 自选就是单行（tradingview.com/chart，2026-11-11 实操）。
    default: 'compact',
    options: [
      ['comfortable', msg`宽松`],
      ['compact', msg`紧凑`],
    ],
    tip: msg({ message: '宽松：名字下面写交易所；紧凑：一行一个品种', context: 'tooltip' }),
  },
  {
    key: 'layout',
    label: msg`行样式`,
    tab: 'table',
    type: 'enum',
    // 默认标准行：用户在 TradingView 里用的就是这种（2026-11-11 的截图）。
    default: 'standard',
    options: [
      ['table', msg`表格`],
      ['standard', msg`标准行`],
    ],
    tip: msg({
      message: '表格：带列头，可排序、可开关列；标准行：不带列头，一行只写品种、价格和涨跌',
      context: 'tooltip',
    }),
  },
  {
    key: 'rowMode',
    label: msg`行模式`,
    tab: 'table',
    type: 'enum',
    default: 'normal',
    options: [
      ['normal', msg`普通`],
      ['aggregated', msg`合并`],
    ],
    tip: msg({ message: '合并：同一个币在多个市场的行合成一行，成交额与持仓量相加', context: 'tooltip' }),
  },
  {
    key: 'groupBy',
    label: msg`分组方式`,
    tab: 'table',
    type: 'enum',
    // 照 TradingView 自选设置里的分组方式（tradingview.com/chart，2026-11-11 实操）：不分组、自定义分组（列表里自己建的分组）、资产类、交易所；
    // 默认是自定义分组，列表里没建分组时看着跟不分组一样。资产类与交易所的组由程序按行算出来，只读。
    default: 'custom',
    options: [
      ['none', msg`不分组`],
      ['custom', msg`自定义分组`],
      ['assetClass', msg`资产类`],
      ['venue', msg`交易所`],
    ],
    tip: msg({
      message: '自定义分组：列表里自己建的分组；资产类、交易所：程序按品种分好的只读组，这两种和不分组时不能手动排顺序',
      context: 'tooltip',
    }),
  },
  { key: 'logo', label: msg`显示图标`, tab: 'table', type: 'bool', default: true },
  {
    key: 'symbolDisplay',
    label: msg`品种显示`,
    tab: 'table',
    type: 'enum',
    // 照 TradingView 自选设置菜单的 SYMBOL DISPLAY（tradingview.com/chart，2026-11-11 实操）：表格行里品种一格写代码还是写名称。
    default: 'symbol',
    options: [
      ['symbol', msg`代码`],
      ['name', msg`名称`],
    ],
  },
  {
    key: 'summary',
    label: msg`汇总行`,
    tab: 'table',
    type: 'bool',
    // 照 TradingView：汇总行（最小、最大、平均、中位数）只在 Advanced view 里，普通自选没有（帮助页读于 2026-11-11，主会话）。
    default: false,
    tip: msg({ message: '表尾的 Σ 行：点它换 Min / Max / Avg / Median', context: 'tooltip' }),
  },
  {
    key: 'search',
    label: msg`显示搜索框`,
    tab: 'table',
    type: 'bool',
    default: false,
    tip: msg({ message: '在表上面显示一行搜索框，只筛这个面板看到的行，不存', context: 'tooltip' }),
  },
  {
    key: 'summaryStat',
    label: msg`汇总方式`,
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
  { key: 'list', label: msg`列表`, tab: 'view', type: 'text', default: '', maxLength: 64 },
  {
    key: 'assetClass',
    label: msg`资产类`,
    tab: 'view',
    type: 'enum',
    default: 'all',
    get options(): (readonly [string, string])[] {
      return [
        ['all', t`全部资产`],
        ...CATEGORIES.filter(([id]) => id !== 'all').map(([id, label]) => [id, translateText(label)] as const),
      ]
    },
  },
  { key: 'venue', label: msg`交易所`, tab: 'view', type: 'text', default: 'all', maxLength: 32 },
  // 热门榜（#464）：'市场:榜单'（cn:gain），空是显示自选列表；交易所药丸选中的，逗号隔开，空是全部。
  { key: 'hot', label: msg`热门榜`, tab: 'view', type: 'text', default: '', maxLength: 32 },
  { key: 'hotVenues', label: msg`热门榜的交易所`, tab: 'view', type: 'text', default: '', maxLength: 64 },
  {
    key: 'product',
    label: msg`市场类型`,
    tab: 'view',
    type: 'enum',
    default: 'all',
    get options(): (readonly [string, string])[] {
      return [['all', t`全部类型`], ...PRODUCTS.map(([id, label]) => [id, translateText(label)] as const)]
    },
  },
]

const columns: ColumnSpec[] = [
  { id: 'symbol', label: msg`品种`, width: 180, fixed: true },
  // 列名照 TradingView（最新价、涨跌额、涨跌幅、成交量）；24 小时的口径写在列头的悬停说明里，不占列头。
  // 默认只显示 品种 · 最新价 · 涨跌 · 涨跌%：TradingView 自选默认就是 Symbol · Last · Chg · Chg%（tradingview.com/chart 实操，2026-11-11，主会话）。
  { id: 'price', label: msg`最新价`, width: 110, align: 'right' },
  { id: 'changeAbs', label: msg`涨跌`, width: 90, align: 'right' },
  { id: 'change', label: msg`涨跌%`, width: 90, align: 'right' },
  { id: 'volume', label: msg`成交额`, width: 100, align: 'right', visible: false },
  { id: 'oi', label: msg`持仓量`, width: 100, align: 'right', visible: false },
  { id: 'funding', label: msg`资金费率`, width: 90, align: 'right', visible: false },
]

/** 面板现在显示的是热门榜（只读，不能筛、不能加品种）。 */
const showingHot = (ctx: PanelContext) => parseHot(ctx.settings.hot, ctx.settings.hotVenues) !== null

const filterTool = (kind: FilterKind, label: Text): ToolSpec => ({
  id: kind,
  label,
  side: 'left',
  available: (ctx) => !showingHot(ctx),
  render: (ctx) => <WatchlistFilterTool ctx={ctx} kind={kind} />,
  // ⋮ 菜单里没法读列表，交易所列全部。
  menu: (ctx) => ({
    type: 'submenu',
    label: textOf(label),
    entries: filterEntries(ctx, kind, kind === 'venue' ? VENUES.map((venue) => venue.id) : null),
  }),
})

const addSymbols = (ctx: PanelContext) =>
  ctx.openDialog({ type: 'instruments', mode: 'watchlist', list: String(ctx.settings.list ?? '') })

const tools: ToolSpec[] = [
  groupTool,
  {
    id: 'list',
    label: msg`列表`,
    side: 'left',
    keep: true,
    render: (ctx) => <WatchlistListTool ctx={ctx} />,
    menu: (ctx): MenuEntry => ({ type: 'item', label: t`列表…`, onSelect: () => ctx.openPanelDialog('lists') }),
  },
  {
    id: 'hot',
    label: msg`热门榜`,
    side: 'left',
    render: (ctx) => (
      <ToolButton
        label={t`热门榜`}
        title={t({
          message: '热门榜：涨幅、跌幅、成交量、换手、涨停……选一个榜单，在这里显示成只读的列表',
          context: 'tooltip',
        })}
        onClick={() => ctx.openPanelDialog('hot')}
      >
        <Flame />
      </ToolButton>
    ),
    menu: (ctx): MenuEntry => ({ type: 'item', label: t`热门榜…`, onSelect: () => ctx.openPanelDialog('hot') }),
  },
  filterTool('assetClass', msg`资产类`),
  filterTool('venue', msg`交易所`),
  filterTool('product', msg`市场类型`),
  {
    id: 'add',
    label: msg`添加品种`,
    side: 'right',
    available: (ctx) => !showingHot(ctx),
    render: (ctx) => (
      <ToolButton
        label={t`添加品种`}
        title={t({ message: '添加品种：打开品种搜索，点一下加进这个列表', context: 'tooltip' })}
        onClick={() => addSymbols(ctx)}
      >
        <Plus />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`添加品种…`, onSelect: () => addSymbols(ctx) }),
  },
  {
    id: 'settings',
    label: msg`设置`,
    side: 'right',
    render: (ctx) => <DropdownTool label={<Settings />} title={t`设置`} entries={watchlistSettingsEntries(ctx)} />,
    menu: (ctx) => ({ type: 'submenu', label: t`设置`, entries: watchlistSettingsEntries(ctx) }),
  },
]

export const watchlistSpec: PanelSpec = {
  kind: 'watchlist',
  settingsTitle: msg`表格`,
  tabs: [['table', msg`表格`]],
  fields,
  columns,
  tools,
  // 工具条默认只留 联动点 · 列表名 ‖ 添加 · 设置（照 TradingView 的面板头：列表名、+、三点菜单，帮助页与 tradingview.com/chart 实操，2026-11-11，主会话）；
  // 热门榜与三个筛选收起来，⋮ 菜单里照旧能用。
  defaultHiddenTools: ['hot', 'assetClass', 'venue', 'product'],
  dialogs: {
    lists: ListsDialog,
    listPrompt: ListPromptDialog,
    listAlert: ListAlertDialog,
    symbolNote: SymbolNoteDialog,
    hot: HotListsDialog,
  },
  Body: WatchlistView,
  // 列表不要连接也能看能改，价格才要连接。
  status: () => 'ready',
}
