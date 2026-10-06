import type { Bar } from '../model/types'

// 指标定义照 Vela / TradingView 的做法：一个指标 = 输入参数表 + 纯函数 compute(K 线, 参数) → 线 / 柱 / 填充带 / 水平线。
// 输出按 K 线下标对齐，null 表示这一根没有值。overlay 的画在主图，否则各自一个副图。

export type Source = 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3' | 'ohlc4'

export const SOURCES: readonly (readonly [Source, string])[] = [
  ['close', '收盘'], ['open', '开盘'], ['high', '最高'], ['low', '最低'], ['hl2', '(高+低)/2'], ['hlc3', '(高+低+收)/3'], ['ohlc4', '(开+高+低+收)/4'],
]

export type StudyInput =
  | { key: string; label: string; type: 'int' | 'float'; default: number; min: number; max: number; step?: number }
  | { key: string; label: string; type: 'source'; default: Source }
  | { key: string; label: string; type: 'bool'; default: boolean }

export type StudyInputs = Record<string, number | string | boolean>

export type Series = (number | null)[]

export type PlotKind = 'line' | 'step' | 'histogram' | 'columns' | 'circles'

export type Plot = {
  key: string
  title: string
  kind: PlotKind
  values: Series
  color: string
  /** 每根单独的颜色（柱状图按正负、涨跌着色）。 */
  colors?: (string | null)[]
  width?: number
  /** 往右（正）或往左（负）平移几根，一目均衡表的云要画到未来。 */
  offset?: number
}

export type Band = { upper: string; lower: string; color: string }
export type Level = { value: number; color: string; dashed?: boolean }
/** 两条水平线之间的底色（RSI 的 30–70 区间）。 */
export type LevelBand = { from: number; to: number; color: string }

export type StudyOutput = { plots: Plot[]; bands: Band[]; levels: Level[]; levelBands: LevelBand[] }

export type StudyDef = {
  id: string
  title: string
  /** 图例上的短名。 */
  short: string
  overlay: boolean
  /** 数值小数位；null = 跟价格精度。 */
  precision: number | null
  /** 需要 K 线里的主动买入量（币安 K 线自带）。 */
  needs?: 'buyVolume'
  inputs: StudyInput[]
  compute(bars: readonly Bar[], inputs: StudyInputs): StudyOutput
}

export const emptyOutput = (): StudyOutput => ({ plots: [], bands: [], levels: [], levelBands: [] })

/** 图上的一个指标实例：type 是注册表 id，inputs 只需给与默认值不同的项。 */
export type StudySpec = { id: string; type: string; inputs?: StudyInputs; visible?: boolean }

/** 某一根上指标各条线的读数（图例用）：text 已按这格的格式排好。 */
export type StudyReadout = {
  id: string
  pane: string
  values: { key: string; title: string; color: string; text: string }[]
  /** 数据源缺这个指标要的字段（如主动买入量），所以没有输出。 */
  missing: 'buyVolume' | null
}
