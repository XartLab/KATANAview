import { LINK_GROUPS, Led } from '../../ui/Led'
import { DropdownTool } from './MenuEntries'
import { SymbolBlock } from './SymbolBlock'
import type { MenuEntry, PanelContext, SyncFlag, ToolSpec } from './types'

// 各面板共用的工具条项：联动组与品种（照 OpenMarket 的 Link 与品种块）。都是定位元素，不能隐藏。

const SYNC_FLAGS: readonly (readonly [SyncFlag, string])[] = [['interval', '周期'], ['crosshair', '十字线'], ['time', '时间'], ['drawings', '绘图']]

const groupEntries = (ctx: PanelContext): MenuEntry[] => [
  { type: 'item', label: '不联动', checked: ctx.instance.group === null, onSelect: () => ctx.dispatch({ type: 'group', group: null }) },
  ...LINK_GROUPS.map((group): MenuEntry => ({ type: 'item', label: `联动组 ${group}`, checked: ctx.instance.group === group, onSelect: () => ctx.dispatch({ type: 'group', group }) })),
  { type: 'separator' },
  { type: 'item', label: '组内同步：品种', checked: true, disabled: true, onSelect: () => {} },
  ...SYNC_FLAGS.map(([flag, label]): MenuEntry => ({ type: 'item', label: `组内同步：${label}`, hint: flag === 'drawings' ? '有绘图后生效' : undefined, checked: ctx.sync[flag], onSelect: () => ctx.dispatch({ type: 'sync', flag, value: !ctx.sync[flag] }) })),
]

export const groupTool: ToolSpec = {
  id: 'group', label: 'Group', side: 'left', keep: true,
  render: (ctx) => <DropdownTool className="kc-tool-group" title={ctx.instance.group ? `联动组 ${ctx.instance.group}` : 'Group：不联动'}
    label={<Led group={ctx.instance.group} label={ctx.instance.group ? `联动组 ${ctx.instance.group}` : '不联动'} />} entries={groupEntries(ctx)} />,
  menu: (ctx) => ({ type: 'submenu', label: 'Group', entries: groupEntries(ctx) }),
}

export const symbolTool: ToolSpec = {
  id: 'symbol', label: '品种', side: 'left', keep: true,
  render: (ctx) => <SymbolBlock ctx={ctx} />,
  menu: (ctx) => ({ type: 'item', label: `品种：${ctx.instance.symbol ?? '未选择'}`, onSelect: () => ctx.openDialog({ type: 'instruments' }) }),
}
