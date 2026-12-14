// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { textOf } from '../../i18n/text'
import type { Text } from '../../i18n/text'
import { translateText } from '../../i18n/translate-message'
import { CATEGORIES, PRODUCTS, VENUES } from '@katanaview/market'
import { Flame, Plus } from 'lucide-react'
import { groupTool } from '../kit/common-tools'
import { resolveColumns } from '../kit/config'
import { ToolButton } from '../kit/PanelToolbar'
import type { ColumnSpec, FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { SectionDeleteDialog } from './SectionDeleteDialog'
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
// 工具条收成一行（#1098，照 TradingView 自选的控制条：列表名下拉、添加、更多）：联动点、列表名、「+」，右边是面板的「⋮」；
// 搜索、热门榜、三个筛选都收进「⋮」（menuOnly），窗格头上本来就有「最大化」。设置在「⋮」里，不再另放齿轮。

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
    tip: msg({ message: '行的高矮，一行一个品种；交易所名在悬停提示里', context: 'tooltip' }),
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
  { key: 'logo', label: msg`显示图标`, tab: 'table', type: 'bool', default: true },
  {
    key: 'symbolText',
    label: msg`品种文字`,
    tab: 'table',
    type: 'enum',
    default: 'code',
    options: [
      ['code', msg`代码`],
      ['name', msg`名称`],
    ],
    tip: msg({ message: '品种列写代码还是中文简称；没有简称的品种照写代码', context: 'tooltip' }),
  },
  {
    key: 'groupBy',
    label: msg`分组`,
    tab: 'table',
    type: 'enum',
    default: 'custom',
    options: [
      ['custom', msg`自定义分组`],
      ['none', msg`不分组`],
      ['currency', msg`币种`],
      ['type', msg`品种类型`],
      ['exchange', msg`交易所`],
    ],
    tip: msg({
      message: '自定义分组用列表里自己加的分组；币种、品种类型、交易所按品种目录里的属性自动分，目录里没有的归「其他」',
      context: 'tooltip',
    }),
  },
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
  { key: 'list', label: msg`列表`, tab: 'view', type: 'text', default: '', maxLength: 64 },
  // 搜索框默认收着，在「⋮」菜单里打开（照 TradingView 自选的控制条：列表名、添加、全屏、更多，没有搜索框）；搜的字不存。
  { key: 'search', label: msg`搜索框`, tab: 'view', type: 'bool', default: false },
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
  { id: 'symbol', label: msg`品种`, width: 220, fixed: true },
  { id: 'price', label: msg`最新价`, width: 110, align: 'right' },
  { id: 'changeAbs', label: msg`涨跌`, width: 90, align: 'right' },
  { id: 'change', label: msg`涨跌%`, width: 90, align: 'right' },
  { id: 'volume', label: msg`24h 成交额`, width: 100, align: 'right', visible: false },
  { id: 'oi', label: msg`持仓量`, width: 100, align: 'right', visible: false },
  { id: 'funding', label: msg`资金费率`, width: 90, align: 'right', visible: false },
]

/** 面板现在显示的是热门榜（只读，不能筛、不能加品种）。 */
const showingHot = (ctx: PanelContext) => parseHot(ctx.settings.hot, ctx.settings.hotVenues) !== null

const filterTool = (kind: FilterKind, label: Text): ToolSpec => ({
  id: kind,
  label,
  side: 'left',
  menuOnly: true,
  available: (ctx) => !showingHot(ctx),
  render: (ctx) => <WatchlistFilterTool ctx={ctx} kind={kind} />,
  // ⋮ 菜单里没法读列表，交易所列全部。
  menu: (ctx) => ({
    type: 'submenu',
    // 带「筛选：」前缀，免得跟下面分组一节里的「交易所」「币种」同名对不上。
    label: t`筛选：${textOf(label)}`,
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
    id: 'search',
    label: msg`搜索品种`,
    side: 'left',
    menuOnly: true,
    available: (ctx) => !showingHot(ctx),
    render: () => null,
    menu: (ctx): MenuEntry => ({
      type: 'item',
      label: t`搜索品种…`,
      checked: ctx.settings.search === true,
      onSelect: () => ctx.dispatch({ type: 'set', key: 'search', value: ctx.settings.search !== true }),
    }),
  },
  {
    id: 'hot',
    label: msg`热门榜`,
    side: 'left',
    menuOnly: true,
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
    // 照 TradingView 自选「⋮」菜单顶上的「表格视图」开关：开是带列头的表格，关是标准行。
    id: 'tableView',
    label: msg`表格视图`,
    side: 'left',
    menuOnly: true,
    render: () => null,
    menu: (ctx): MenuEntry => ({
      type: 'item',
      label: t`表格视图`,
      checked: ctx.settings.layout !== 'standard',
      keepOpen: true,
      onSelect: () =>
        ctx.dispatch({ type: 'set', key: 'layout', value: ctx.settings.layout === 'standard' ? 'table' : 'standard' }),
    }),
  },
  {
    // 照 TradingView 自选「⋮」菜单的 GROUP BY：不分组、自定义分组、币种、品种类型、交易所（没有板块，数据来源未定 #839）；平铺成一节，单选。
    id: 'groupBy',
    label: msg`分组`,
    side: 'left',
    menuOnly: true,
    render: () => null,
    menu: (ctx): MenuEntry => {
      const by = ctx.settings.groupBy ?? 'custom'
      const pick = (label: string, value: string): MenuEntry => ({
        type: 'item',
        label,
        checked: by === value,
        keepOpen: true,
        onSelect: () => ctx.dispatch({ type: 'set', key: 'groupBy', value }),
      })
      return {
        type: 'section',
        label: t`分组`,
        entries: [
          pick(t`不分组`, 'none'),
          pick(t`自定义分组`, 'custom'),
          pick(t`币种`, 'currency'),
          pick(t`品种类型`, 'type'),
          pick(t`交易所`, 'exchange'),
        ],
      }
    },
  },
  {
    // 照 TradingView 自选「⋮」菜单的「自定义列」：每个可开关的列一个勾（品种列固定，不进来）。
    id: 'columns',
    label: msg`自定义列`,
    side: 'left',
    menuOnly: true,
    available: (ctx) => !showingHot(ctx) && ctx.settings.layout !== 'standard',
    render: () => null,
    menu: (ctx): MenuEntry => ({
      type: 'section',
      label: t`自定义列`,
      entries: resolveColumns(ctx.spec.columns, ctx.instance.config.columns).flatMap((column): MenuEntry[] => {
        const spec = ctx.spec.columns?.find((item) => item.id === column.id)
        if (!spec || spec.fixed) return []
        return [
          {
            type: 'item',
            label: textOf(spec.label),
            checked: column.visible,
            keepOpen: true,
            onSelect: () => ctx.dispatch({ type: 'column', id: column.id, visible: !column.visible }),
          },
        ]
      }),
    }),
  },
  {
    // 照 TradingView 自选「⋮」菜单的「商品显示」：Logo 勾选、代码 / 名称单选；平铺成一节。
    id: 'symbolDisplay',
    label: msg`商品显示`,
    side: 'left',
    menuOnly: true,
    render: () => null,
    menu: (ctx): MenuEntry => ({
      type: 'section',
      label: t`商品显示`,
      entries: [
        {
          type: 'item',
          label: t`显示图标`,
          checked: ctx.settings.logo !== false,
          keepOpen: true,
          onSelect: () => ctx.dispatch({ type: 'set', key: 'logo', value: ctx.settings.logo === false }),
        },
        {
          type: 'item',
          label: t`代码`,
          checked: ctx.settings.symbolText !== 'name',
          keepOpen: true,
          onSelect: () => ctx.dispatch({ type: 'set', key: 'symbolText', value: 'code' }),
        },
        {
          type: 'item',
          label: t`名称`,
          checked: ctx.settings.symbolText === 'name',
          keepOpen: true,
          onSelect: () => ctx.dispatch({ type: 'set', key: 'symbolText', value: 'name' }),
        },
      ],
    }),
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
]

export const watchlistSpec: PanelSpec = {
  kind: 'watchlist',
  settingsTitle: msg`表格`,
  tabs: [['table', msg`表格`]],
  fields,
  columns,
  tools,
  dialogs: {
    lists: ListsDialog,
    symbolNote: SymbolNoteDialog,
    hot: HotListsDialog,
    sectionDelete: SectionDeleteDialog,
  },
  Body: WatchlistView,
  // 列表不要连接也能看能改，价格才要连接。
  status: () => 'ready',
}
