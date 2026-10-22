// SPDX-License-Identifier: AGPL-3.0-only
import { AlignCenter, LayoutGrid, Settings } from 'lucide-react'
import { groupTool, segmentTool, symbolTool } from '../kit/common-tools'
import { GroupingTool } from '../kit/GroupingTool'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import { templateEntries } from '../kit/TemplatesDialog'
import type { ColumnSpec, FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { DomBody, domViews } from './DomBody'

// 市场深度（DOM）：功能照 OpenMarket 的 Order Book DOM（六列、单位、价位合并、灵敏度、主题、回到中间、Link）。
// ATAS 的 DOM 多出来的（挂单笔数、价差内成交、挂单增减标记、在梯子上下单）以后再加；下单要先有 Execution Gateway。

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
    min: 0,
    max: 1_000_000_000,
    tip: '最小变动价位的倍数；0 = 按价格自动选。工具条上按档位选更方便',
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
]

const columns: ColumnSpec[] = [
  { id: 'bids', label: '买单', width: 100 },
  { id: 'buys', label: '主动买', width: 100 },
  { id: 'price', label: '价格', width: 100, fixed: true },
  { id: 'sells', label: '主动卖', width: 100 },
  { id: 'asks', label: '卖单', width: 100 },
  { id: 'delta', label: 'Delta', width: 100 },
]

const center = (id: string) => domViews.get(id)?.center()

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
  tabs: [['display', '显示']],
  fields,
  columns,
  tools,
  Body: DomBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
