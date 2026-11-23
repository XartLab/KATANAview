// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { badgesOf, type Badge } from '@katanaview/market/rules'
import { type Instrument } from '@katanaview/market/instruments'
import { translateText } from '../i18n/translate-message'

/** 品种的徽标和各自的全称（板块带涨跌幅，幅度取自交易规则表）；没有板块与标记时是空数组。徽标的名字是市场包里的消息描述符，按界面语言翻。 */
export function useBadges(
  instrument: Pick<Instrument, 'board' | 'flags'> | null | undefined,
): { badge: Badge; text: string; label: string }[] {
  const { t } = useLingui()
  return (instrument ? badgesOf(instrument) : []).map((badge) => {
    const name = translateText(badge.name)
    return {
      badge,
      label: translateText(badge.label),
      text: badge.limitPercent === undefined ? name : t`${name}：涨跌幅 ${badge.limitPercent}%`,
    }
  })
}
