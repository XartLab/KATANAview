// SPDX-License-Identifier: AGPL-3.0-only
// 磁带提醒的纯逻辑（匹配、解析图层参数）。磁带的 Worker 会 import 它，所以这里不许碰翻译（t / textOf / i18n._）：
// 文字（模式的名字、单位、说法）放在 tape-alerts.ts，见 scripts/worker-translation-purity.test.ts。
import { PITCHES, type Pitch } from './alert-sound'
import type { QuantityUnits } from '@katana-ui/react/quant/format'
import type { Layer } from '../types'
import { inRange, quantityOf, type TapeRow } from '../tape-model'

export const ALERT_REF = 'alert'

export type AlertMode = 'cumulative' | 'bid' | 'ask' | 'bestBid' | 'bestAsk' | 'bestBidAsk'
/** 模式 id 的顺序与 tape-alerts.ts 里 ALERT_MODES 的顺序一致。 */
const ALERT_MODE_IDS: readonly AlertMode[] = ['cumulative', 'bid', 'ask', 'bestBid', 'bestAsk', 'bestBidAsk']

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

/** 新建提醒的底色：amber，跟买卖色、价差内外色都分得开。 */
export const DEFAULT_COLOR = '#ffc03a'

const MODES = new Set<string>(ALERT_MODE_IDS)
/** 底色只认 #rrggbb（Agent 或导入的模板可能塞别的进来；画布遇到不认识的颜色会沿用上一个）。 */
const isHexColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
/** 设了量、范围也说得通（最小不大于最大，最大 0 不设上限）的提醒才生效。 */
export const isActiveAlert = (min: number, max: number) => (min > 0 || max > 0) && (max <= 0 || min <= max)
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
    .filter((alert) => isActiveAlert(alert.min, alert.max))
}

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
