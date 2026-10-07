import { LayoutGrid, Settings } from 'lucide-react'
import { Segmented } from '../../ui/Segmented'
import { groupTool, symbolTool } from '../kit/common-tools'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import { tableColorFields, tableNumberFields, tableTextFields } from '../kit/table-appearance'
import { templateEntries } from '../kit/TemplatesDialog'
import type { ColumnSpec, FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { TapeBody } from './TapeBody'

// 逐笔成交带：目录里的「智能磁带」（ATAS Smart Tape）。功能照 OpenMarket 的 Tape：
// 方向筛选、最小金额与「鲸鱼 $200k+」预设、$ / 币、大单加粗、强度条、速率。
// 设置的外观部分照 ATAS Smart Tape 的 Visual settings（2026-10-07 读自 help.atas.net）：表格面板共用的配色、字号、行高、数字格式
// （kit/table-appearance.ts），加上买卖色与毫秒。
// ATAS 还有、要用到成交那一刻买一卖一的（价差内 / 价差外配色、成交前买一卖一列、累计成交、区间高亮、提醒与声音、
// 强弱指示）是第二批，另开 PR（用户 2026-10-07 定）。

const SIDES = [['all', '全部'], ['buy', '买'], ['sell', '卖']] as const
const UNITS = [['usd', '$'], ['base', '币']] as const
/** 最小金额的预设（美元）：OpenMarket 的例子 $10k 与「鲸鱼 $200k+」，中间补一档 $50k。 */
const PRESETS: readonly (readonly [number, string])[] = [[0, '不限金额'], [10_000, '≥ $10K'], [50_000, '≥ $50K'], [200_000, '鲸鱼 ≥ $200K']]
const fields: FieldSpec[] = [
  ...tableColorFields,
  { key: 'buyColor', label: '买', tab: 'colors', type: 'color', default: '', tip: '主动买的价格与强度条；留空用主题的涨色' },
  { key: 'sellColor', label: '卖', tab: 'colors', type: 'color', default: '', tip: '主动卖的价格与强度条；留空用主题的跌色' },
  ...tableTextFields,
  ...tableNumberFields,
  { key: 'milliseconds', label: '时间显示毫秒', tab: 'numbers', type: 'bool', default: false },
  { key: 'side', label: '方向', tab: 'filters', type: 'enum', default: 'all', options: SIDES },
  { key: 'minNotional', label: '最小金额', tab: 'filters', type: 'number', default: 0, min: 0, max: 1_000_000, step: 1000, unit: '$', tip: '只显示金额不低于这个数的成交；「鲸鱼」预设是 $200K' },
  { key: 'units', label: '数量单位', tab: 'filters', type: 'enum', default: 'usd', options: [['usd', '美元'], ['base', '币']] },
]

const columns: ColumnSpec[] = [
  { id: 'bar', label: '强度条', width: 28 },
  { id: 'price', label: '价格', width: 100, fixed: true },
  { id: 'size', label: '数量', width: 90 },
  { id: 'time', label: '时间', width: 80 },
]

const presetLabel = (value: number) => PRESETS.find(([amount]) => amount === value)?.[1] ?? `≥ $${(value / 1000).toFixed(0)}K`
const presetEntries = (ctx: PanelContext): MenuEntry[] => [
  ...PRESETS.map(([amount, label]): MenuEntry => ({ type: 'item', label, checked: ctx.settings.minNotional === amount, onSelect: () => ctx.dispatch({ type: 'set', key: 'minNotional', value: amount }) })),
  { type: 'separator' },
  { type: 'item', label: '自定义…', onSelect: () => ctx.openSettings('filters') },
]

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  {
    id: 'side', label: '方向', side: 'left',
    render: (ctx) => <Segmented size="sm" label="方向" value={String(ctx.settings.side)} options={SIDES} onValue={(value) => ctx.dispatch({ type: 'set', key: 'side', value })} />,
    menu: (ctx) => ({ type: 'submenu', label: '方向', entries: SIDES.map(([id, label]): MenuEntry => ({ type: 'item', label, checked: ctx.settings.side === id, onSelect: () => ctx.dispatch({ type: 'set', key: 'side', value: id }) })) }),
  },
  {
    id: 'minNotional', label: '最小金额', side: 'left',
    render: (ctx) => <DropdownTool title={`最小金额：${presetLabel(Number(ctx.settings.minNotional))}`} label={<>{presetLabel(Number(ctx.settings.minNotional))}<span className="kc-caret" aria-hidden="true">▾</span></>} entries={presetEntries(ctx)} className="kc-tool-text" />,
    menu: (ctx) => ({ type: 'submenu', label: '最小金额', entries: presetEntries(ctx) }),
  },
  {
    id: 'units', label: '数量单位', side: 'left',
    render: (ctx) => <Segmented size="sm" label="数量单位" value={String(ctx.settings.units)} options={UNITS} onValue={(value) => ctx.dispatch({ type: 'set', key: 'units', value })} />,
    menu: (ctx) => ({ type: 'submenu', label: '数量单位', entries: UNITS.map(([id, label]): MenuEntry => ({ type: 'item', label: id === 'usd' ? '美元' : label, checked: ctx.settings.units === id, onSelect: () => ctx.dispatch({ type: 'set', key: 'units', value: id }) })) }),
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

export const tapeSpec: PanelSpec = {
  kind: 'smartTape',
  // 照 ATAS：先外观（配色、文字、数字格式），再筛选。
  tabs: [['colors', '配色'], ['text', '文字'], ['numbers', '数字格式'], ['filters', '筛选']],
  fields,
  columns,
  tools,
  Body: TapeBody,
  status: (instance) => instance.symbol === null ? 'no-symbol' : 'disconnected',
}
