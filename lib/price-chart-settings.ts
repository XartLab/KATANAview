// K线面板（price-chart.tsx）设置 schema —— issue #8 第三个试点面板的"周期/样式"部分。
// 指标目录（issue #19 CHART_SETTINGS 的 'indicators' 占位项）走自定义抽屉，不受本文件影响；
// 本文件补的是 issue #8 验收标准明确点名、但 #19 落地时未覆盖的两项通用 FieldSpec 标量：
// 时间范围（周期）与蜡烛渲染样式（样式）——迁移前 tfIndex 是纯组件内 useState，不随
// PanelInstance.config 持久化，刷新后回到 1D；本片把它收编进 config，两个 chart 实例可各自
// 保留不同周期/样式，对齐 issue #8 端到端验收「改动即时生效并随工作区持久化，刷新后恢复」。

import type { CandleStyle } from './chart-engine'
import type { Timeframe } from './market-data'
import type { FieldSpec } from './panel-spec'

export type PriceChartDisplaySettings = {
  timeframe: Timeframe
  candleStyle: CandleStyle
}

const TIMEFRAMES: Timeframe[] = ['1D', '5D', '1M', '1Y']
const CANDLE_STYLES: CandleStyle[] = ['solid', 'hollow']

function isTimeframe(v: unknown): v is Timeframe {
  return typeof v === 'string' && (TIMEFRAMES as string[]).includes(v)
}

function isCandleStyle(v: unknown): v is CandleStyle {
  return typeof v === 'string' && (CANDLE_STYLES as string[]).includes(v)
}

/** 出厂默认：周期 1D（迁移前 tfIndex 初始值 0），样式 solid（迁移前唯一外观，行为不变） */
export function defaultPriceChartDisplaySettings(): PriceChartDisplaySettings {
  return { timeframe: '1D', candleStyle: 'solid' }
}

/**
 * config 落盘值 → PriceChartDisplaySettings，缺字段/非法值落回默认（纯函数，供设置抽屉与面板
 * 组件共用，亦供本文件单测独立验证——不依赖 React/图表引擎）。
 */
export function readPriceChartDisplaySettings(
  config: Record<string, unknown> | undefined,
): PriceChartDisplaySettings {
  const base = defaultPriceChartDisplaySettings()
  if (!config) return base
  const c = config as Partial<PriceChartDisplaySettings>
  return {
    timeframe: isTimeframe(c.timeframe) ? c.timeframe : base.timeframe,
    candleStyle: isCandleStyle(c.candleStyle) ? c.candleStyle : base.candleStyle,
  }
}

// 设置抽屉 FieldSpec schema（issue #8 契约，FieldSpecForm 通用渲染器消费）——与 issue #19 既有的
// 'indicators' 占位项一起构成 'chart' 面板的完整 settings 数组（见 price-chart.tsx CHART_SETTINGS）。
export const PRICE_CHART_DISPLAY_FIELD_SPECS: FieldSpec[] = [
  {
    key: 'timeframe',
    label: '时间范围（周期）',
    kind: 'select',
    default: '1D',
    options: TIMEFRAMES.map((tf) => ({ value: tf, label: tf })),
  },
  {
    key: 'candleStyle',
    label: '蜡烛样式',
    kind: 'select',
    default: 'solid',
    options: [
      { value: 'solid', label: '实心' },
      { value: 'hollow', label: '空心' },
    ],
  },
]
