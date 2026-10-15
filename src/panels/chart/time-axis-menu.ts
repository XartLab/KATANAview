import type { ChartApi } from '@katanaview/chart'
import { hotkeyKeys } from '../../hotkeys/match'
import type { MenuEntry, PanelContext } from '../kit/types'
import { choice, toggle } from './shared'

// 时间轴的右键菜单（#294）。TradingView 在时间轴上右键有自己的菜单，不是图表菜单；四项与顺序照它
// （出处：#294 那条实测评论，2026-10-15 在 cn.tradingview.com 的图表上读）：重置时间坐标（Ctrl + Alt + Q）、时区 ▸、
// 交易日间隔（勾选）、更多设置…（打开设置对话框）。
// 时区子菜单 TradingView 是「世界统一时间、交易所，然后按 UTC 偏移排的城市」；这里只列我们支持的（UTC、本地），
// 交易所时区与城市列表等 #193，不放假项。

/** 时区子菜单：设置里的值（timezone）与菜单上的字；TradingView 的顺序是世界统一时间在最前。 */
export const TIME_ZONES = [
  ['utc', 'UTC'],
  ['local', '本地'],
] as const satisfies readonly (readonly [string, string])[]

/**
 * 时间轴右键菜单。chart：这张图的引擎，没有（还没连上数据）时重置时间坐标置灰。
 * 「交易日间隔」就是设置 › 时间轴里的「时段分隔线」（sessionBreaks）：日内周期每个日界一条竖线，日线及以上周期勾着也不画，跟设置页一致。
 */
export function timeAxisEntries(ctx: PanelContext, chart: Pick<ChartApi, 'resetTimeScale'> | undefined): MenuEntry[] {
  return [
    {
      type: 'item',
      label: '重置时间坐标',
      keys: hotkeyKeys('chart.resetTimeScale'),
      disabled: !chart,
      onSelect: () => chart?.resetTimeScale(),
    },
    { type: 'submenu', label: '时区', entries: choice(ctx, 'timezone', TIME_ZONES) },
    {
      type: 'item',
      label: '交易日间隔',
      checked: ctx.settings.sessionBreaks === true,
      onSelect: () => toggle(ctx, 'sessionBreaks'),
    },
    { type: 'item', label: '更多设置…', onSelect: () => ctx.openSettings('timeAxis') },
  ]
}
