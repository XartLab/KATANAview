// SPDX-License-Identifier: AGPL-3.0-only
import { textOf, textOptions, type Text } from '../../../i18n/text'
import { msg, t } from '@lingui/core/macro'
import { hotkeyText } from '../../../hotkeys/match'
import { Eraser } from 'lucide-react'
import { LINK_GROUPS, Led } from '../../../ui/Led'
import { Segmented } from '../../../ui/Segmented'
import { clearPanel, toggleFreeze } from './freeze-clear'
import { FreezeTool } from './FreezeTool'
import { DropdownTool } from './MenuEntries'
import { ToolButton } from './PanelToolbar'
import { comparePairOf } from '../compare-link'
import { SymbolBlock } from '../symbol/SymbolBlock'
import type { MenuEntry, PanelContext, SyncFlag, ToolSpec } from '../types'

// 各面板共用的工具条项：联动组与品种（照 OpenMarket 的 Link 与品种块），都是定位元素，不能隐藏；
// 冻结与清空给成交带类面板用（freeze-clear.ts）；分段按钮切一个设置（单位、方向、视图……）。

const SYNC_FLAGS: readonly (readonly [SyncFlag, Text])[] = [
  ['interval', msg`周期`],
  ['sector', msg`板块`],
  ['tradeDate', msg`交易日`],
  ['crosshair', msg`十字线`],
  ['time', msg`时间`],
]

/** 多股对比第五对起：不在联动组里，但同一只的两张默认一起换品种。 */
const pairedOnly = (ctx: PanelContext) => ctx.instance.group === null && comparePairOf(ctx.instance) !== null

export const groupEntries = (ctx: PanelContext): MenuEntry[] => [
  ...(pairedOnly(ctx)
    ? [{ type: 'item', label: t`同一只的两张一起换`, checked: true, onSelect: () => {} } satisfies MenuEntry]
    : []),
  {
    type: 'item',
    label: t`不联动`,
    checked: ctx.instance.group === null && !pairedOnly(ctx),
    onSelect: () => ctx.dispatch({ type: 'group', group: null }),
  },
  ...LINK_GROUPS.map((group): MenuEntry => ({
    type: 'item',
    label: t`联动组 ${group}`,
    checked: ctx.instance.group === group,
    onSelect: () => ctx.dispatch({ type: 'group', group }),
  })),
  { type: 'separator' },
  { type: 'item', label: t`组内同步：品种`, checked: true, disabled: true, onSelect: () => {} },
  ...SYNC_FLAGS.map(([flag, label]): MenuEntry => ({
    type: 'item',
    label: t`组内同步：${textOf(label)}`,
    checked: ctx.sync[flag],
    onSelect: () => ctx.dispatch({ type: 'sync', flag, value: !ctx.sync[flag] }),
  })),
]

export const groupTool: ToolSpec = {
  id: 'group',
  label: msg`联动组`,
  side: 'left',
  keep: true,
  render: (ctx) => (
    <DropdownTool
      className="kc-tool-group"
      title={
        ctx.instance.group
          ? t({ message: `联动组 ${ctx.instance.group}`, context: 'tooltip' })
          : pairedOnly(ctx)
            ? t({ message: `联动组：同一只的两张一起换`, context: 'tooltip' })
            : t({ message: `联动组：不联动`, context: 'tooltip' })
      }
      hint={
        ctx.instance.group
          ? t({
              message: `联动组 ${ctx.instance.group}：同组的面板一起换品种，在这里点开换组`,
              context: 'tooltip',
            })
          : pairedOnly(ctx)
            ? t({ message: `同一只股票的日 K 与分时一起换品种；点开选「不联动」各换各的`, context: 'tooltip' })
            : t({ message: `不联动：这个面板自己换品种，不带动别的面板；点开选联动组`, context: 'tooltip' })
      }
      label={
        <>
          <Led
            bare
            group={ctx.instance.group}
            label={ctx.instance.group ? t`联动组 ${ctx.instance.group}` : t`不联动`}
          />
          {/* 组字母跟颜色一起写出来：只靠颜色分组，色弱的人分不出 A 与 C，看别的面板时也不知道是哪一组（#1647）。 */}
          <span className="kc-group-letter" aria-hidden="true">
            {ctx.instance.group ?? '–'}
          </span>
        </>
      }
      entries={groupEntries(ctx)}
    />
  ),
  menu: (ctx) => ({ type: 'submenu', label: t`联动组`, entries: groupEntries(ctx) }),
}

export const symbolTool: ToolSpec = {
  id: 'symbol',
  label: msg`品种`,
  side: 'left',
  keep: true,
  render: (ctx) => <SymbolBlock ctx={ctx} />,
  menu: (ctx) => ({
    type: 'item',
    label: t`品种：${ctx.instance.symbol ?? t`未选择`}`,
    onSelect: () => ctx.openDialog({ type: 'instruments' }),
  }),
}

/** 冻结（成交带类面板）。⋮ 菜单不跟着冻结状态重画，那里不打勾，只做切换。 */
export const freezeTool: ToolSpec = {
  id: 'freeze',
  label: msg`冻结`,
  side: 'left',
  render: (ctx) => <FreezeTool ctx={ctx} />,
  menu: (ctx) => ({
    type: 'item',
    label: t`冻结 / 解冻`,
    disabled: ctx.instance.symbol === null,
    onSelect: () => toggleFreeze(ctx.instance.id),
  }),
}

/** 清空（成交带类面板）：what 说清空掉什么。 */
export const clearTool = (target: Text): ToolSpec => ({
  id: 'clear',
  label: msg`清空`,
  side: 'left',
  render: (ctx) => {
    const what = textOf(target)
    return (
      <ToolButton
        label={t`清空`}
        title={t({
          message: `清空${what}，设置不动（表有焦点时也可以按 ${hotkeyText('tape.clear')}）`,
          context: 'tooltip',
        })}
        disabled={ctx.instance.symbol === null}
        onClick={() => clearPanel(ctx.instance.id)}
      >
        <Eraser />
      </ToolButton>
    )
  },
  menu: (ctx) => ({
    type: 'item',
    label: t`清空`,
    disabled: ctx.instance.symbol === null,
    onSelect: () => clearPanel(ctx.instance.id),
  }),
})

/**
 * 工具条上切一个设置的分段按钮（照 OpenMarket 的分段切换），⋮ 菜单里是打勾的子菜单。工具的 id 就是设置键。
 * menuLabels：菜单里的写法跟按钮上不一样时给（例：按钮写 $，菜单写美元）。
 */
export function segmentTool(
  key: string,
  label: Text,
  options: readonly (readonly [string, Text])[],
  menuLabels: Readonly<Record<string, Text>> = {},
): ToolSpec {
  const set = (ctx: PanelContext, value: string) => ctx.dispatch({ type: 'set', key, value })
  return {
    id: key,
    label,
    side: 'left',
    render: (ctx) => (
      <Segmented
        size="sm"
        label={textOf(label)}
        value={String(ctx.settings[key])}
        options={textOptions(options)}
        onValue={(value) => set(ctx, value)}
      />
    ),
    menu: (ctx) => ({
      type: 'submenu',
      label: textOf(label),
      entries: options.map(([id, text]): MenuEntry => ({
        type: 'item',
        label: textOf(menuLabels[id] ?? text),
        checked: ctx.settings[key] === id,
        onSelect: () => set(ctx, id),
      })),
    }),
  }
}
