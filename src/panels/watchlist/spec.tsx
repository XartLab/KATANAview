// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { textOf } from '../../i18n/text'
import type { Text } from '../../i18n/text'
import { translateText } from '../../i18n/translate-message'
import { CATEGORIES, PRODUCTS, VENUES } from '@katanaview/market/catalog'
import { ChartCandlestick, Columns3, Plus, Search, SlidersHorizontal } from 'lucide-react'
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from '../kit/host'
import { addWatchlistSymbols } from './watchlist-actions'
import { groupTool } from '../kit/toolbar/common-tools'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import type { ColumnSpec, FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { lazyBody, lazyDialog } from '../kit/lazy-body'
import { parseRanges } from '../kit/symbol/watchlist-model'
import { parseHot } from './hot-lists'
import { filterEntries, type FilterKind } from './watchlist-filters'
import { WatchlistFilterTool } from './WatchlistFilterTool'
import { HotListsTool } from './HotListsTool'
import { WatchlistListTool } from './WatchlistListTool'
import { FIN_COLUMN_SPECS } from './fin-columns'
import { CHART_COLUMN_SPECS, CHART_FIELDS } from './chart-columns'

// TradingView 自选（2027-01-02 实测）：添加在列表名旁，单行四列，搜索筛选按需展开。
const fields: FieldSpec[] = [
  {
    key: 'density',
    label: msg`行距`,
    tab: 'table',
    type: 'enum',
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
    tip: msg({ message: '合并：基础币和计价币相同的市场合成一行，成交额与持仓量相加', context: 'tooltip' }),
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
  // 「图」一组的设置（#2978）：分时纵轴、竞价段、日 K 根数。
  ...CHART_FIELDS,
  {
    key: 'summary',
    label: msg`汇总行`,
    tab: 'table',
    type: 'bool',
    default: false,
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
  { key: 'filtersOpen', label: msg`筛选自选`, tab: 'view', type: 'bool', default: false },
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
  { id: 'delta', label: msg`涨跌`, width: 90, align: 'right' },
  { id: 'change', label: msg`涨跌%`, width: 90, align: 'right' },
  { id: 'volume', label: msg`24h 成交额`, width: 100, visible: false, align: 'right' },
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
  // 图：分时小图、日 K 小图（#2978），默认不显示，列设置里成一组「图」。
  ...CHART_COLUMN_SPECS,
]

/** 面板现在显示的是热门榜（只读，不能筛、不能加品种）。 */
const showingHot = (ctx: PanelContext) => parseHot(ctx.settings.hot, ctx.settings.hotVenues) !== null

const filterTool = (kind: FilterKind, label: Text, fold?: number): ToolSpec => ({
  id: kind,
  label,
  side: 'left',
  ...(fold === undefined ? {} : { fold }),
  available: filtersVisible,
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

const toggleMiniK = (ctx: PanelContext) => ctx.dispatch({ type: 'set', key: 'miniK', value: !ctx.settings.miniK })
function AddSymbolTool({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  return (
    <ToolButton label={t`添加品种`} title={t`添加品种`} onClick={() => addWatchlistSymbols(ctx, lists)}>
      <Plus />
    </ToolButton>
  )
}
const toggleFilters = (ctx: PanelContext) =>
  ctx.dispatch({ type: 'set', key: 'filtersOpen', value: !ctx.settings.filtersOpen })
const filtersVisible = (ctx: PanelContext) => !showingHot(ctx) && ctx.settings.filtersOpen === true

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
    id: 'add',
    label: msg`添加品种`,
    side: 'right',
    keep: true,
    available: (ctx) => !showingHot(ctx),
    render: (ctx) => <AddSymbolTool ctx={ctx} />,
  },
  {
    id: 'filters',
    label: msg`筛选自选`,
    side: 'right',
    available: (ctx) => !showingHot(ctx),
    fold: 3,
    render: (ctx) => (
      <ToolButton
        label={t`筛选自选`}
        title={t`筛选自选`}
        pressed={filtersVisible(ctx)}
        onClick={() => toggleFilters(ctx)}
      >
        <Search />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`筛选自选`,
      checked: filtersVisible(ctx),
      onSelect: () => toggleFilters(ctx),
    }),
  },
  {
    id: 'miniK',
    label: msg`迷你 K 线`,
    side: 'right',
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
    side: 'right',
    render: (ctx) => <HotListsTool ctx={ctx} />,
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
    available: filtersVisible,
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
    id: 'settings',
    // 列选择比默认工具（5）晚折叠，用户仍可主动隐藏。
    fold: 4,
    label: msg`设置`,
    side: 'right',
    render: (ctx) => (
      <ToolButton
        label={t`设置`}
        title={t({ message: '表格设置：列、行距', context: 'tooltip' })}
        onClick={() => ctx.toggleSettings()}
      >
        <Columns3 />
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
    lists: lazyDialog(() => import('./ListsDialog'), 'ListsDialog'),
    symbolNote: lazyDialog(() => import('../kit/symbol/SymbolNoteDialog'), 'SymbolNoteDialog'),
    hot: lazyDialog(() => import('./HotListsDialog'), 'HotListsDialog'),
    ranges: lazyDialog(() => import('./RangesDialog'), 'RangesDialog'),
    import: lazyDialog(() => import('./ImportDialog'), 'ImportDialog'),
  },
  Body: lazyBody(() => import('./WatchlistView'), 'WatchlistView'),
  // 列表不要连接也能看能改，价格才要连接。
  status: () => 'ready',
}
