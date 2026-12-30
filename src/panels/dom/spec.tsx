// SPDX-License-Identifier: AGPL-3.0-only
import { exitField } from '../ledger-tables/panel-exits'
import { BOOK_COLORS, BOOK_TEXT } from '../kit/market/book-defaults'
import { msg, t } from '@lingui/core/macro'
import { AlignCenter, Eraser, LayoutGrid, Settings } from 'lucide-react'
import { hotkeyText } from '../../hotkeys/match'
import { groupTool, segmentTool, symbolTool } from '../kit/toolbar/common-tools'
import { signalFields } from './dom-signal-fields'
import { confirmAboveField } from '../kit/order/confirm-rule'
import { sameSymbol } from '../kit/attention'
import { GroupingTool } from '../kit/toolbar/GroupingTool'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import { templateEntries } from '../kit/settings/TemplatesDialog'
import type { Text } from '../../i18n/text'
import type { ColumnSpec, FieldSpec, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { lazyBody, lazyDialog } from '../kit/lazy-body'
import { useContext } from 'react'
import { BookVenues } from '../kit/market/book-venues'
import { domMenu, domViews } from './dom-views'

// 市场深度（DOM）：功能照 OpenMarket 的 Order Book DOM（六列、单位、价位合并、灵敏度、主题、回到中间、Link）。
// ATAS Smart DOM 补上的（2026-10-22 照其知识库的列、设置与热键）：成交自清、清空、笔数模式、直方 / 数字、成交量、最新成交、
// 挂单增减三种模式、增减与成交、中心线、自动回中、数字缩写与小数位、档距热键。挂单笔数、价差内成交、在梯子上下单以后再加；下单要先有 Execution Gateway。

const UNITS: readonly (readonly [string, Text])[] = [
  ['usd', '$'],
  ['base', msg`币`],
]
const DEPTHS: readonly (readonly [string, Text])[] = [
  ['single', msg`单档`],
  ['cumulative', msg`累计`],
]
const THEMES = [
  ['ocean', 'Ocean'],
  ['katana', 'KATANA'],
  ['default', msg`默认`],
  ['sunset', msg`日落`],
  ['marine', msg`海洋`],
  ['storm', msg`风暴`],
] as const

const fields: FieldSpec[] = [
  { key: 'queueLayout', label: msg`MBO 排队视图`, tab: 'display', type: 'bool', default: false },
  {
    key: 'density',
    label: msg`行密度`,
    tab: 'display',
    type: 'enum',
    default: 'custom',
    options: [
      ['comfortable', msg`舒适`],
      ['compact', msg`紧凑`],
      ['custom', msg`自定义`],
    ],
  },
  {
    key: 'depthLayout',
    label: msg`挂单布局`,
    tab: 'display',
    type: 'enum',
    default: 'split',
    options: [
      ['split', msg`分列`],
      ['merged', msg`合并`],
    ],
  },
  {
    key: 'flowLayout',
    label: msg`买卖成交布局`,
    tab: 'display',
    type: 'enum',
    default: 'split',
    options: [
      ['split', msg`分列`],
      ['merged', msg`合并`],
    ],
  },
  {
    key: 'deltaMode',
    label: msg`净差模式`,
    tab: 'display',
    type: 'enum',
    default: 'row',
    options: [
      ['row', msg`逐行`],
      ['running', msg`累计`],
    ],
  },
  {
    key: 'fillOpacity',
    label: msg`填充不透明度`,
    tab: 'display',
    type: 'number',
    default: 18,
    min: 0,
    max: 100,
    step: 1,
    unit: '%',
  },
  { key: 'bidFill', label: msg`买单列填充`, tab: 'display', type: 'color', default: '' },
  { key: 'askFill', label: msg`卖单列填充`, tab: 'display', type: 'color', default: '' },
  { key: 'textColor', label: msg`文字`, tab: 'display', type: 'color', default: '' },
  { key: 'headerColor', label: msg`表头与标签`, tab: 'display', type: 'color', default: '' },
  { key: 'backgroundColor', label: msg`背景`, tab: 'display', type: 'color', default: '' },
  { key: 'borderColor', label: msg`边框`, tab: 'display', type: 'color', default: '' },
  { key: 'dividerColor', label: msg`行分隔线`, tab: 'display', type: 'color', default: '' },
  { key: 'middleColor', label: msg`中间行`, tab: 'display', type: 'color', default: '' },
  { key: 'buyAccent', label: msg`买方强调色`, tab: 'display', type: 'color', default: '' },
  { key: 'sellAccent', label: msg`卖方强调色`, tab: 'display', type: 'color', default: '' },
  // #2983，2026-12-22 实测 OpenMarket DOM 的三列、边缘数字和双色压力线。原始颜色留空跟随主题。
  { key: 'bidBarColor', label: msg`买盘柱条`, tab: 'display', type: 'color', default: '' },
  { key: 'askBarColor', label: msg`卖盘柱条`, tab: 'display', type: 'color', default: '' },
  {
    key: 'barOpacity',
    label: msg`柱条不透明度`,
    tab: 'display',
    type: 'number',
    default: -1,
    auto: -1,
    min: -1,
    max: 100,
    step: 1,
    unit: '%',
  },
  { key: 'edgeAmounts', label: msg`数量贴两侧`, tab: 'display', type: 'bool', default: false },
  { key: 'pressureLine', label: msg`买一行显示买卖压力`, tab: 'display', type: 'bool', default: false },
  {
    key: 'fontSize',
    label: msg`报价字号`,
    tab: 'display',
    type: 'number',
    default: 0,
    auto: 0,
    min: 0,
    step: 1,
    unit: 'px',
  },
  { key: 'showFunding', label: msg`显示资金费率`, tab: 'display', type: 'bool', default: true },
  { key: 'linkPriceAxis', label: msg`链接价格轴`, tab: 'display', type: 'bool', default: false },
  { key: 'rowHeight', label: msg`行高`, tab: 'display', type: 'number', default: 20, min: 1, step: 1, unit: 'px' },
  {
    key: 'centerOn',
    label: msg`居中于`,
    tab: 'display',
    type: 'enum',
    default: 'bid',
    options: [
      ['bid', msg`最优买价`],
      ['last', msg`最新成交`],
    ],
  },
  { key: 'tradeBar', label: msg`显示交易条并允许点价交易`, tab: 'trades', type: 'bool', default: false },
  {
    key: 'units',
    label: msg`单位`,
    tab: 'display',
    type: 'enum',
    default: 'base',
    options: [
      ['base', msg`币`],
      ['usd', msg`美元`],
    ],
    tip: msg({ message: '数量按币，或按价位折成美元', context: 'tooltip' }),
  },
  {
    key: 'depth',
    label: msg`买卖单深度`,
    tab: 'display',
    type: 'enum',
    default: 'single',
    options: DEPTHS,
    tip: msg({
      message: '单档 = 每个价位自己挂了多少；累计 = 从买一、卖一往外一档档加起来，量条按累计长度画',
      context: 'tooltip',
    }),
  },
  {
    key: 'grouping',
    label: msg`价位合并`,
    tab: 'display',
    type: 'number',
    default: 0,
    auto: 0,
    min: 0,
    max: 1_000_000_000,
    tip: msg({
      message: '最小变动价位的倍数；自动（最小值）= 按价格选一档，工具条上显示选出的那一档。工具条上按档位选更方便',
      context: 'tooltip',
    }),
  },
  {
    key: 'sensitivity',
    label: msg`热力灵敏度`,
    tab: 'display',
    type: 'number',
    default: 50,
    min: 0,
    max: 100,
    step: 1,
    tip: msg({ message: '往上调小单也亮，往下调只有大墙亮', context: 'tooltip' }),
  },
  {
    key: 'theme',
    label: msg`主题`,
    tab: 'display',
    type: 'enum',
    default: 'ocean',
    options: THEMES,
    tip: msg({
      message: 'Ocean 照 OpenMarket 的紫到黄（默认，用户 2026-10-07 定）；KATANA 用买卖两色阶',
      context: 'tooltip',
    }),
  },
  exitField('trades'),
  confirmAboveField('trades'),
  ...signalFields,
  {
    key: 'retention',
    label: msg`成交保留`,
    tab: 'trades',
    type: 'number',
    default: 0,
    min: 0,
    max: 86_400,
    step: 1,
    unit: msg({ message: '秒', context: '单位' }),
    tip: msg({
      message: '主动买、主动卖、成交量只算最近这么多秒的成交，旧的自动清掉；0 = 从打开起一直累计',
      context: 'tooltip',
    }),
  },
  {
    key: 'flow',
    label: msg`成交统计`,
    tab: 'trades',
    type: 'enum',
    default: 'volume',
    options: [
      ['volume', msg`成交量`],
      ['count', msg`成交笔数`],
    ],
    tip: msg({ message: '主动买、主动卖、成交量三列按量还是按笔数累计；Delta 一直按量算', context: 'tooltip' }),
  },
  {
    key: 'flowDisplay',
    label: msg`成交列画法`,
    tab: 'trades',
    type: 'enum',
    default: 'both',
    options: [
      ['both', msg`直方 + 数字`],
      ['bar', msg`只画直方`],
      ['number', msg`只写数字`],
    ],
  },
  {
    key: 'changeMode',
    label: msg`挂单增减`,
    tab: 'trades',
    type: 'enum',
    default: 'both',
    options: [
      ['both', msg`增减都算`],
      ['stacking', msg`只看加单`],
      ['pulling', msg`只看撤单`],
    ],
    tip: msg({
      message:
        '「挂单增减」列：每个价位从打开（或清空）起加了多少、撤了多少挂单，被成交吃掉的也算撤；「增减与成交」列只算撤单，右边写这一价的成交量。右边的成交量跟着「清空挂单增减」一起清，不随成交保留自清，也不随「清空成交」「恢复轮廓」「重置轮廓」变',
      context: 'tooltip',
    }),
  },
  {
    key: 'abbreviate',
    label: msg`数字缩写`,
    tab: 'display',
    type: 'bool',
    default: true,
    tip: msg({ message: '大数写成 K / M / B', context: 'tooltip' }),
  },
  {
    key: 'digits',
    label: msg`数量小数位`,
    tab: 'display',
    type: 'number',
    default: -1,
    auto: -1,
    min: -1,
    max: 8,
    step: 1,
    tip: msg({
      message: '自动（最小值）= 小数留两位、大数取整，K 留一位；设了数就每个数都用这么多位',
      context: 'tooltip',
    }),
  },
  {
    key: 'centerLine',
    label: msg`中心线`,
    tab: 'display',
    type: 'bool',
    default: false,
    tip: msg({ message: '在中间那一行上沿画一条线', context: 'tooltip' }),
  },
  {
    key: 'centerLineWidth',
    label: msg`中心线粗细`,
    tab: 'display',
    type: 'number',
    default: 1,
    min: 1,
    max: 5,
    step: 1,
    unit: 'px',
  },
  {
    key: 'centerLineColor',
    label: msg`中心线颜色`,
    tab: 'display',
    type: 'color',
    default: '',
    tip: msg({ message: '留空用主题的次要文字色', context: 'tooltip' }),
  },
  {
    key: 'autoCenter',
    label: msg`自动回中`,
    tab: 'display',
    type: 'number',
    default: 0,
    min: 0,
    max: 1000,
    step: 1,
    unit: msg({ message: '行', context: 'unit' }),
    tip: msg({ message: '滚过之后，买一离中间超过这么多行就自动回到中间；0 = 不自动', context: 'tooltip' }),
  },
]

const columns: ColumnSpec[] = [
  { id: 'bids', label: msg`买挂单`, width: 100 },
  { id: 'buys', label: msg({ message: '主动买', context: 'DOM 列' }), width: 100 },
  { id: 'price', label: msg`价格`, width: 100, fixed: true },
  { id: 'sells', label: msg({ message: '主动卖', context: 'DOM 列' }), width: 100 },
  { id: 'asks', label: msg`卖挂单`, width: 100 },
  { id: 'delta', label: 'Delta', width: 100 },
  // 我们自己的挂单（点价下单，#1700）：只在有交易账户时出现
  { id: 'mine', label: msg`我的挂单`, width: 100 },
  { id: 'size', label: msg`挂单量`, width: 100, visible: false },
  { id: 'total', label: msg`总量`, width: 100, visible: false },
  { id: 'bidChanges', label: msg`挂撤（买）`, width: 100, visible: false },
  { id: 'askChanges', label: msg`挂撤（卖）`, width: 100, visible: false },
  { id: 'recent', label: msg({ message: '近期成交', context: 'depth trades' }), width: 100, visible: false },
  { id: 'session', label: msg`时段成交量`, width: 100, visible: false },
  { id: 'signals', label: msg`侦测标记`, width: 100, visible: false },
  { id: 'orderCount', label: msg`订单数`, width: 100, visible: false },
  { id: 'mbo', label: msg`MBO 区块`, width: 100, visible: false },
  { id: 'volume', label: msg`成交量`, width: 100, visible: false },
  { id: 'last', label: msg`最新成交`, width: 100, visible: false },
  { id: 'changes', label: msg`挂单增减`, width: 100, visible: false },
  // 成交价在买一卖一里的位置（ATAS Smart DOM 的 Intraspread / Above ask / Below bid，#736）
  { id: 'inside', label: msg`价差内`, width: 100, visible: false },
  { id: 'above', label: msg`穿卖一`, width: 100, visible: false },
  { id: 'below', label: msg`穿买一`, width: 100, visible: false },
  { id: 'combined', label: msg`增减与成交`, width: 140, visible: false },
  // 在每一档平仓的浮盈（ATAS 的 PNL & Orders 列，#1732 F8）：有持仓才有数
  { id: 'pnl', label: msg({ message: '盈亏', context: 'DOM 列' }), width: 100, visible: false },
]

const center = (id: string) => domViews.get(id)?.center()
const clearTrades = (id: string) => domViews.get(id)?.clearTrades()

function DomActions({ ctx }: { ctx: PanelContext }) {
  const aggregate = useContext(BookVenues) !== null
  return <DropdownTool title={t`DOM 交易与清理`} label={t`操作`} entries={domMenu(ctx, aggregate)} />
}

const toggleTrade = (ctx: PanelContext) =>
  ctx.dispatch({ type: 'set', key: 'tradeBar', value: ctx.settings.tradeBar !== true })
function DomTrading({ ctx }: { ctx: PanelContext }) {
  // 多所聚合的盘口只读，不给下单开关
  if (useContext(BookVenues) !== null) return null
  return (
    <ToolButton
      label={t`点击下单`}
      pressed={ctx.settings.tradeBar === true}
      onClick={() => toggleTrade(ctx)}
    >{t`点击下单`}</ToolButton>
  )
}

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  {
    id: 'domTrading',
    label: msg`点击下单`,
    side: 'left',
    render: (ctx) => <DomTrading ctx={ctx} />,
    menu: (ctx) => ({ type: 'item', label: t`点击下单`, onSelect: () => toggleTrade(ctx) }),
  },
  {
    id: 'domActions',
    label: msg`DOM 交易与清理`,
    side: 'left',
    render: (ctx) => <DomActions ctx={ctx} />,
    menu: (ctx) => ({ type: 'submenu', label: t`DOM 交易与清理`, entries: domMenu(ctx, false) }),
  },
  {
    id: 'center',
    label: msg`回到中间`,
    side: 'left',
    render: (ctx) => (
      <ToolButton
        label={t`回到中间`}
        title={t({ message: '回到中间：买一回到中间那一行', context: 'tooltip' })}
        disabled={ctx.instance.symbol === null}
        onClick={() => center(ctx.instance.id)}
      >
        <AlignCenter />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`回到中间`,
      disabled: ctx.instance.symbol === null,
      onSelect: () => center(ctx.instance.id),
    }),
  },
  {
    id: 'clear',
    label: msg`清空成交`,
    side: 'left',
    render: (ctx) => (
      <ToolButton
        label={t`清空成交`}
        title={t({
          message: `清空主动买卖与最新成交，设置不动（表有焦点时也可以按 ${hotkeyText('dom.clearTrades')}）`,
          context: 'tooltip',
        })}
        disabled={ctx.instance.symbol === null}
        onClick={() => clearTrades(ctx.instance.id)}
      >
        <Eraser />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`清空成交`,
      disabled: ctx.instance.symbol === null,
      onSelect: () => clearTrades(ctx.instance.id),
    }),
  },
  segmentTool('units', msg`单位`, UNITS, { usd: msg`美元` }),
  segmentTool('depth', msg`买卖单深度`, DEPTHS),
  {
    id: 'grouping',
    label: msg`价位合并`,
    side: 'left',
    render: (ctx) => <GroupingTool ctx={ctx} />,
    menu: (ctx) => ({ type: 'item', label: t`价位合并…`, onSelect: () => ctx.openSettings('display') }),
  },
  {
    id: 'templates',
    label: msg`模板`,
    side: 'right',
    render: (ctx) => {
      const name = ctx.instance.config.template ?? t`未命名`
      return (
        <DropdownTool
          label={
            <>
              <LayoutGrid />
              <span className="kc-caret" aria-hidden="true">
                ▾
              </span>
            </>
          }
          title={t({ message: `模板：${name}`, context: 'tooltip' })}
          entries={templateEntries(ctx)}
        />
      )
    },
    menu: (ctx) => ({ type: 'submenu', label: t`模板`, entries: templateEntries(ctx) }),
  },
  {
    id: 'settings',
    label: msg`设置`,
    side: 'right',
    render: (ctx) => (
      <ToolButton label={t`设置`} onClick={() => ctx.toggleSettings()}>
        <Settings />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() }),
  },
]

export const domSpec: PanelSpec = {
  kind: 'dom',
  tabs: [
    ['display', msg({ message: '显示', context: '设置页签' })],
    ['trades', msg`成交与挂单`],
    ['signals', msg`信号`],
  ],
  objectTabs: ['signals'],
  fields,
  columns,
  presets: [
    // 颜色与行高取 #2983 同一份 320px 参考图，柱条不透明度取网页设置的填充默认值。
    {
      name: 'OpenMarket DOM',
      columns: ['bids', 'price', 'asks'],
      settings: {
        bidBarColor: BOOK_COLORS.bid,
        buyAccent: BOOK_COLORS.bid,
        sellAccent: BOOK_COLORS.ask,
        density: 'comfortable',
        depthLayout: 'split',
        flowLayout: 'split',
        deltaMode: 'row',
        backgroundColor: '#0f0f0f',
        textColor: BOOK_COLORS.ask,
        headerColor: '#979797',
        middleColor: '#282828',
        askBarColor: BOOK_COLORS.ask,
        barOpacity: 18,
        edgeAmounts: true,
        pressureLine: true,
        rowHeight: 20,
        centerOn: 'bid',
        tradeBar: false,
        showFunding: false,
        fontSize: BOOK_TEXT.body,
        sensitivity: 33,
      },
    },
    {
      name: 'KATANA DOM',
      columns: ['bids', 'buys', 'price', 'sells', 'asks', 'delta', 'mine'],
      settings: {
        density: 'custom',
        depthLayout: 'split',
        flowLayout: 'split',
        deltaMode: 'row',
        buyAccent: '',
        sellAccent: '',
        backgroundColor: '',
        textColor: '',
        headerColor: '',
        middleColor: '',
        bidBarColor: '',
        askBarColor: '',
        barOpacity: -1,
        edgeAmounts: false,
        pressureLine: false,
        rowHeight: 20,
        centerOn: 'bid',
        showFunding: true,
        fontSize: BOOK_TEXT.auto,
        theme: 'ocean',
        sensitivity: 50,
      },
    },
  ],
  tools,
  Body: lazyBody(() => import('./DomBody'), 'DomBody'),
  dialogs: { close: lazyDialog(() => import('../ledger-tables/CloseDialog'), 'CloseDialog') },
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
  // 盘口只看一个品种的行情：那个品种的数据源断了才算（#2291）。
  attention: sameSymbol('feed'),
}
