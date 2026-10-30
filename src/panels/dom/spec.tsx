// SPDX-License-Identifier: AGPL-3.0-only
import { AlignCenter, Eraser, LayoutGrid, Settings } from 'lucide-react'
import { hotkeyText } from '../../hotkeys/match'
import { groupTool, segmentTool, symbolTool } from '../kit/common-tools'
import { GroupingTool } from '../kit/GroupingTool'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import { templateEntries } from '../kit/TemplatesDialog'
import type { ColumnSpec, FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { DomBody, domViews } from './DomBody'

// 市场深度（DOM）：功能照 OpenMarket 的 Order Book DOM（六列、单位、价位合并、灵敏度、主题、回到中间、Link）。
// ATAS Smart DOM 补上的（2026-10-22 照其知识库的列、设置与热键）：成交自清、清空、笔数模式、直方 / 数字、成交量、最新成交、
// 挂单增减三种模式、增减与成交、中心线、自动回中、数字缩写与小数位、档距热键。挂单笔数、价差内成交、在梯子上下单以后再加；下单要先有 Execution Gateway。

const UNITS = [
  ['usd', '$'],
  ['base', '币'],
] as const
const THEMES = [
  ['ocean', 'Ocean'],
  ['katana', 'KATANA'],
] as const

const fields: FieldSpec[] = [
  {
    key: 'units',
    label: '单位',
    tab: 'display',
    type: 'enum',
    default: 'base',
    options: [
      ['base', '币'],
      ['usd', '美元'],
    ],
    tip: '数量按币，或按价位折成美元',
  },
  {
    key: 'grouping',
    label: '价位合并',
    tab: 'display',
    type: 'number',
    default: 0,
    auto: 0,
    min: 0,
    max: 1_000_000_000,
    tip: '最小变动价位的倍数；自动（最小值）= 按价格选一档，工具条上显示选出的那一档。工具条上按档位选更方便',
  },
  {
    key: 'sensitivity',
    label: '热力灵敏度',
    tab: 'display',
    type: 'number',
    default: 50,
    min: 0,
    max: 100,
    step: 1,
    tip: '往上调小单也亮，往下调只有大墙亮',
  },
  {
    key: 'theme',
    label: '主题',
    tab: 'display',
    type: 'enum',
    default: 'ocean',
    options: THEMES,
    tip: 'Ocean 照 OpenMarket 的紫到黄（默认，用户 2026-10-07 定）；KATANA 用买卖两色阶',
  },
  {
    key: 'retention',
    label: '成交保留',
    tab: 'trades',
    type: 'number',
    default: 0,
    min: 0,
    max: 86_400,
    step: 1,
    unit: '秒',
    tip: '主动买、主动卖、成交量只算最近这么多秒的成交，旧的自动清掉；0 = 从打开起一直累计',
  },
  {
    key: 'flow',
    label: '成交统计',
    tab: 'trades',
    type: 'enum',
    default: 'volume',
    options: [
      ['volume', '成交量'],
      ['count', '成交笔数'],
    ],
    tip: '主动买、主动卖、成交量三列按量还是按笔数累计；Delta 一直按量算',
  },
  {
    key: 'flowDisplay',
    label: '成交列画法',
    tab: 'trades',
    type: 'enum',
    default: 'both',
    options: [
      ['both', '直方 + 数字'],
      ['bar', '只画直方'],
      ['number', '只写数字'],
    ],
  },
  {
    key: 'changeMode',
    label: '挂单增减',
    tab: 'trades',
    type: 'enum',
    default: 'both',
    options: [
      ['both', '增减都算'],
      ['stacking', '只看加单'],
      ['pulling', '只看撤单'],
    ],
    tip: '「挂单增减」列：每个价位从打开（或清空）起加了多少、撤了多少挂单，被成交吃掉的也算撤；「增减与成交」列只算撤单，右边写这一价的成交量。右边的成交量跟着「清空挂单增减」一起清，不随成交保留自清，也不随「清空成交」「恢复轮廓」「重置轮廓」变',
  },
  { key: 'abbreviate', label: '数字缩写', tab: 'display', type: 'bool', default: true, tip: '大数写成 K / M / B' },
  {
    key: 'digits',
    label: '数量小数位',
    tab: 'display',
    type: 'number',
    default: -1,
    auto: -1,
    min: -1,
    max: 8,
    step: 1,
    tip: '自动（最小值）= 小数留两位、大数取整，K 留一位；设了数就每个数都用这么多位',
  },
  { key: 'centerLine', label: '中心线', tab: 'display', type: 'bool', default: false, tip: '在中间那一行上沿画一条线' },
  {
    key: 'centerLineWidth',
    label: '中心线粗细',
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
    label: '中心线颜色',
    tab: 'display',
    type: 'color',
    default: '',
    tip: '留空用主题的次要文字色',
  },
  {
    key: 'autoCenter',
    label: '自动回中',
    tab: 'display',
    type: 'number',
    default: 0,
    min: 0,
    max: 1000,
    step: 1,
    unit: '行',
    tip: '滚过之后，买一离中间超过这么多行就自动回到中间；0 = 不自动',
  },
]

const columns: ColumnSpec[] = [
  { id: 'bids', label: '买单', width: 100 },
  { id: 'buys', label: '主动买', width: 100 },
  { id: 'price', label: '价格', width: 100, fixed: true },
  { id: 'sells', label: '主动卖', width: 100 },
  { id: 'asks', label: '卖单', width: 100 },
  { id: 'delta', label: 'Delta', width: 100 },
  { id: 'volume', label: '成交量', width: 100, visible: false },
  { id: 'last', label: '最新成交', width: 100, visible: false },
  { id: 'changes', label: '挂单增减', width: 100, visible: false },
  // 成交价在买一卖一里的位置（ATAS Smart DOM 的 Intraspread / Above ask / Below bid，#736）
  { id: 'inside', label: '价差内', width: 100, visible: false },
  { id: 'above', label: '穿卖一', width: 100, visible: false },
  { id: 'below', label: '穿买一', width: 100, visible: false },
  { id: 'combined', label: '增减与成交', width: 140, visible: false },
]

const center = (id: string) => domViews.get(id)?.center()
const clearTrades = (id: string) => domViews.get(id)?.clearTrades()

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  {
    id: 'center',
    label: '回到中间',
    side: 'left',
    render: (ctx) => (
      <ToolButton
        label="回到中间"
        title="回到中间：买一回到中间那一行"
        disabled={ctx.instance.symbol === null}
        onClick={() => center(ctx.instance.id)}
      >
        <AlignCenter />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: '回到中间',
      disabled: ctx.instance.symbol === null,
      onSelect: () => center(ctx.instance.id),
    }),
  },
  {
    id: 'clear',
    label: '清空成交',
    side: 'left',
    render: (ctx) => (
      <ToolButton
        label="清空成交"
        title={`清空主动买卖与最新成交，设置不动（表有焦点时也可以按 ${hotkeyText('dom.clearTrades')}）`}
        disabled={ctx.instance.symbol === null}
        onClick={() => clearTrades(ctx.instance.id)}
      >
        <Eraser />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: '清空成交',
      disabled: ctx.instance.symbol === null,
      onSelect: () => clearTrades(ctx.instance.id),
    }),
  },
  segmentTool('units', '单位', UNITS, { usd: '美元' }),
  {
    id: 'grouping',
    label: '价位合并',
    side: 'left',
    render: (ctx) => <GroupingTool ctx={ctx} />,
    menu: (ctx) => ({ type: 'item', label: '价位合并…', onSelect: () => ctx.openSettings('display') }),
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

export const domSpec: PanelSpec = {
  kind: 'dom',
  tabs: [
    ['display', '显示'],
    ['trades', '成交与挂单'],
  ],
  fields,
  columns,
  tools,
  Body: DomBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
