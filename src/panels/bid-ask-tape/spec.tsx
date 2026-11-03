// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { LayoutGrid, Settings } from 'lucide-react'
import { clearTool, freezeTool, groupTool, symbolTool } from '../kit/common-tools'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import { tableColorFields, tableNumberFields, tableTextFields } from '../kit/table-appearance'
import { templateEntries } from '../kit/TemplatesDialog'
import type { ColumnSpec, FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { BidAskBody } from './BidAskBody'

// Bid/Ask Tape：目录里的「Bid/Ask Tape」（ATAS，KB 2025-06-24 版，2026-10-08 读自 help.atas.net；8.0.15 的 Reset / Ctrl+R
// 读自 feedback.atas.net）。七列照 ATAS；冻结、清空、导出 CSV、复制面板照 ATAS 的工具条与右键菜单。
// 设置：ATAS 只有背景、买、卖、价差内的颜色与字号；我们用表格面板共用的那一套，加买、卖、价差内、价差外四个颜色（#35）。

const fields: FieldSpec[] = [
  ...tableColorFields,
  {
    key: 'buyColor',
    label: msg`买`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({ message: '打在卖一的量（主动买）与正的 Delta；留空用主题色的涨色', context: 'tooltip' }),
  },
  {
    key: 'sellColor',
    label: msg`卖`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({ message: '打在买一的量（主动卖）与负的 Delta；留空用主题色的跌色', context: 'tooltip' }),
  },
  {
    key: 'betweenColor',
    label: msg`价差内`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({ message: '打在价差里的量；留空用主题色', context: 'tooltip' }),
  },
  {
    key: 'outsideColor',
    label: msg`价差外`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({
      message: '这一段有高于卖一、低于买一的成交（扫穿）时，那一列用这个颜色；留空用主题色',
      context: 'tooltip',
    }),
  },
  ...tableTextFields,
  ...tableNumberFields,
  { key: 'milliseconds', label: msg`时间显示毫秒`, tab: 'numbers', type: 'bool', default: false },
]

const columns: ColumnSpec[] = [
  { id: 'time', label: msg`时间`, width: 90 },
  { id: 'bid', label: 'Bid', width: 90, fixed: true },
  { id: 'ask', label: 'Ask', width: 90, fixed: true },
  { id: 'delta', label: 'Delta', width: 90 },
  { id: 'bidSize', label: msg`Bid 成交`, width: 90 },
  { id: 'between', label: msg`价差内`, width: 90 },
  { id: 'askSize', label: msg`Ask 成交`, width: 90 },
]

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  freezeTool,
  clearTool(msg`成交与累计 Delta`),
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

export const bidAskSpec: PanelSpec = {
  kind: 'bidAskTape',
  /* oxlint-disable katana-i18n/no-cjk-literal -- PanelSpec.tabs 还是 string（各面板规格一起搬迁时改成描述符） */
  tabs: [
    ['colors', '配色'],
    ['text', '文字'],
    ['numbers', '数字格式'],
  ],
  /* oxlint-enable katana-i18n/no-cjk-literal */
  fields,
  columns,
  tools,
  Body: BidAskBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
