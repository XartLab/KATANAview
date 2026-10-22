// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'

// 工具条（截图、重置视图）、右键菜单（导出数据）、快捷键、转到日期通过它拿到同一个引擎实例。
// 单独成文件，是为了 go-to.ts 能取图又不反过来依赖 LiveChart（LiveChart 要用 go-to.ts 的换周期靠左）。
export const liveCharts = new Map<string, ChartApi>()
