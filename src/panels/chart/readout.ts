import { studyDef, type StudyReadout } from '@katanaview/chart'
import type { Layer } from '../kit/types'
import { indicatorDef } from './indicators'
import type { LegendValues } from './LiveChart'
import { pendingNote, studyLabel } from './studies'

// 十字线那一根的读数怎么写：图例（LegendValues 的取值）和数据窗口读同一套，数字的位数、量的缩写、指标各条线的值只在这里排一次。

/** 成交量的缩写：1 万起写 K，百万写 M，十亿写 B。 */
export const compactNumber = (value: number) =>
  value >= 1e9
    ? `${(value / 1e9).toFixed(2)}B`
    : value >= 1e6
      ? `${(value / 1e6).toFixed(2)}M`
      : value >= 1e4
        ? `${(value / 1e3).toFixed(2)}K`
        : value.toFixed(value < 100 ? 3 : 1)

export type OhlcKey = 'open' | 'high' | 'low' | 'close'

export type BarReadout = {
  /** 开高低收：value 给图例逐位滚动用，text 已按图的价格精度写好；没有数据时 value 是 undefined、text 是「—」。 */
  ohlc: Record<OhlcKey, { value: number | undefined; text: string }>
  /** 相对上一根收盘的涨跌：没有上一根时 value 是 null；tone 按正负（0 算涨）。 */
  change: { value: number | null; text: string; tone: 'up' | 'down' | null }
  /** 这一根的成交量（缩写）。 */
  volume: string
}

/** 十字线那根（没有十字线时是最新一根）的开高低收、涨跌与量；values 是 null（没连接、没数据）时各项都是「—」。 */
export function barReadout(values: LegendValues | null): BarReadout {
  const bar = values?.bar
  const fixed = (value: number) => value.toFixed(values?.precision ?? 2)
  const ohlc = (value: number | undefined) => ({ value, text: value === undefined ? '—' : fixed(value) })
  const previous = values?.previousClose ?? null
  const change = bar && previous !== null ? bar.close - previous : null
  return {
    ohlc: { open: ohlc(bar?.open), high: ohlc(bar?.high), low: ohlc(bar?.low), close: ohlc(bar?.close) },
    change:
      change === null
        ? { value: null, text: '—', tone: null }
        : {
            value: change,
            text: `${change >= 0 ? '+' : ''}${fixed(change)} (${change >= 0 ? '+' : ''}${((change / previous!) * 100).toFixed(2)}%)`,
            tone: change >= 0 ? 'up' : 'down',
          },
    volume: bar ? compactNumber(bar.volume) : '—',
  }
}

/** 比较的品种在十字线那根上的收盘价（品种自己的小数位）；没对上这一根时「—」。 */
export const compareText = (value: { close: number | null; precision: number } | undefined) =>
  value?.close == null ? '—' : value.close.toFixed(value.precision)

/** 图层在图例、数据窗口里的名字：指标照 TradingView 是短名 + 参数；引擎还不能算的用注册表里的名字。 */
export function layerTitle(layer: Layer): string {
  const def = studyDef(layer.ref)
  return def ? studyLabel(def, layer.params) : (indicatorDef(layer.ref)?.name ?? layer.ref)
}

/**
 * 一个指标图层这一刻要写什么：
 * - note：写原因（还不能算、数据源没有主动买卖）；
 * - hidden：图层被隐藏，不写值；
 * - empty：没连接或这一根上还没有值，写「—」；
 * - values：各条线的值（文字已按这格的格式排好，带线的颜色）。
 */
export type LayerValues =
  | { kind: 'note'; text: string }
  | { kind: 'hidden' }
  | { kind: 'empty' }
  | { kind: 'values'; values: StudyReadout['values'] }

export function layerValues(layer: Layer, readout: StudyReadout | undefined, live: boolean): LayerValues {
  if (!studyDef(layer.ref)) return { kind: 'note', text: pendingNote(layer.ref) }
  if (layer.hidden) return { kind: 'hidden' }
  if (readout?.missing === 'trades') return { kind: 'note', text: '数据源没有主动买卖' }
  if (!live || !readout) return { kind: 'empty' }
  return { kind: 'values', values: readout.values }
}
