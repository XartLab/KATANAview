// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { DataSource } from '../../connections/sources/source-types'
import { formatValue } from '../format'
import type { LadderCell } from '../ladder-replay-model'
import { clockOfMinute } from './day-tape'
import { StockLead } from './StockLead'

// 「连板回放」的主角：选中的那只票几板、什么时候封的、封单多少。

export function LadderHero({
  cell,
  day,
  m,
  end,
  source,
}: {
  cell: LadderCell
  day: string | null
  m: number
  end: number
  source: DataSource | null
}) {
  const { t } = useLingui()
  const { stock, state, since, opens } = cell
  const clock = since === null ? '' : clockOfMinute(since)
  const auction = since === 0 && stock.auction
  const say = {
    sealed:
      opens > 0 ? t`${clock} 封住，前面开过 ${opens} 次` : auction ? t`竞价就封住，没开过` : t`${clock} 封住，没再开过`,
    open: t`封过，现在开着`,
    vague: t`炸过板，当时是否封住不明`,
    down: t`跌停`,
    wait: t`还没封住`,
  }[state]
  const money =
    m === end && state === 'sealed' && stock.sealAmount !== null ? formatValue(stock.sealAmount, 'cnAmount').text : null
  return (
    <StockLead
      code={stock.code}
      name={stock.name}
      badge={stock.tier > 1 ? t`${stock.tier} 板` : t`首板`}
      tone={state === 'sealed' ? 'up' : undefined}
      say={
        <>
          {say} {money && <span>{t`封单 ${money}`}</span>}
        </>
      }
      boards={stock.sealed ? stock.tier : 0}
      day={day}
      source={source}
    />
  )
}
