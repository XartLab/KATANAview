// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { DayRecap, RecapGap, RecapPeriod, RecapPeriodId, RecapShape } from '@katanaview/market/cn-recap-periods'

// 复盘四段条（#2977）的界面文字：段名、形态词、状态、全天一句话。数与词都由市场包 cn-recap-periods.ts 算，这里只翻成字。

export const periodName = (id: RecapPeriodId): string =>
  id === 'open' ? t`开盘` : id === 'morning' ? t`上午` : id === 'afternoon' ? t`下午` : t`尾盘`

export const shapeName = (shape: RecapShape): string =>
  shape === 'up'
    ? t`单边上行`
    : shape === 'down'
      ? t`单边下行`
      : shape === 'spikeFade'
        ? t`冲高回落`
        : shape === 'dipRecover'
          ? t`探底回升`
          : t`窄幅震荡`

/** 格子里那个词：有形态写形态；未到、缺写状态。 */
export function periodWord(period: RecapPeriod): string {
  if (period.state === 'pending') return t`未到`
  if (period.state === 'missing') return t`无数据`
  return period.shape ? shapeName(period.shape) : '—'
}

/** 全天一句话的那个词（「高开低走」「一字平盘」）；算不出（没有开盘或收盘）是 null。 */
export function dayPhrase(recap: DayRecap): string | null {
  const phrase = recap.phrase
  if (!phrase) return null
  if (phrase.drift === 'still')
    return phrase.gap === 'high' ? t`一字高开` : phrase.gap === 'low' ? t`一字低开` : t`一字平盘`
  const open = phrase.gap === 'high' ? t`高开` : phrase.gap === 'low' ? t`低开` : t`平开`
  const walk = phrase.drift === 'up' ? t`高走` : phrase.drift === 'down' ? t`低走` : t`震荡`
  return `${open}${walk}`
}

/** 缺的分钟写成「10:31–10:45」（一分钟的只写一个时刻）。 */
export const gapText = (gap: RecapGap): string => (gap.from === gap.to ? gap.from : `${gap.from}–${gap.to}`)
