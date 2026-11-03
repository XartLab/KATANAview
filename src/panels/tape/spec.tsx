// SPDX-License-Identifier: AGPL-3.0-only
import { msg, plural, t } from '@lingui/core/macro'
import { Bell, LayoutGrid, Settings } from 'lucide-react'
import { clearTool, freezeTool, groupTool, segmentTool, symbolTool } from '../kit/common-tools'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import { tableColorFields, tableNumberFields, tableTextFields } from '../kit/table-appearance'
import { templateEntries } from '../kit/TemplatesDialog'
import { textOf, type Text } from '../../i18n/text'
import type { ColumnSpec, FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { ALERT_INPUTS, ALERT_REF, alertLabel } from '../kit/tape-alerts'
import { TapeBody } from './TapeBody'

// 逐笔成交带：目录里的「智能磁带」（ATAS Smart Tape）。功能照 OpenMarket 的 Tape：
// 方向筛选、最小金额与「鲸鱼 $200k+」预设、$ / 币、大单加粗、强度条、速率。
// 设置的外观部分照 ATAS Smart Tape 的 Visual settings（2026-10-07 读自 help.atas.net）：表格面板共用的配色、字号、行高、数字格式
// （kit/table-appearance.ts），加上买卖色与毫秒。
// 第二批（#36，要用到成交那一刻的买一卖一）：价差内 / 价差外配色、买一卖一与挂单量列、累计成交、单笔高亮、Level 1 过滤、
// 平均量与 +/- 列、冻结与清空；提醒（可以建多条，存成图层）、速率与买方强弱。

const SIDES: readonly (readonly [string, Text])[] = [
  ['all', msg`全部`],
  ['buy', msg`买`],
  ['sell', msg`卖`],
]
const UNITS: readonly (readonly [string, Text])[] = [
  ['usd', '$'],
  ['base', msg`币`],
]
/** 最小金额的预设（美元）：OpenMarket 的例子 $10k 与「鲸鱼 $200k+」，中间补一档 $50k。 */
const PRESETS: readonly (readonly [number, Text])[] = [
  [0, msg`不限金额`],
  [10_000, '≥ $10K'],
  [50_000, '≥ $50K'],
  [200_000, msg`鲸鱼 ≥ $200K`],
]

const fields: FieldSpec[] = [
  ...tableColorFields,
  {
    key: 'buyColor',
    label: msg`买`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({ message: '主动买的价格与强度条；留空用主题的涨色', context: 'tooltip' }),
  },
  {
    key: 'sellColor',
    label: msg`卖`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({ message: '主动卖的价格与强度条；留空用主题的跌色', context: 'tooltip' }),
  },
  {
    key: 'betweenColor',
    label: msg`价差内`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({ message: '打在价差里的成交的价格（ATAS 的 Between Color）；留空用主题色', context: 'tooltip' }),
  },
  {
    key: 'outsideColor',
    label: msg`价差外`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({
      message: '高于卖一、低于买一的成交（扫穿）的价格（ATAS 的 Above Ask and Below Bid）；留空用主题色',
      context: 'tooltip',
    }),
  },
  {
    key: 'separatedColor',
    label: msg`单笔高亮`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({ message: '「单笔高亮」范围里的成交那一行的底色；留空用主题的 POC 色', context: 'tooltip' }),
  },
  ...tableTextFields,
  ...tableNumberFields,
  { key: 'milliseconds', label: msg`时间显示毫秒`, tab: 'numbers', type: 'bool', default: false },
  {
    key: 'previousLevel1',
    label: msg`显示成交前的买一卖一`,
    tab: 'numbers',
    type: 'bool',
    default: false,
    tip: msg({
      message: '买一、卖一、挂单量列用成交前的（ATAS 的 Show Previous Level 1 Data）；默认是成交后的',
      context: 'tooltip',
    }),
  },
  { key: 'side', label: msg`方向`, tab: 'filters', type: 'enum', default: 'all', options: SIDES },
  {
    key: 'minNotional',
    label: msg`最小金额`,
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000,
    step: 1000,
    unit: '$',
    tip: msg({ message: '只显示金额不低于这个数的成交；「鲸鱼」预设是 $200K', context: 'tooltip' }),
  },
  {
    key: 'units',
    label: msg`数量单位`,
    tab: 'filters',
    type: 'enum',
    default: 'usd',
    options: [
      ['usd', msg`美元`],
      ['base', msg`币`],
    ],
  },
  {
    key: 'cumulative',
    label: msg`累计成交`,
    tab: 'filters',
    type: 'bool',
    default: false,
    tip: msg({
      message: '同一毫秒、同一方向、连续的几笔合成一笔，看出原来那一单有多大（ATAS 的 Show Cumulative Ticks）',
      context: 'tooltip',
    }),
  },
  {
    key: 'cumulativeMin',
    label: msg`累计成交：最小量`,
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: msg({ message: '打开累计成交时，合成后的量小于它的不显示；按数量单位（美元或币）', context: 'tooltip' }),
  },
  {
    key: 'cumulativeMax',
    label: msg`累计成交：最大量`,
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: msg({
      message: '打开累计成交时，合成后的量大于它的不显示；0 不设上限；按数量单位（美元或币）',
      context: 'tooltip',
    }),
  },
  {
    key: 'separatedMin',
    label: msg`单笔高亮：最小量`,
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: msg({
      message:
        '不累计时，量在范围里的单笔成交加底色（ATAS 的 Separated Prints Filter）；0 关掉；按数量单位（美元或币）',
      context: 'tooltip',
    }),
  },
  {
    key: 'separatedMax',
    label: msg`单笔高亮：最大量`,
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: msg({ message: '0 不设上限；按数量单位（美元或币）', context: 'tooltip' }),
  },
  {
    key: 'speedWindow',
    label: msg`速率的统计窗口`,
    tab: 'indicators',
    type: 'number',
    default: 10,
    min: 1,
    max: 120,
    step: 1,
    unit: msg({ message: '秒', context: '单位' }),
    tip: msg({ message: '顶上那一行的笔/秒按最近几秒算（ATAS 的 Tape Speed Filter）', context: 'tooltip' }),
  },
  {
    key: 'speedThreshold',
    label: msg`速率变色的阈值`,
    tab: 'indicators',
    type: 'number',
    default: 5,
    min: 0,
    max: 100_000,
    step: 1,
    unit: msg`笔/秒`,
    tip: msg({
      message: '顶上的笔/秒达到它变橙色，达到两倍变跌色；0 不上色（ATAS 的 Tape Speed Filter 速率指示）',
      context: 'tooltip',
    }),
  },
  {
    key: 'showBest',
    label: msg`显示当前买一卖一`,
    tab: 'indicators',
    type: 'bool',
    default: true,
    tip: msg({
      message:
        '成交带最上面钉两行：当前卖一、买一的价格与挂单量，颜色跟买卖色（ATAS 的 Current Best Bid / Best Ask）；数据源没有订单簿时不显示',
      context: 'tooltip',
    }),
  },
  {
    key: 'showStrength',
    label: msg`显示买方强弱`,
    tab: 'indicators',
    type: 'bool',
    default: true,
    tip: msg({ message: '顶上那一行显示主动买占多少（ATAS 的 Buy/Sell Strength）', context: 'tooltip' }),
  },
  {
    key: 'strengthWindow',
    label: msg`强弱的半衰期`,
    tab: 'indicators',
    type: 'number',
    default: 10,
    min: 1,
    max: 600,
    step: 1,
    unit: msg({ message: '秒', context: '单位' }),
    tip: msg({
      message: '主动买量、主动卖量按这个半衰期衰减（ATAS 的 Strength Filter；照 ATAS Market Pressure 公开的做法）',
      context: 'tooltip',
    }),
  },
  {
    key: 'level1BidMin',
    label: msg`Level 1 过滤：买一`,
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: msg({
      message: '主动卖吃的是买一：成交时买一的挂单量低于它的不显示；按币；0 不过滤（ATAS 的 Level 1 Filters）',
      context: 'tooltip',
    }),
  },
  {
    key: 'level1AskMin',
    label: msg`Level 1 过滤：卖一`,
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: msg({
      message: '主动买吃的是卖一：成交时卖一的挂单量低于它的不显示；按币；0 不过滤（ATAS 的 Level 1 Filters）',
      context: 'tooltip',
    }),
  },
]

// 买一、卖一、挂单量、平均量、+/- 是 ATAS 的列，默认不显示，在设置的列里打开。
const columns: ColumnSpec[] = [
  { id: 'bar', label: msg`强度条`, width: 28 },
  { id: 'price', label: msg`价格`, width: 100, fixed: true },
  { id: 'size', label: msg`数量`, width: 90 },
  { id: 'time', label: msg`时间`, width: 80 },
  { id: 'tick', label: '+/-', width: 50, visible: false },
  { id: 'bids', label: msg`买一`, width: 90, visible: false },
  { id: 'asks', label: msg`卖一`, width: 90, visible: false },
  { id: 'sizes', label: msg`挂单量`, width: 100, visible: false },
  { id: 'avg', label: msg`平均量`, width: 80, visible: false },
]

const presetLabel = (value: number) => {
  const preset = PRESETS.find(([amount]) => amount === value)
  return preset ? textOf(preset[1]) : `≥ $${(value / 1000).toFixed(0)}K`
}
const presetEntries = (ctx: PanelContext): MenuEntry[] => [
  ...PRESETS.map(([amount, label]): MenuEntry => ({
    type: 'item',
    label: textOf(label),
    checked: ctx.settings.minNotional === amount,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'minNotional', value: amount }),
  })),
  { type: 'separator' },
  { type: 'item', label: t`自定义…`, onSelect: () => ctx.openSettings('filters') },
]

/** 提醒的下拉：添加一条（加完打开它的设置），列出已有的几条（打勾是开着），改提醒。 */
const alertEntries = (ctx: PanelContext): MenuEntry[] => {
  const alerts = ctx.instance.config.layers.filter((layer) => layer.ref === ALERT_REF)
  const add: MenuEntry = {
    type: 'item',
    label: t`添加提醒…`,
    onSelect: () => {
      const result = ctx.dispatch({ type: 'addLayer', ref: ALERT_REF })
      if (result.ok && result.id) ctx.openSettings(result.id)
    },
  }
  if (alerts.length === 0) return [add]
  return [
    add,
    { type: 'separator' },
    ...alerts.map((layer, index): MenuEntry => ({
      type: 'item',
      label: `${index + 1}. ${alertLabel(layer)}`,
      checked: !layer.hidden,
      onSelect: () => ctx.dispatch({ type: 'layer', id: layer.id, hidden: !layer.hidden }),
    })),
    { type: 'separator' },
    { type: 'item', label: t`改提醒…`, onSelect: () => ctx.openSettings(alerts[0].id) },
  ]
}

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  freezeTool,
  clearTool(msg({ message: '成交', context: '清空对象' })),
  segmentTool('side', msg`方向`, SIDES),
  {
    id: 'minNotional',
    label: msg`最小金额`,
    side: 'left',
    render: (ctx) => {
      const label = presetLabel(Number(ctx.settings.minNotional))
      return (
        <DropdownTool
          title={t({ message: `最小金额：${label}`, context: 'tooltip' })}
          label={
            <>
              {label}
              <span className="kc-caret" aria-hidden="true">
                ▾
              </span>
            </>
          }
          entries={presetEntries(ctx)}
          className="kc-tool-text"
        />
      )
    },
    menu: (ctx) => ({ type: 'submenu', label: t`最小金额`, entries: presetEntries(ctx) }),
  },
  segmentTool('units', msg`数量单位`, UNITS, { usd: msg`美元` }),
  {
    id: 'alerts',
    label: msg`提醒`,
    side: 'right',
    render: (ctx) => {
      const count = ctx.instance.config.layers.filter((layer) => layer.ref === ALERT_REF && !layer.hidden).length
      return (
        <DropdownTool
          title={
            count
              ? t({ message: `提醒：开着 ${plural(count, { other: '# 条' })}`, context: 'tooltip' })
              : t({ message: '提醒', context: 'tooltip' })
          }
          label={
            <>
              <Bell />
              {count > 0 && <span className="kc-tool-count">{count}</span>}
              <span className="kc-caret" aria-hidden="true">
                ▾
              </span>
            </>
          }
          entries={alertEntries(ctx)}
        />
      )
    },
    menu: (ctx) => ({ type: 'submenu', label: t`提醒`, entries: alertEntries(ctx) }),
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
    menu: (ctx) => ({ type: 'item', label: t`设置`, onSelect: () => ctx.toggleSettings() }),
  },
]

export const tapeSpec: PanelSpec = {
  kind: 'smartTape',
  // 照 ATAS：先外观（配色、文字、数字格式），再筛选。
  tabs: [
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- PanelSpec.tabs 的名字还是 string（各面板规格一起搬迁时改成描述符）
    ['colors', '配色'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：tabs 的名字还是 string
    ['text', '文字'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：tabs 的名字还是 string
    ['numbers', '数字格式'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：tabs 的名字还是 string
    ['filters', '筛选'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：tabs 的名字还是 string
    ['indicators', '速率与强弱'],
  ],
  fields,
  columns,
  tools,
  Body: TapeBody,
  // 提醒存成图层（tape-alerts.ts）：设置窗里一条一页。
  layerName: (layer) => (layer.ref === ALERT_REF ? t`提醒` : layer.ref),
  layerInputs: (layer) => (layer.ref === ALERT_REF ? ALERT_INPUTS : t`不认识的图层`),
  // 读的时候才取字，切语言后下一次读就是新的
  layerCopy: {
    get show() {
      return t`启用这条提醒`
    },
    get remove() {
      return t`删掉这条提醒`
    },
  },
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
