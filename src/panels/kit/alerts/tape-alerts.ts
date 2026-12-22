// SPDX-License-Identifier: AGPL-3.0-only

// 磁带的提醒（ATAS Smart Tape 的 Alerts，2026-10-08 读自 help.atas.net 的「Alerts in Smart Tape」）：可以建多条，每条看一种量
// （Filtration Mode），量落在最小、最大之间就给这一行（或数量那一格）铺底色，可选响一声。提醒存成面板的图层（ref 是 alert），
// 设置窗里一条一页，开关就是图层的显示开关。响的是轻提醒，每条选一个音高，几条同时响也听得出是哪一条（#99）。
// Filtration Mode 六种 ATAS 没解释，我们这样定（#36）：
// - 累计成交：看这一笔所在的那一单合成后的量（同一毫秒、同一方向、连续的几笔）；
// - Bid / Ask：看主动卖 / 主动买的那一笔的量；
// - 买一 / 卖一 / 买一或卖一：看成交时那一边的挂单量（按币）。
// 量按磁带的数量单位（美元或币）；挂单量按币。最小、最大都是 0 的提醒不生效（新建的一条不会把每一行都染上），
// 最小比最大还大的也不生效。

import { textOf, type Text } from '../../../i18n/text'
import { msg, t } from '@lingui/core/macro'
import { PITCHES } from './alert-sound'
import type { LayerInput, Layer } from '../types'
import { DEFAULT_COLOR, isActiveAlert, type AlertMode, type TapeAlert } from './tape-alert-model'

export {
  ALERT_REF,
  alertMatches,
  firstAlert,
  parseAlert,
  tapeAlerts,
  type AlertMode,
  type TapeAlert,
} from './tape-alert-model'

export const ALERT_MODES: readonly (readonly [AlertMode, Text])[] = [
  ['cumulative', msg`累计成交`],
  ['bid', msg`Bid（主动卖）`],
  ['ask', msg`Ask（主动买）`],
  ['bestBid', msg`买一挂单量`],
  ['bestAsk', msg`卖一挂单量`],
  ['bestBidAsk', msg`买一或卖一挂单量`],
]

/** 新建提醒的底色：amber，跟买卖色、价差内外色都分得开。 */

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

/** 这条提醒的量按什么记：成交量跟磁带的数量单位走，挂单量按币。 */
export const alertUnit = (alert: Pick<TapeAlert, 'mode'>, units: unknown) =>
  alert.mode.startsWith('best') || units === 'base' ? t`币` : t`美元`

/** 工具条、菜单里一条提醒的说法：「累计成交 ≥ 5」「Ask（主动买） 2–10」。 */
export function alertLabel(layer: Layer): string {
  const params = layer.params ?? {}
  const mode = textOf(ALERT_MODES.find(([id]) => id === params.mode)?.[1] ?? ALERT_MODES[0][1])
  const min = Number(params.min ?? 0)
  const max = Number(params.max ?? 0)
  if (min <= 0 && max <= 0) return t`${mode}（没设量）`
  if (!isActiveAlert(min, max)) return t`${mode}（最小比最大大）`
  return max > 0 ? t`${mode} ${min}–${max}` : t`${mode} ≥ ${min}`
}
