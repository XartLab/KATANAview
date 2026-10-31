// SPDX-License-Identifier: AGPL-3.0-only
import { Bell, LayoutGrid, Settings } from 'lucide-react'
import { clearTool, freezeTool, groupTool, segmentTool, symbolTool } from '../kit/common-tools'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import { tableColorFields, tableNumberFields, tableTextFields } from '../kit/table-appearance'
import { templateEntries } from '../kit/TemplatesDialog'
import type { ColumnSpec, FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { ALERT_INPUTS, ALERT_REF, alertLabel } from '../kit/tape-alerts'
import { TapeBody } from './TapeBody'

// 逐笔成交带：目录里的「智能磁带」（ATAS Smart Tape）。功能照 OpenMarket 的 Tape：
// 方向筛选、最小金额与「鲸鱼 $200k+」预设、$ / 币、大单加粗、强度条、速率。
// 设置的外观部分照 ATAS Smart Tape 的 Visual settings（2026-10-07 读自 help.atas.net）：表格面板共用的配色、字号、行高、数字格式
// （kit/table-appearance.ts），加上买卖色与毫秒。
// 第二批（#36，要用到成交那一刻的买一卖一）：价差内 / 价差外配色、买一卖一与挂单量列、累计成交、单笔高亮、Level 1 过滤、
// 平均量与 +/- 列、冻结与清空；提醒（可以建多条，存成图层）、速率与买方强弱。

const SIDES = [
  ['all', '全部'],
  ['buy', '买'],
  ['sell', '卖'],
] as const
const UNITS = [
  ['usd', '$'],
  ['base', '币'],
] as const
/** 最小金额的预设（美元）：OpenMarket 的例子 $10k 与「鲸鱼 $200k+」，中间补一档 $50k。 */
const PRESETS: readonly (readonly [number, string])[] = [
  [0, '不限金额'],
  [10_000, '≥ $10K'],
  [50_000, '≥ $50K'],
  [200_000, '鲸鱼 ≥ $200K'],
]
const AMOUNT_TIP = '按数量单位（美元或币）'

const fields: FieldSpec[] = [
  ...tableColorFields,
  {
    key: 'buyColor',
    label: '买',
    tab: 'colors',
    type: 'color',
    default: '',
    tip: '主动买的价格与强度条；留空用主题的涨色',
  },
  {
    key: 'sellColor',
    label: '卖',
    tab: 'colors',
    type: 'color',
    default: '',
    tip: '主动卖的价格与强度条；留空用主题的跌色',
  },
  {
    key: 'betweenColor',
    label: '价差内',
    tab: 'colors',
    type: 'color',
    default: '',
    tip: '打在价差里的成交的价格（ATAS 的 Between Color）；留空用主题色',
  },
  {
    key: 'outsideColor',
    label: '价差外',
    tab: 'colors',
    type: 'color',
    default: '',
    tip: '高于卖一、低于买一的成交（扫穿）的价格（ATAS 的 Above Ask and Below Bid）；留空用主题色',
  },
  {
    key: 'separatedColor',
    label: '单笔高亮',
    tab: 'colors',
    type: 'color',
    default: '',
    tip: '「单笔高亮」范围里的成交那一行的底色；留空用主题的 POC 色',
  },
  ...tableTextFields,
  ...tableNumberFields,
  { key: 'milliseconds', label: '时间显示毫秒', tab: 'numbers', type: 'bool', default: false },
  {
    key: 'previousLevel1',
    label: '显示成交前的买一卖一',
    tab: 'numbers',
    type: 'bool',
    default: false,
    tip: '买一、卖一、挂单量列用成交前的（ATAS 的 Show Previous Level 1 Data）；默认是成交后的',
  },
  { key: 'side', label: '方向', tab: 'filters', type: 'enum', default: 'all', options: SIDES },
  {
    key: 'minNotional',
    label: '最小金额',
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000,
    step: 1000,
    unit: '$',
    tip: '只显示金额不低于这个数的成交；「鲸鱼」预设是 $200K',
  },
  {
    key: 'units',
    label: '数量单位',
    tab: 'filters',
    type: 'enum',
    default: 'usd',
    options: [
      ['usd', '美元'],
      ['base', '币'],
    ],
  },
  {
    key: 'cumulative',
    label: '累计成交',
    tab: 'filters',
    type: 'bool',
    default: false,
    tip: '同一毫秒、同一方向、连续的几笔合成一笔，看出原来那一单有多大（ATAS 的 Show Cumulative Ticks）',
  },
  {
    key: 'cumulativeMin',
    label: '累计成交：最小量',
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: `打开累计成交时，合成后的量小于它的不显示；${AMOUNT_TIP}`,
  },
  {
    key: 'cumulativeMax',
    label: '累计成交：最大量',
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: `打开累计成交时，合成后的量大于它的不显示；0 不设上限；${AMOUNT_TIP}`,
  },
  {
    key: 'separatedMin',
    label: '单笔高亮：最小量',
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: `不累计时，量在范围里的单笔成交加底色（ATAS 的 Separated Prints Filter）；0 关掉；${AMOUNT_TIP}`,
  },
  {
    key: 'separatedMax',
    label: '单笔高亮：最大量',
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: `0 不设上限；${AMOUNT_TIP}`,
  },
  {
    key: 'speedWindow',
    label: '速率的统计窗口',
    tab: 'indicators',
    type: 'number',
    default: 10,
    min: 1,
    max: 120,
    step: 1,
    unit: '秒',
    tip: '顶上那一行的笔/秒按最近几秒算（ATAS 的 Tape Speed Filter）',
  },
  {
    key: 'speedThreshold',
    label: '速率变色的阈值',
    tab: 'indicators',
    type: 'number',
    default: 5,
    min: 0,
    max: 100_000,
    step: 1,
    unit: '笔/秒',
    tip: '顶上的笔/秒达到它变橙色，达到两倍变跌色；0 不上色（ATAS 的 Tape Speed Filter 速率指示）',
  },
  {
    key: 'showBest',
    label: '显示当前买一卖一',
    tab: 'indicators',
    type: 'bool',
    default: true,
    tip: '成交带最上面钉两行：当前卖一、买一的价格与挂单量，颜色跟买卖色（ATAS 的 Current Best Bid / Best Ask）；数据源没有订单簿时不显示',
  },
  {
    key: 'showStrength',
    label: '显示买方强弱',
    tab: 'indicators',
    type: 'bool',
    default: true,
    tip: '顶上那一行显示主动买占多少（ATAS 的 Buy/Sell Strength）',
  },
  {
    key: 'strengthWindow',
    label: '强弱的半衰期',
    tab: 'indicators',
    type: 'number',
    default: 10,
    min: 1,
    max: 600,
    step: 1,
    unit: '秒',
    tip: '主动买量、主动卖量按这个半衰期衰减（ATAS 的 Strength Filter；照 ATAS Market Pressure 公开的做法）',
  },
  {
    key: 'level1BidMin',
    label: 'Level 1 过滤：买一',
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: '主动卖吃的是买一：成交时买一的挂单量低于它的不显示；按币；0 不过滤（ATAS 的 Level 1 Filters）',
  },
  {
    key: 'level1AskMin',
    label: 'Level 1 过滤：卖一',
    tab: 'filters',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    tip: '主动买吃的是卖一：成交时卖一的挂单量低于它的不显示；按币；0 不过滤（ATAS 的 Level 1 Filters）',
  },
]

// 买一、卖一、挂单量、平均量、+/- 是 ATAS 的列，默认不显示，在设置的列里打开。
const columns: ColumnSpec[] = [
  { id: 'bar', label: '强度条', width: 28 },
  { id: 'price', label: '价格', width: 100, fixed: true },
  { id: 'size', label: '数量', width: 90 },
  { id: 'time', label: '时间', width: 80 },
  { id: 'tick', label: '+/-', width: 50, visible: false },
  { id: 'bids', label: '买一', width: 90, visible: false },
  { id: 'asks', label: '卖一', width: 90, visible: false },
  { id: 'sizes', label: '挂单量', width: 100, visible: false },
  { id: 'avg', label: '平均量', width: 80, visible: false },
]

const presetLabel = (value: number) =>
  PRESETS.find(([amount]) => amount === value)?.[1] ?? `≥ $${(value / 1000).toFixed(0)}K`
const presetEntries = (ctx: PanelContext): MenuEntry[] => [
  ...PRESETS.map(([amount, label]): MenuEntry => ({
    type: 'item',
    label,
    checked: ctx.settings.minNotional === amount,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'minNotional', value: amount }),
  })),
  { type: 'separator' },
  { type: 'item', label: '自定义…', onSelect: () => ctx.openSettings('filters') },
]

/** 提醒的下拉：添加一条（加完打开它的设置），列出已有的几条（打勾是开着），改提醒。 */
const alertEntries = (ctx: PanelContext): MenuEntry[] => {
  const alerts = ctx.instance.config.layers.filter((layer) => layer.ref === ALERT_REF)
  const add: MenuEntry = {
    type: 'item',
    label: '添加提醒…',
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
    { type: 'item', label: '改提醒…', onSelect: () => ctx.openSettings(alerts[0].id) },
  ]
}

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  freezeTool,
  clearTool('成交'),
  segmentTool('side', '方向', SIDES),
  {
    id: 'minNotional',
    label: '最小金额',
    side: 'left',
    render: (ctx) => (
      <DropdownTool
        title={`最小金额：${presetLabel(Number(ctx.settings.minNotional))}`}
        label={
          <>
            {presetLabel(Number(ctx.settings.minNotional))}
            <span className="kc-caret" aria-hidden="true">
              ▾
            </span>
          </>
        }
        entries={presetEntries(ctx)}
        className="kc-tool-text"
      />
    ),
    menu: (ctx) => ({ type: 'submenu', label: '最小金额', entries: presetEntries(ctx) }),
  },
  segmentTool('units', '数量单位', UNITS, { usd: '美元' }),
  {
    id: 'alerts',
    label: '提醒',
    side: 'right',
    render: (ctx) => {
      const count = ctx.instance.config.layers.filter((layer) => layer.ref === ALERT_REF && !layer.hidden).length
      return (
        <DropdownTool
          title={count ? `提醒：开着 ${count} 条` : '提醒'}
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
    menu: (ctx) => ({ type: 'submenu', label: '提醒', entries: alertEntries(ctx) }),
  },
  {
    id: 'templates',
    label: '模板',
    side: 'right',
    render: (ctx) => (
      <DropdownTool
        label={
          <>
            <LayoutGrid />
            <span className="kc-caret" aria-hidden="true">
              ▾
            </span>
          </>
        }
        title={`模板：${ctx.instance.config.template ?? '未命名'}`}
        entries={templateEntries(ctx)}
      />
    ),
    menu: (ctx) => ({ type: 'submenu', label: '模板', entries: templateEntries(ctx) }),
  },
  {
    id: 'settings',
    label: '设置',
    side: 'right',
    render: (ctx) => (
      <ToolButton label="设置" onClick={() => ctx.toggleSettings()}>
        <Settings />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: '设置', onSelect: () => ctx.toggleSettings() }),
  },
]

export const tapeSpec: PanelSpec = {
  kind: 'smartTape',
  // 照 ATAS：先外观（配色、文字、数字格式），再筛选。
  tabs: [
    ['colors', '配色'],
    ['text', '文字'],
    ['numbers', '数字格式'],
    ['filters', '筛选'],
    ['indicators', '速率与强弱'],
  ],
  fields,
  columns,
  tools,
  Body: TapeBody,
  // 提醒存成图层（tape-alerts.ts）：设置窗里一条一页。
  layerName: (layer) => (layer.ref === ALERT_REF ? '提醒' : layer.ref),
  layerInputs: (layer) => (layer.ref === ALERT_REF ? ALERT_INPUTS : '不认识的图层'),
  layerCopy: { show: '启用这条提醒', remove: '删掉这条提醒' },
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
