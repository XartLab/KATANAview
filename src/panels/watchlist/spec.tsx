// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { textOf } from '../../i18n/text'
import type { Text } from '../../i18n/text'
import { translateText } from '../../i18n/translate-message'
import { CATEGORIES, PRODUCTS, VENUES } from '@katanaview/market/catalog'
import { ChartCandlestick, Flame, Plus, Settings, SlidersHorizontal } from 'lucide-react'
import { groupTool } from '../kit/toolbar/common-tools'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import type { ColumnSpec, FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { SymbolNoteDialog } from '../kit/symbol/SymbolNoteDialog'
import { HotListsDialog } from './HotListsDialog'
import { ListsDialog } from './ListsDialog'
import { ImportDialog } from './ImportDialog'
import { RangesDialog } from './RangesDialog'
import { parseRanges } from '../kit/symbol/watchlist-model'
import { parseHot } from './hot-lists'
import { filterEntries, type FilterKind } from './watchlist-filters'
import { WatchlistFilterTool } from './WatchlistFilterTool'
import { WatchlistListTool } from './WatchlistListTool'
import { WatchlistView } from './WatchlistView'
import { FIN_COLUMN_SPECS } from './fin-columns'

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
    default: 'comfortable',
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
    default: 'table',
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
    key: 'groupStat',
    label: msg`分组统计`,
    tab: 'table',
    type: 'enum',
    default: 'avg',
    options: [
      ['avg', msg`等权平均`],
      ['median', msg`中位数`],
      ['up', msg`上涨占比`],
      ['best', msg`最强`],
      ['worst', msg`最弱`],
    ],
    tip: msg({ message: '分组标题行上写组内哪个涨跌统计（只算有行情的品种）', context: 'tooltip' }),
  },
  { key: 'logo', label: msg`显示图标`, tab: 'table', type: 'bool', default: true },
  {
    key: 'summary',
    label: msg`汇总行`,
    tab: 'table',
    type: 'bool',
    default: true,
    tip: msg({ message: '表尾的 Σ 行：点它换 Min / Max / Avg / Median', context: 'tooltip' }),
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
  { key: 'miniK', label: msg`迷你 K 线`, tab: 'view', type: 'bool', default: false },
  { key: 'list', label: msg`列表`, tab: 'view', type: 'text', default: '', maxLength: 64 },
  // 「全部」「未分组」视图（W12）没有列表可存排序，记在面板上：'column:d' / 'column:a'，空是加进来的顺序。
  { key: 'viewSort', label: msg`视图排序`, tab: 'view', type: 'text', default: '', maxLength: 40 },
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
  // A 股的板块筛选（主板、创业板、科创板、北交所、ETF，多选：逗号隔开）与涨幅、换手、量比的范围（'change:-3:5,turnover:5:'，空的一头不限）。
  {
    key: 'board',
    label: msg({ message: '板块', context: '交易板块' }),
    tab: 'view',
    type: 'text',
    default: 'all',
    // 五个板块全选是 'main,chinext,star,bse,etf'，25 个字
    maxLength: 40,
  },
  { key: 'ranges', label: msg`数值筛选`, tab: 'view', type: 'text', default: '', maxLength: 120 },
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
  { id: 'price', label: msg`最新价`, width: 110, align: 'right' },
  { id: 'change', label: msg`24h 涨跌`, width: 90, align: 'right' },
  { id: 'volume', label: msg`24h 成交额`, width: 100, align: 'right' },
  { id: 'oi', label: msg`持仓量`, width: 100, align: 'right', visible: false },
  { id: 'funding', label: msg`资金费率`, width: 90, align: 'right', visible: false },
  // A 股列（#2168）：默认不显示，不为新列多占像素；要看时在列设置里勾。
  { id: 'board', label: msg({ message: '板块', context: '交易板块' }), width: 72, visible: false },
  { id: 'turnover', label: msg`换手`, width: 72, align: 'right', visible: false },
  { id: 'volRatio', label: msg`量比`, width: 64, align: 'right', visible: false },
  { id: 'mcap', label: msg`总市值`, width: 84, align: 'right', visible: false },
  { id: 'fmcap', label: msg`流通市值`, width: 84, align: 'right', visible: false },
  { id: 'limit', label: msg`涨跌停价`, width: 120, align: 'right', visible: false },
  { id: 'limitGap', label: msg`距涨停`, width: 76, align: 'right', visible: false },
  { id: 'streak', label: msg`连板`, width: 56, align: 'right', visible: false },
  { id: 'addedAt', label: msg`加入日`, width: 90, align: 'right', visible: false },
  { id: 'sinceAdded', label: msg`加入以来`, width: 84, align: 'right', visible: false },
  // 财务：一组十列，默认不显示，列设置里成一组「财务」能整组勾。
  ...FIN_COLUMN_SPECS,
]

/** 面板现在显示的是热门榜（只读，不能筛、不能加品种）。 */
const showingHot = (ctx: PanelContext) => parseHot(ctx.settings.hot, ctx.settings.hotVenues) !== null

const filterTool = (kind: FilterKind, label: Text, fold?: number): ToolSpec => ({
  id: kind,
  label,
  side: 'left',
  ...(fold === undefined ? {} : { fold }),
  available: (ctx) => !showingHot(ctx),
  render: (ctx) => <WatchlistFilterTool ctx={ctx} kind={kind} />,
  // ⋮ 菜单里没法读列表，交易所列全部。
  menu: (ctx) => ({
    type: 'submenu',
    label: textOf(label),
    entries: filterEntries(ctx, kind, kind === 'venue' ? VENUES.map((venue) => venue.id) : null),
  }),
})

/** 板块与数值筛选是 A 股才用的：工具条放不下时比别的工具先收进 ⋮（缺省 5，数大的先收），不挤掉添加与设置。8 只是比现有工具的 5 大即可，没有实测依据，待定。 */
const BOARD_TOOLS_FOLD = 8

// 「全部」「未分组」里加品种：搜索窗把虚拟视图的 id 认成第一个普通列表（ShellDialogs），页脚能换
const addSymbols = (ctx: PanelContext) =>
  ctx.openDialog({ type: 'instruments', mode: 'watchlist', list: String(ctx.settings.list ?? '') })

const toggleMiniK = (ctx: PanelContext) => ctx.dispatch({ type: 'set', key: 'miniK', value: !ctx.settings.miniK })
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
    id: 'miniK',
    label: msg`迷你 K 线`,
    side: 'left',
    available: (ctx) => !showingHot(ctx),
    render: (ctx) => (
      <ToolButton
        label={t`迷你 K 线`}
        title={t`迷你 K 线`}
        pressed={ctx.settings.miniK === true}
        onClick={() => toggleMiniK(ctx)}
      >
        <ChartCandlestick />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`迷你 K 线`,
      checked: ctx.settings.miniK === true,
      onSelect: () => toggleMiniK(ctx),
    }),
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
  filterTool('board', msg({ message: '板块', context: '交易板块' }), BOARD_TOOLS_FOLD),
  {
    id: 'ranges',
    label: msg`数值筛选`,
    side: 'left',
    fold: BOARD_TOOLS_FOLD,
    available: (ctx) => !showingHot(ctx),
    render: (ctx) => (
      <ToolButton
        label={t`数值筛选`}
        pressed={Object.keys(parseRanges(ctx.settings.ranges)).length > 0}
        title={t({ message: '数值筛选：按涨幅、换手、量比的范围留下品种', context: 'tooltip' })}
        onClick={() => ctx.openPanelDialog('ranges')}
      >
        <SlidersHorizontal />
      </ToolButton>
    ),
    menu: (ctx): MenuEntry => ({ type: 'item', label: t`数值筛选…`, onSelect: () => ctx.openPanelDialog('ranges') }),
  },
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
    render: (ctx) => (
      <ToolButton
        label={t`设置`}
        title={t({ message: '表格设置：列、行距', context: 'tooltip' })}
        onClick={() => ctx.toggleSettings()}
      >
        <Settings />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() }),
  },
]

export const watchlistSpec: PanelSpec = {
  kind: 'watchlist',
  settingsTitle: msg`表格`,
  tabs: [['table', msg`表格`]],
  fields,
  columns,
  tools,
  showsOwnTitle: true,
  dialogs: {
    lists: ListsDialog,
    symbolNote: SymbolNoteDialog,
    hot: HotListsDialog,
    ranges: RangesDialog,
    import: ImportDialog,
  },
  Body: WatchlistView,
  // 列表不要连接也能看能改，价格才要连接。
  status: () => 'ready',
}
