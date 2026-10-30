// SPDX-License-Identifier: AGPL-3.0-only
import { AlignCenter, LayoutGrid, Settings } from 'lucide-react'
import { groupTool, segmentTool, symbolTool } from '../kit/common-tools'
import { GroupingTool } from '../kit/GroupingTool'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import { templateEntries } from '../kit/TemplatesDialog'
import type { FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { BookDeltaBody, bookDeltaViews } from './BookDeltaBody'
import { PERIODS } from './book-delta-model'

// 订单簿 Delta：功能照 OpenMarket 的 Order Book Delta（2026-10-08 读自其用户指南与演示视频）：
// 时段（1 小时 / 4 小时 / 12 小时 / 1 天）、单位（币或美元）、价位合并、上下滚动与「回到中间」、点价位看直方图、品种与 Link。
// 工具条的样子跟我们的市场深度一样（同样照 OpenMarket），多一个时段下拉。

const UNITS = [
  ['usd', '$'],
  ['base', '币'],
] as const

const fields: FieldSpec[] = [
  {
    key: 'period',
    label: '时段',
    tab: 'display',
    type: 'enum',
    default: '1h',
    options: PERIODS,
    tip: '分 12 段，段界对齐到整点；最后一段走到现在，所以「1 小时」实际是 55–60 分钟',
  },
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
    tip: '变化量按币，或按价位折成美元',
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
]

const center = (id: string) => bookDeltaViews.get(id)?.center()
const periodLabel = (ctx: PanelContext) => PERIODS.find(([id]) => id === ctx.settings.period)?.[1] ?? PERIODS[0][1]
const periodEntries = (ctx: PanelContext): MenuEntry[] =>
  PERIODS.map(([id, label]): MenuEntry => ({
    type: 'item',
    label,
    checked: ctx.settings.period === id,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'period', value: id }),
  }))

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
    id: 'period',
    label: '时段',
    side: 'left',
    render: (ctx) => (
      <DropdownTool
        title={`时段：${periodLabel(ctx)}`}
        label={
          <>
            {periodLabel(ctx)}
            <span className="kc-caret" aria-hidden="true">
              ▾
            </span>
          </>
        }
        entries={periodEntries(ctx)}
        className="kc-tool-text"
      />
    ),
    menu: (ctx) => ({ type: 'submenu', label: '时段', entries: periodEntries(ctx) }),
  },
  {
    id: 'grouping',
    label: '价位合并',
    side: 'left',
    render: (ctx) => <GroupingTool ctx={ctx} />,
    menu: (ctx) => ({ type: 'item', label: '价位合并…', onSelect: () => ctx.openSettings('display') }),
  },
  segmentTool('units', '单位', UNITS, { usd: '美元' }),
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

export const bookDeltaSpec: PanelSpec = {
  kind: 'bookDelta',
  tabs: [['display', '显示']],
  fields,
  tools,
  Body: BookDeltaBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
