// SPDX-License-Identifier: AGPL-3.0-only
import { symbolTimeZone } from '@katanaview/market/catalog'
import { displayZone } from '../../../time/current'
import { useDisplayZone } from '../../../time/use-display-zone'
import { chartZone, type DisplayZone } from '../../../time/zone'
import type { PanelContext } from '../types'

// 这张图实际按哪个时区画：设置 › 时间轴 › 时区（跟随全局 / 交易所 / UTC / 本地，默认跟随全局）解析出来的那一个。
// 「交易所」是品种所在交易所的时区（市场包的交易所目录）；全局的显示时区在菜单 › 设置 › 时区。解析规则在 time/zone.ts 的 chartZone。
// 图的时间轴与十字线、数据窗口、回放读数、转到日期的输入框、导出的 CSV 都用这一个，不各算各的。

/** 按设置和品种解析；display 省略时取全局显示时区的镜像（非 React 的代码用）。 */
export const chartZoneOf = (
  settings: Readonly<Record<string, unknown>>,
  symbol: string | null,
  display: DisplayZone = displayZone(),
): DisplayZone => chartZone(settings.timezone, display, symbol === null ? null : symbolTimeZone(symbol))

/** 组件里用：全局显示时区变了会重画。 */
export function useChartZone(ctx: PanelContext, symbol: string | null = ctx.instance.symbol): DisplayZone {
  return chartZoneOf(ctx.settings, symbol, useDisplayZone())
}
