// chartAdapters 注册表：图表引擎候选槽位一览。
// 'lightweight' 是当前唯一激活实现；KLineCharts / kline-orderbook 只留占位，未装依赖（见 issue #11 验收标准）。
// 新增引擎 = 加一个 key + 装真依赖 + 把 status 改成 'active'，业务面板代码不受影响（只认 ChartEngineAdapter 接口）。

import type { ChartAdapterEntry } from './chart-engine'
import { LightweightChartsAdapter } from './lightweight-charts-adapter'
import { ChartAdapterFallback } from './chart-adapter-fallback'

export const chartAdapters: Record<string, ChartAdapterEntry> = {
  lightweight: {
    status: 'active',
    create: () => new LightweightChartsAdapter(),
  },
  klinecharts: {
    status: 'placeholder',
    reason: 'KLineCharts 未装依赖——候选引擎槽位，见 issue #11 验收标准（不得新增依赖）',
  },
  'kline-orderbook': {
    status: 'placeholder',
    reason: 'kline-orderbook-chart 未装依赖——候选引擎槽位，商业授权未评估，暂不接入',
  },
} as const

/** fallback 渲染器工厂：与 chartAdapters 分开导出，因为它不是"可选引擎"而是兜底策略，不参与引擎选择 UI。 */
export function createFallbackAdapter(): ChartAdapterFallback {
  return new ChartAdapterFallback()
}
