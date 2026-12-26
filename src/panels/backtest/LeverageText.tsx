// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { borrowed, times, type Leverage } from './leverage-model'
import type { Figures } from './proof-model'

/** 平均、最高几倍杠杆；借过钱的用提醒色。一次都没拿过仓位不写。 */
export function LeverageText({ leverage }: { leverage: Leverage | null }) {
  const { t } = useLingui()
  if (!leverage) return null
  return (
    <span
      className="kc-bt-leverage"
      data-borrowed={borrowed(leverage)}
      data-testid="leverage"
      title={t({ message: '持仓市值 ÷ 当时的权益，每根收盘算一次；平均只算拿着仓位的时候', context: 'tooltip' })}
    >
      {t`平均杠杆 ${times(leverage.avg)} 倍，最高 ${times(leverage.peak)} 倍`}
    </span>
  )
}

/** 哪天亏光的。 */
export function useRuinText() {
  const { t } = useLingui()
  const zone = useDisplayZone()
  return ({ ruinedAt, overdrawn }: Pick<Figures, 'ruinedAt' | 'overdrawn'>) => {
    if (ruinedAt === null) return null
    const when = formatDateTime(ruinedAt, zone).slice(0, 16)
    return overdrawn ? t`${when} 亏光，之后没再开仓；跳空亏过头，按 0 记` : t`${when} 亏光，之后没再开仓`
  }
}
