// IndicatorCatalog：指标目录契约 —— 每个内置指标的自描述条目（id/label/分类/参数 schema/
// realtime-safe 标记/挂载位置/纯函数 compute），驱动 IndicatorCatalogPanel（选择框）与
// IndicatorSettingsPanel（参数抽屉，复用 issue #8 同款 FieldSpec 渲染）。
// 计算后端见 ./ixjb94-adapter.ts；本文件不 import 任何图表/React 依赖，保持可独立 vitest 覆盖。
//
// realtime-safe 语义（issue #19 验收标准："非 realtime-safe 指标按 bar 收盘重算，不逐 tick"）：
// - true  = 计算够轻，可以每次报价跳动都重算（当前 16 个内置指标窗口都很小，全部标 true）；
//   预留 false 给将来可能引入的重指标（如长周期 ichimoku 之类），price-chart.tsx 消费方按此标记
//   决定是每 tick 重算还是只在 candles.length 变化（新 bar 收盘）时重算。
// - CVD 不经过 compute()：它是 kd-feed 已有聚合（OrderflowSummary.cvd），见 CVD_INDICATOR 定义。

import type { FieldSpec } from '@/lib/panel-spec'
import {
  calcADX,
  calcATR,
  calcBOLL,
  calcCCI,
  calcEMA,
  calcMACD,
  calcMFI,
  calcOBV,
  calcROC,
  calcRSI,
  calcSMA,
  calcStochastic,
  calcVWAP,
  calcVWMA,
  calcWMA,
} from './ixjb94-adapter'

/** compute() 的输入：与 ChartCandle 字段一致的最小子集，避免循环依赖 lib/chart-engine.ts。 */
export type IndicatorInputBar = {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/** 一条可渲染的指标输出线：与输入 bar 数组等长，NaN = 该位置无值（窗口期未满）。 */
export type IndicatorLine = {
  id: string
  label: string
  values: number[]
  /** 'price' = 叠加在主图价格轴（如 SMA/EMA/BOLL）；'separate' = 独立子面板（如 RSI/MACD/CVD）。 */
  pane: 'price' | 'separate'
}

/** 指标实例参数值：key 对应 paramsSchema 里的 FieldSpec.key。 */
export type IndicatorParams = Record<string, boolean | string | number>

export type IndicatorCategory = 'trend' | 'momentum' | 'volatility' | 'volume'

export type IndicatorDefinition = {
  id: string
  label: string
  category: IndicatorCategory
  /** 参数 schema，走 #8 同款 FieldSpec 通用抽屉渲染。 */
  paramsSchema: FieldSpec[]
  /** false = 只在 bar 收盘（candles 数组变长）时重算，不逐 tick 全量重算；true = 每次报价跳动都可重算。 */
  realtimeSafe: boolean
  /** 纯函数：给定完整 K 线数组 + 当前参数，返回 1..N 条可渲染线。CVD 指标没有 compute（见下方特判）。 */
  compute?: (bars: IndicatorInputBar[], params: IndicatorParams) => IndicatorLine[]
}

function paramNumber(params: IndicatorParams, key: string, fallback: number): number {
  const v = params[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function closesOf(bars: IndicatorInputBar[]): number[] {
  return bars.map((b) => b.close)
}

export const SMA_INDICATOR: IndicatorDefinition = {
  id: 'sma',
  label: 'SMA 简单移动平均',
  category: 'trend',
  paramsSchema: [{ key: 'period', label: '周期', kind: 'number', default: 20 }],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 20)
    return [{ id: 'sma', label: `SMA(${period})`, values: calcSMA(closesOf(bars), period), pane: 'price' }]
  },
}

export const EMA_INDICATOR: IndicatorDefinition = {
  id: 'ema',
  label: 'EMA 指数移动平均',
  category: 'trend',
  paramsSchema: [{ key: 'period', label: '周期', kind: 'number', default: 20 }],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 20)
    return [{ id: 'ema', label: `EMA(${period})`, values: calcEMA(closesOf(bars), period), pane: 'price' }]
  },
}

export const RSI_INDICATOR: IndicatorDefinition = {
  id: 'rsi',
  label: 'RSI 相对强弱指标',
  category: 'momentum',
  paramsSchema: [{ key: 'period', label: '周期', kind: 'number', default: 14 }],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 14)
    return [{ id: 'rsi', label: `RSI(${period})`, values: calcRSI(closesOf(bars), period), pane: 'separate' }]
  },
}

export const ATR_INDICATOR: IndicatorDefinition = {
  id: 'atr',
  label: 'ATR 平均真实波幅',
  category: 'volatility',
  paramsSchema: [{ key: 'period', label: '周期', kind: 'number', default: 14 }],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 14)
    return [{
      id: 'atr',
      label: `ATR(${period})`,
      values: calcATR(
        bars.map((b) => b.high),
        bars.map((b) => b.low),
        closesOf(bars),
        period,
      ),
      pane: 'separate',
    }]
  },
}


export const ADX_INDICATOR: IndicatorDefinition = {
  id: 'adx',
  label: 'ADX 平均趋向指标',
  category: 'trend',
  paramsSchema: [{ key: 'period', label: '周期', kind: 'number', default: 14 }],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 14)
    return [{ id: 'adx', label: `ADX(${period})`, values: calcADX(bars.map((b) => b.high), bars.map((b) => b.low), period), pane: 'separate' }]
  },
}

export const CCI_INDICATOR: IndicatorDefinition = {
  id: 'cci',
  label: 'CCI 顺势指标',
  category: 'momentum',
  paramsSchema: [{ key: 'period', label: '周期', kind: 'number', default: 20 }],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 20)
    return [{ id: 'cci', label: `CCI(${period})`, values: calcCCI(bars.map((b) => b.high), bars.map((b) => b.low), closesOf(bars), period), pane: 'separate' }]
  },
}

export const MFI_INDICATOR: IndicatorDefinition = {
  id: 'mfi',
  label: 'MFI 资金流量指标',
  category: 'volume',
  paramsSchema: [{ key: 'period', label: '周期', kind: 'number', default: 14 }],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 14)
    return [{
      id: 'mfi',
      label: `MFI(${period})`,
      values: calcMFI(bars.map((b) => b.high), bars.map((b) => b.low), closesOf(bars), bars.map((b) => b.volume), period),
      pane: 'separate',
    }]
  },
}

export const OBV_INDICATOR: IndicatorDefinition = {
  id: 'obv',
  label: 'OBV 能量潮',
  category: 'volume',
  paramsSchema: [],
  realtimeSafe: true,
  compute: (bars) => [{ id: 'obv', label: 'OBV', values: calcOBV(closesOf(bars), bars.map((b) => b.volume)), pane: 'separate' }],
}

export const STOCHASTIC_INDICATOR: IndicatorDefinition = {
  id: 'stochastic',
  label: 'Stochastic 随机指标',
  category: 'momentum',
  paramsSchema: [
    { key: 'kPeriod', label: 'K 周期', kind: 'number', default: 14 },
    { key: 'kSlow', label: 'K 平滑', kind: 'number', default: 3 },
    { key: 'dPeriod', label: 'D 周期', kind: 'number', default: 3 },
  ],
  realtimeSafe: true,
  compute: (bars, params) => {
    const kPeriod = paramNumber(params, 'kPeriod', 14)
    const kSlow = paramNumber(params, 'kSlow', 3)
    const dPeriod = paramNumber(params, 'dPeriod', 3)
    const { k, d } = calcStochastic(bars.map((b) => b.high), bars.map((b) => b.low), closesOf(bars), kPeriod, kSlow, dPeriod)
    return [
      { id: 'stochastic-k', label: `%K(${kPeriod},${kSlow})`, values: k, pane: 'separate' },
      { id: 'stochastic-d', label: `%D(${dPeriod})`, values: d, pane: 'separate' },
    ]
  },
}
export const ROC_INDICATOR: IndicatorDefinition = {
  id: 'roc',
  label: 'ROC 变动率',
  category: 'momentum',
  paramsSchema: [{ key: 'period', label: '周期', kind: 'number', default: 12 }],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 12)
    return [{
      id: 'roc',
      label: `ROC(${period})`,
      values: calcROC(closesOf(bars), period),
      pane: 'separate',
    }]
  },
}

export const MACD_INDICATOR: IndicatorDefinition = {
  id: 'macd',
  label: 'MACD',
  category: 'momentum',
  paramsSchema: [
    { key: 'shortPeriod', label: '快线周期', kind: 'number', default: 12 },
    { key: 'longPeriod', label: '慢线周期', kind: 'number', default: 26 },
    { key: 'signalPeriod', label: '信号周期', kind: 'number', default: 9 },
  ],
  realtimeSafe: true,
  compute: (bars, params) => {
    const shortPeriod = paramNumber(params, 'shortPeriod', 12)
    const longPeriod = paramNumber(params, 'longPeriod', 26)
    const signalPeriod = paramNumber(params, 'signalPeriod', 9)
    const { macd, signal, histogram } = calcMACD(closesOf(bars), shortPeriod, longPeriod, signalPeriod)
    return [
      { id: 'macd-line', label: 'MACD', values: macd, pane: 'separate' },
      { id: 'macd-signal', label: 'Signal', values: signal, pane: 'separate' },
      { id: 'macd-hist', label: 'Histogram', values: histogram, pane: 'separate' },
    ]
  },
}

export const BOLL_INDICATOR: IndicatorDefinition = {
  id: 'boll',
  label: 'BOLL 布林带',
  category: 'volatility',
  paramsSchema: [
    { key: 'period', label: '周期', kind: 'number', default: 20 },
    { key: 'stddev', label: '标准差倍数', kind: 'number', default: 2 },
  ],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 20)
    const stddev = paramNumber(params, 'stddev', 2)
    const { lower, middle, upper } = calcBOLL(closesOf(bars), period, stddev)
    return [
      { id: 'boll-upper', label: 'BOLL 上轨', values: upper, pane: 'price' },
      { id: 'boll-middle', label: 'BOLL 中轨', values: middle, pane: 'price' },
      { id: 'boll-lower', label: 'BOLL 下轨', values: lower, pane: 'price' },
    ]
  },
}

/** 滚动窗口成交量加权平均价；不同于 kd-feed 提供的会话累计 VWAP。 */
export const VWAP_INDICATOR: IndicatorDefinition = {
  id: 'vwap',
  label: 'VWAP 滚动成交量加权平均价',
  category: 'volume',
  paramsSchema: [{ key: 'period', label: '滚动周期', kind: 'number', default: 20 }],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 20)
    return [{
      id: 'vwap',
      label: `VWAP(${period})`,
      values: calcVWAP(
        bars.map((b) => b.high),
        bars.map((b) => b.low),
        closesOf(bars),
        bars.map((b) => b.volume),
        period,
      ),
      pane: 'price',
    }]
  },
}


export const VWMA_INDICATOR: IndicatorDefinition = {
  id: 'vwma',
  label: 'VWMA 成交量加权移动平均',
  category: 'volume',
  paramsSchema: [{ key: 'period', label: '周期', kind: 'number', default: 20 }],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 20)
    return [{ id: 'vwma', label: `VWMA(${period})`, values: calcVWMA(closesOf(bars), bars.map((b) => b.volume), period), pane: 'price' }]
  },
}
export const WMA_INDICATOR: IndicatorDefinition = {
  id: 'wma',
  label: 'WMA 加权移动平均',
  category: 'trend',
  paramsSchema: [{ key: 'period', label: '周期', kind: 'number', default: 20 }],
  realtimeSafe: true,
  compute: (bars, params) => {
    const period = paramNumber(params, 'period', 20)
    return [{ id: 'wma', label: `WMA(${period})`, values: calcWMA(closesOf(bars), period), pane: 'price' }]
  },
}

// CVD 特判：不带 compute()——数值来自 kd-feed 已有聚合（OrderflowSummary.cvd），不重算。
// 消费方（price-chart.tsx）看到 compute 为 undefined 时，改为订阅 subscribeOrderflowSummary()
// 拿 cvd 字段直接画线，不调用本文件的任何计算路径。
export const CVD_INDICATOR: IndicatorDefinition = {
  id: 'cvd',
  label: 'CVD 累计成交量差',
  category: 'volume',
  paramsSchema: [],
  realtimeSafe: true,
}

/** IndicatorCatalog：全部内置指标一览，IndicatorCatalogPanel 从这里派生选择列表。 */
export const INDICATOR_CATALOG: IndicatorDefinition[] = [
  SMA_INDICATOR,
  EMA_INDICATOR,
  RSI_INDICATOR,
  MACD_INDICATOR,
  BOLL_INDICATOR,
  VWAP_INDICATOR,
  ATR_INDICATOR,
  ROC_INDICATOR,
  ADX_INDICATOR,
  CCI_INDICATOR,
  MFI_INDICATOR,
  OBV_INDICATOR,
  STOCHASTIC_INDICATOR,
  VWMA_INDICATOR,
  WMA_INDICATOR,
  CVD_INDICATOR,
]

const CATALOG_BY_ID = new Map(INDICATOR_CATALOG.map((d) => [d.id, d]))

export function getIndicatorDefinition(id: string): IndicatorDefinition | undefined {
  return CATALOG_BY_ID.get(id)
}

/** 默认参数：由 paramsSchema 的 FieldSpec.default 派生（新增指标实例时的初值）。 */
export function defaultParamsFor(def: IndicatorDefinition): IndicatorParams {
  return Object.fromEntries(def.paramsSchema.map((f) => [f.key, f.default]))
}
