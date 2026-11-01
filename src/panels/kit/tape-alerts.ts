// SPDX-License-Identifier: AGPL-3.0-only
import { textOf, type Text } from './text'
import { msg, t } from '@lingui/core/macro'
import { PITCHES, type Pitch } from './alert-sound'
import type { QuantityUnits } from './quantity-format'
import type { Layer, LayerInput } from './types'
import { inRange, quantityOf, type TapeRow } from './tape-model'

// 磁带的提醒（ATAS Smart Tape 的 Alerts，2026-10-08 读自 help.atas.net 的「Alerts in Smart Tape」）：可以建多条，每条看一种量
// （Filtration Mode），量落在最小、最大之间就给这一行（或数量那一格）铺底色，可选响一声。提醒存成面板的图层（ref 是 alert），
// 设置窗里一条一页，开关就是图层的显示开关。响的是轻提醒，每条选一个音高，几条同时响也听得出是哪一条（#99）。
// Filtration Mode 六种 ATAS 没解释，我们这样定（#36）：
// - 累计成交：看这一笔所在的那一单合成后的量（同一毫秒、同一方向、连续的几笔）；
// - Bid / Ask：看主动卖 / 主动买的那一笔的量；
// - 买一 / 卖一 / 买一或卖一：看成交时那一边的挂单量（按币）。
// 量按磁带的数量单位（美元或币）；挂单量按币。最小、最大都是 0 的提醒不生效（新建的一条不会把每一行都染上），
// 最小比最大还大的也不生效。

export const ALERT_REF = 'alert'

export type AlertMode = 'cumulative' | 'bid' | 'ask' | 'bestBid' | 'bestAsk' | 'bestBidAsk'
export const ALERT_MODES: readonly (readonly [AlertMode, Text])[] = [
  ['cumulative', msg`累计成交`],
  ['bid', msg`Bid（主动卖）`],
  ['ask', msg`Ask（主动买）`],
  ['bestBid', msg`买一挂单量`],
  ['bestAsk', msg`卖一挂单量`],
  ['bestBidAsk', msg`买一或卖一挂单量`],
]

/** 新建提醒的底色：amber，跟买卖色、价差内外色都分得开。 */
const DEFAULT_COLOR = '#ffc03a'

export const ALERT_INPUTS: readonly LayerInput[] = [
  { key: 'mode', label: msg`看什么`, type: 'enum', default: 'cumulative', options: ALERT_MODES },
  { key: 'min', label: msg`最小量`, type: 'number', default: 0, min: 0, max: 1_000_000_000, step: 0.0001 },
  {
    key: 'max',
    label: msg`最大量（0 不设上限）`,
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    step: 0.0001,
  },
  { key: 'color', label: msg`底色`, type: 'color', default: DEFAULT_COLOR },
  { key: 'row', label: msg`整行高亮`, type: 'bool', default: true },
  { key: 'sound', label: msg`响一声`, type: 'bool', default: false },
  { key: 'tone', label: msg`提示音`, type: 'enum', default: 'mid', options: PITCHES },
]

export type TapeAlert = {
  id: string
  mode: AlertMode
  min: number
  max: number
  color: string
  row: boolean
  sound: boolean
  tone: Pitch
}

const MODES = new Set<string>(ALERT_MODES.map(([mode]) => mode))
/** 底色只认 #rrggbb（Agent 或导入的模板可能塞别的进来；画布遇到不认识的颜色会沿用上一个）。 */
const isHexColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
/** 设了量、范围也说得通（最小不大于最大，最大 0 不设上限）的提醒才生效。 */
const active = (min: number, max: number) => (min > 0 || max > 0) && (max <= 0 || min <= max)
const PITCH_IDS = new Set<string>(PITCHES.map(([pitch]) => pitch))

/** 一条提醒图层的参数（缺的、不认识的按默认）。 */
export function parseAlert(layer: Layer): TapeAlert {
  const params = layer.params ?? {}
  const number = (key: string) => Math.max(0, Number(params[key] ?? 0) || 0)
  return {
    id: layer.id,
    mode: MODES.has(String(params.mode)) ? (params.mode as AlertMode) : 'cumulative',
    min: number('min'),
    max: number('max'),
    color: isHexColor(params.color) ? params.color : DEFAULT_COLOR,
    row: params.row !== false,
    sound: params.sound === true,
    tone: PITCH_IDS.has(String(params.tone)) ? (params.tone as Pitch) : 'mid',
  }
}

/** 面板图层里开着的提醒；最小、最大都是 0 的不算。 */
export function tapeAlerts(layers: readonly Layer[]): TapeAlert[] {
  return layers
    .filter((layer) => layer.ref === ALERT_REF && !layer.hidden)
    .map(parseAlert)
    .filter((alert) => active(alert.min, alert.max))
}

/** 这条提醒的量按什么记：成交量跟磁带的数量单位走，挂单量按币。 */
export const alertUnit = (alert: Pick<TapeAlert, 'mode'>, units: unknown) =>
  alert.mode.startsWith('best') || units === 'base' ? t`币` : t`美元`

/** 这一行合不合这条提醒。order 是这一行所在的那一单合成后的行（已经是合成的就是它自己）。 */
export function alertMatches(alert: TapeAlert, row: TapeRow, order: TapeRow, units: QuantityUnits): boolean {
  const within = (value: number) => inRange(value, alert.min, alert.max)
  const quote = row.before
  switch (alert.mode) {
    case 'cumulative':
      return within(quantityOf(order, units))
    case 'bid':
      return row.side === 'sell' && within(quantityOf(row, units))
    case 'ask':
      return row.side === 'buy' && within(quantityOf(row, units))
    case 'bestBid':
      return quote !== undefined && within(quote.bidSize)
    case 'bestAsk':
      return quote !== undefined && within(quote.askSize)
    case 'bestBidAsk':
      return quote !== undefined && (within(quote.bidSize) || within(quote.askSize))
  }
}

/** 一行合的第一条提醒（按提醒的先后），没有是 null。 */
export function firstAlert(
  alerts: readonly TapeAlert[],
  row: TapeRow,
  order: TapeRow,
  units: QuantityUnits,
): TapeAlert | null {
  for (const alert of alerts) if (alertMatches(alert, row, order, units)) return alert
  return null
}

/** 工具条、菜单里一条提醒的说法：「累计成交 ≥ 5」「Ask（主动买） 2–10」。 */
export function alertLabel(layer: Layer): string {
  const params = layer.params ?? {}
  const mode = textOf(ALERT_MODES.find(([id]) => id === params.mode)?.[1] ?? ALERT_MODES[0][1])
  const min = Number(params.min ?? 0)
  const max = Number(params.max ?? 0)
  if (min <= 0 && max <= 0) return t`${mode}（没设量）`
  if (!active(min, max)) return t`${mode}（最小比最大大）`
  return max > 0 ? t`${mode} ${min}–${max}` : t`${mode} ≥ ${min}`
}
