import { Eraser, LayoutGrid, Settings } from 'lucide-react'
import { groupTool, symbolTool } from '../kit/common-tools'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import { tableColorFields, tableNumberFields, tableTextFields } from '../kit/table-appearance'
import { templateEntries } from '../kit/TemplatesDialog'
import type { ColumnSpec, FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { BidAskBody, resetTape, toggleFreeze } from './BidAskBody'
import { FreezeTool } from './FreezeTool'

// Bid/Ask Tape：目录里的「Bid/Ask Tape」（ATAS，KB 2025-06-24 版，2026-10-08 读自 help.atas.net；8.0.15 的 Reset / Ctrl+R
// 读自 feedback.atas.net）。七列照 ATAS；冻结、清空、导出 CSV、复制面板照 ATAS 的工具条与右键菜单。
// 设置：ATAS 只有背景、买、卖、价差内的颜色与字号；我们用表格面板共用的那一套，加买、卖、价差内、价差外四个颜色（#35）。

const THEME = '留空用主题色'

const fields: FieldSpec[] = [
  ...tableColorFields,
  { key: 'buyColor', label: '买', tab: 'colors', type: 'color', default: '', tip: `打在卖一的量（主动买）与正的 Delta；${THEME}的涨色` },
  { key: 'sellColor', label: '卖', tab: 'colors', type: 'color', default: '', tip: `打在买一的量（主动卖）与负的 Delta；${THEME}的跌色` },
  { key: 'betweenColor', label: '价差内', tab: 'colors', type: 'color', default: '', tip: `打在价差里的量；${THEME}` },
  { key: 'outsideColor', label: '价差外', tab: 'colors', type: 'color', default: '', tip: `这一段有高于卖一、低于买一的成交（扫穿）时，那一列用这个颜色；${THEME}` },
  ...tableTextFields,
  ...tableNumberFields,
  { key: 'milliseconds', label: '时间显示毫秒', tab: 'numbers', type: 'bool', default: false },
]

const columns: ColumnSpec[] = [
  { id: 'time', label: '时间', width: 90 },
  { id: 'bid', label: 'Bid', width: 90, fixed: true },
  { id: 'ask', label: 'Ask', width: 90, fixed: true },
  { id: 'delta', label: 'Delta', width: 90 },
  { id: 'bidSize', label: 'Bid 成交', width: 90 },
  { id: 'between', label: '价差内', width: 90 },
  { id: 'askSize', label: 'Ask 成交', width: 90 },
]

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  {
    id: 'freeze', label: '冻结', side: 'left',
    render: (ctx) => <FreezeTool ctx={ctx} />,
    // ⋮ 菜单不跟着冻结状态重画，这里不打勾，只做切换。
    menu: (ctx) => ({ type: 'item', label: '冻结 / 解冻', disabled: ctx.instance.symbol === null, onSelect: () => toggleFreeze(ctx.instance.id) }),
  },
  {
    id: 'reset', label: '清空', side: 'left',
    render: (ctx) => <ToolButton label="清空" title="清空成交与累计 Delta，设置不动（表有焦点时也可以按 Ctrl+R）" disabled={ctx.instance.symbol === null} onClick={() => resetTape(ctx.instance.id)}><Eraser /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: '清空', disabled: ctx.instance.symbol === null, onSelect: () => resetTape(ctx.instance.id) }),
  },
  {
    id: 'templates', label: '模板', side: 'right',
    render: (ctx) => <DropdownTool label={<><LayoutGrid /><span className="kc-caret" aria-hidden="true">▾</span></>} title={`模板：${ctx.instance.config.template ?? '未命名'}`} entries={templateEntries(ctx)} />,
    menu: (ctx) => ({ type: 'submenu', label: '模板', entries: templateEntries(ctx) }),
  },
  {
    id: 'settings', label: '设置', side: 'right',
    render: (ctx) => <ToolButton label="设置" onClick={() => ctx.openSettings()}><Settings /></ToolButton>,
    menu: (ctx) => ({ type: 'item', label: '设置', onSelect: () => ctx.openSettings() }),
  },
]

export const bidAskSpec: PanelSpec = {
  kind: 'bidAskTape',
  tabs: [['colors', '配色'], ['text', '文字'], ['numbers', '数字格式']],
  fields,
  columns,
  tools,
  Body: BidAskBody,
  status: (instance) => instance.symbol === null ? 'no-symbol' : 'disconnected',
}
