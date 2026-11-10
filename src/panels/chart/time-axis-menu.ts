// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { ChartApi } from '@katanaview/chart'
import { hotkeyKeys } from '../../hotkeys/match'
import type { MenuEntry, PanelContext } from '../kit/types'
import { displayZone } from '../../time/current'
import { zoneHint } from '../../time/zone'
import { chartZoneOf } from '../kit/chart-zone'
import { choice, timeZoneOptions, toggle } from './shared'
import { TIME_AXIS_TARGET } from './settings-layout'

// 时间轴的右键菜单（#294）。TradingView 在时间轴上右键有自己的菜单，不是图表菜单；四项与顺序照它
// （出处：#294 那条实测评论，2026-10-15 在 cn.tradingview.com 的图表上读）：重置时间坐标（Ctrl + Alt + Q）、时区 ▸、
// 交易日间隔（勾选）、更多设置…（打开设置对话框）。
// 时区子菜单 TradingView 是「世界统一时间、交易所，然后按 UTC 偏移排的城市」；这里是这张图自己的四项（跟随全局、交易所、UTC、本地），
// 任意城市的钟放在全局的显示时区（菜单 › 设置 › 时区，#193、决策记录 0023），图上不重复一份几百项的列表。

/**
 * 时区子菜单：四项，「跟随全局」「交易所」后面的灰字写出它现在解析成哪个时区（交易所认不出时写明退到了哪个），用户不用猜。
 * 灰字按打开菜单这一刻算（夏令时）。
 */
function zoneEntries(ctx: PanelContext): MenuEntry[] {
  const at = Date.now()
  const symbol = ctx.instance.symbol
  const hints: Record<string, string> = {
    global: zoneHint(displayZone(), at),
    exchange: zoneHint(chartZoneOf({ timezone: 'exchange' }, symbol), at),
  }
  const zones = timeZoneOptions()
  return choice(ctx, 'timezone', zones).map((entry, index) => {
    const hint = hints[zones[index][0]]
    return hint && entry.type === 'item' ? { ...entry, hint } : entry
  })
}

/**
 * 时间轴右键菜单。chart：这张图的引擎，没有（还没连上数据）时重置时间坐标置灰。
 * 「交易日间隔」就是设置 › 时间轴里的「时段分隔线」（sessionBreaks）：日内周期每个日界一条竖线，日线及以上周期勾着也不画，跟设置页一致。
 */
export function timeAxisEntries(ctx: PanelContext, chart: Pick<ChartApi, 'resetTimeScale'> | undefined): MenuEntry[] {
  return [
    {
      type: 'item',
      label: t`重置时间坐标`,
      keys: hotkeyKeys('chart.resetTimeScale'),
      disabled: !chart,
      onSelect: () => chart?.resetTimeScale(),
    },
    { type: 'submenu', label: t`时区`, entries: zoneEntries(ctx) },
    {
      type: 'item',
      label: t`交易日间隔`,
      checked: ctx.settings.sessionBreaks === true,
      onSelect: () => toggle(ctx, 'sessionBreaks'),
    },
    { type: 'item', label: t`更多设置…`, onSelect: () => ctx.openSettings(TIME_AXIS_TARGET) },
  ]
}
