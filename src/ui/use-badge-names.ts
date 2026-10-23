// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { badgesOf, type Badge, type Instrument } from '@katanaview/market'

const NAMES = {
  chinext: msg`创业板`,
  star: msg`科创板`,
  bse: msg`北交所`,
  st: msg`风险警示`,
  delist_risk: msg`退市风险警示`,
}

/** 品种的徽标和各自的全称（板块带涨跌幅，幅度取自交易规则表）；没有板块与标记时是空数组。 */
export function useBadges(
  instrument: Pick<Instrument, 'board' | 'flags'> | null | undefined,
): { badge: Badge; text: string }[] {
  const { i18n, t } = useLingui()
  return (instrument ? badgesOf(instrument) : []).map((badge) => {
    const name = i18n._(NAMES[badge.id as keyof typeof NAMES])
    return { badge, text: badge.limitPercent === undefined ? name : t`${name}：涨跌幅 ${badge.limitPercent}%` }
  })
}
