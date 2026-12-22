// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { StudyReadout } from '@katanaview/chart'
import type { Layer } from '../../kit/types'
import { indicatorDef } from '../indicators/indicators'
import type { LegendValues } from '../LiveChart'
import { layerDef, pendingNote, scriptNote, studyLabelParts } from '../indicators/studies'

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

export type Change = { value: number | null; text: string; tone: 'up' | 'down' | null }

export type BarReadout = {
  /** 开高低收：value 给图例逐位滚动用，text 已按图的价格精度写好；没有数据时 value 是 undefined、text 是「—」。 */
  ohlc: Record<OhlcKey, { value: number | undefined; text: string }>
  /** 相对上一根收盘的涨跌：没有上一根时 value 是 null；tone 按正负（0 算涨）。 */
  change: Change
  /** 相对昨天最后一根收盘的涨跌（昨天按 UTC 0 点切，见 @katanaview/chart 的 previousDayClose）：没有昨天时 value 是 null。 */
  dayChange: Change
  /** 这一根的成交量（缩写）。 */
  volume: string
}

/** 收盘 close 比 base 涨跌多少：绝对值（按图的精度）加百分比；没有 close 或 base 时「—」。 */
export function changeFrom(close: number | undefined, base: number | null, precision: number): Change {
  if (close === undefined || base === null) return { value: null, text: '—', tone: null }
  const change = close - base
  const sign = change >= 0 ? '+' : ''
  return {
    value: change,
    text: `${sign}${change.toFixed(precision)} (${sign}${((change / base) * 100).toFixed(2)}%)`,
    tone: change >= 0 ? 'up' : 'down',
  }
}

/** 十字线那根（没有十字线时是最新一根）的开高低收、涨跌与量；values 是 null（没连接、没数据）时各项都是「—」。 */
export function barReadout(values: LegendValues | null): BarReadout {
  const bar = values?.bar
  const precision = values?.precision ?? 2
  const ohlc = (value: number | undefined) => ({ value, text: value === undefined ? '—' : value.toFixed(precision) })
  return {
    ohlc: { open: ohlc(bar?.open), high: ohlc(bar?.high), low: ohlc(bar?.low), close: ohlc(bar?.close) },
    change: changeFrom(bar?.close, values?.previousClose ?? null, precision),
    dayChange: changeFrom(bar?.close, values?.dayClose ?? null, precision),
    volume: bar ? compactNumber(bar.volume) : '—',
  }
}

/** 比较的品种在十字线那根上的收盘价（品种自己的小数位）；没对上这一根时「—」。 */
export const compareText = (value: { close: number | null; precision: number } | undefined) =>
  value?.close == null ? '—' : value.close.toFixed(value.precision)

/**
 * 图层在图例、数据窗口里的名字：指标照 TradingView 是短名 + 参数；引擎还不能算的用注册表里的名字。
 * show 能把名字或参数单独关掉（设置 › 状态栏的指标名、指标参数，数据窗口不关）；都关了是空串。
 */
export function layerTitle(layer: Layer, show: { name: boolean; args: boolean } = { name: true, args: true }): string {
  const def = layerDef(layer)
  if (!def) return show.name ? (indicatorDef(layer.ref)?.name ?? layer.ref) : ''
  const { name, args } = studyLabelParts(def, layer.params)
  return [show.name ? name : null, ...(show.args ? args : [])].filter((part) => part !== null).join(' ')
}

/**
 * 一个指标图层这一刻要写什么：
 * - note：写原因（还不能算、数据源没有主动买卖）；
 * - hidden：图层被隐藏，不写值；
 * - empty：没连接或这一根上还没有值，写「—」；
 * - values：各条线的值（文字已按这格的格式排好，带线的颜色）；note 是指标给这一根的说明（量比盘中「折算中 · 已过 N 分钟」），没有是 null。
 *   指标这一根只有说明、没有线（量比在非日 K 上）时是 note。
 */
export type LayerValues =
  | { kind: 'note'; text: string }
  | { kind: 'hidden' }
  | { kind: 'empty' }
  | { kind: 'values'; values: StudyReadout['values']; note: string | null }

export function layerValues(layer: Layer, readout: StudyReadout | undefined, live: boolean): LayerValues {
  const note = scriptNote(layer)
  if (note) return { kind: 'note', text: note }
  if (!layerDef(layer)) return { kind: 'note', text: pendingNote(layer.ref) }
  if (layer.hidden) return { kind: 'hidden' }
  if (readout?.missing === 'trades') return { kind: 'note', text: t`数据源没有主动买卖` }
  if (!live || !readout) return { kind: 'empty' }
  if (readout.note && readout.values.length === 0) return { kind: 'note', text: readout.note }
  return { kind: 'values', values: readout.values, note: readout.note }
}
