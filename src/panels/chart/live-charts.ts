// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'

// 工具条（截图、重置视图）、右键菜单（导出数据）、快捷键、转到日期通过它拿到同一个引擎实例。
// 单独成文件，是为了 go-to.ts 能取图又不反过来依赖 LiveChart（LiveChart 要用 go-to.ts 的换周期靠左）。
export const liveCharts = new Map<string, ChartApi>()

// 浏览器测试要用图表的公开坐标接口（logicalToCoordinate、visibleLogicalRange）找新闻标记与画日期范围：整个应用的测试打包把 DEV 写成 true
// （scripts/e2e-env-define.ts），只在那里挂一份表；正式构建里这一句整块被摇掉。表的键是面板实例编号。
if (import.meta.env.DEV) Object.assign(globalThis, { katanaCharts: liveCharts })
