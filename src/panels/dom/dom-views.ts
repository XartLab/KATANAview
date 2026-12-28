// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { hotkeyKeys } from '../../hotkeys/match'
import type { MenuEntry, PanelContext } from '../kit/types'

// 市场深度的「回到中间」等命令表：放在组件文件外面，DomBody.tsx 只导出组件，热替换时这张表不跟着重建。

export type DomCommands = {
  center(): void
  unfollow(): void
  clearTrades(): void
  restoreTrades(): void
  resetProfile(): void
  clearChanges(): void
}

/** 工具条的「回到中间」够不着主体的状态，经这张表找到它（跟图表的 liveCharts 一样）。 */
export const domViews = new Map<string, DomCommands>()

/** 全部市场深度回到中间（ATAS 的 Center All Smart DOM Windows）。 */
export const centerAllDoms = () => {
  for (const view of domViews.values()) view.center()
}

export function domMenu(ctx: PanelContext, aggregate: boolean): MenuEntry[] {
  const commands = () => domViews.get(ctx.instance.id)
  const enabled = ctx.settings.tradeBar === true
  return [
    {
      type: 'item',
      label: aggregate ? t`聚合只读，切换到单一行情源后交易` : t`显示交易条并允许点价交易`,
      disabled: aggregate,
      checked: !aggregate && enabled,
      onSelect: () => {
        if (!aggregate) ctx.dispatch({ type: 'set', key: 'tradeBar', value: !enabled })
      },
    },
    { type: 'separator' },
    { type: 'item', label: t`回到中间`, keys: hotkeyKeys('dom.center'), onSelect: () => commands()?.center() },
    { type: 'item', label: t`全部回到中间`, keys: hotkeyKeys('dom.centerAll'), onSelect: centerAllDoms },
    { type: 'separator' },
    {
      type: 'item',
      label: t`清空主动买卖`,
      keys: hotkeyKeys('dom.clearTrades'),
      onSelect: () => commands()?.clearTrades(),
    },
    {
      type: 'item',
      label: t`恢复主动买卖`,
      keys: hotkeyKeys('dom.restoreTrades'),
      onSelect: () => commands()?.restoreTrades(),
    },
    {
      type: 'item',
      label: t`重置轮廓`,
      keys: hotkeyKeys('dom.resetProfile'),
      onSelect: () => commands()?.resetProfile(),
    },
    {
      type: 'item',
      label: t`清空挂单增减`,
      keys: hotkeyKeys('dom.clearChanges'),
      onSelect: () => commands()?.clearChanges(),
    },
    { type: 'separator' },
    { type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() },
  ]
}
