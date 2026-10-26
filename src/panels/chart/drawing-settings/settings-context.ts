// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/context.ts 改写，取自 28b5ede（2026-10-22）。
// OpenTrader 把对话框的状态打成一个 cx 对象递给各页的函数；React 里改成 context，各页用 useSettings() 读。字段照抄：
// 绘图、种类、改样式（同时记下这种工具的默认）、整个换掉绘图、价位步长与小数位、仓位的货币单位、坐标桥。
// 改动：OpenTrader 查品种的币种，这里没有对应的查询，货币单位拿不到时写「现金」（OpenTrader 查不到时也是 Cash）。

import type { Coords, Drawing, DrawingStyle } from '@katanaview/chart'
import { createContext, useContext } from 'react'
import type { Tab } from './kind-config'

export type SettingsCx = {
  drawing: Drawing
  kind: string
  /** 改样式的几个字段：同时把这种工具的默认记下来（OpenTrader：每次从界面改属性都存默认）。 */
  patchStyle: (patch: Partial<DrawingStyle>) => void
  /** 整个换掉这个绘图（点、文字、名字、可见性、种类）。 */
  onUpdate: (drawing: Drawing) => void
  /** 图上最近一次画出来的坐标桥；图还没画过是 null（坐标页的 K 线序号框灰着）。 */
  coords: Coords | null
  /** 价格的最小跳动，价格框的小数位按它定。 */
  pip: number
  priceDigits: number
  moneyUnit: string
}

export const SettingsContext = createContext<SettingsCx | null>(null)

export function useSettings(): SettingsCx {
  const cx = useContext(SettingsContext)
  if (!cx) throw new Error('useSettings 要在画图设置窗里用')
  return cx
}

export type { Tab }
