// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { formatValue } from '../format'

/** 板块里的一只票；change 是小数，boards 是几连板（0 是没涨停）。 */
export type BoardMember = { symbol: string; name: string; change: number | null; boards: number }

/** 点开的板块里有哪些票：几只，涨得多的在前，点一只看它。板块强弱图与板块排行共用。 */
export function BoardMemberList({
  members,
  total,
  reason,
  onStock,
}: {
  /** undefined 是在读；只带前几只时 total 是一共几只。 */
  members: readonly BoardMember[] | undefined
  total: number
  reason?: ReactNode
  onStock?: (symbol: string) => void
}) {
  const { t } = useLingui()
  if (reason) return <span>{reason}</span>
  if (members === undefined)
    return (
      <span>
        <Skeleton shape="inline" label={t`正在读取`} />
      </span>
    )
  if (members.length === 0) return <span>{t`没有取到成分`}</span>
  return (
    <>
      <span>{t`${total} 只`}</span>
      <div>
        {members.map((stock) => (
          <button key={stock.symbol} type="button" onClick={() => onStock?.(stock.symbol)}>
            {stock.name}
            {stock.change !== null && (
              <span data-sign={stock.change > 0 ? 'up' : stock.change < 0 ? 'down' : undefined}>
                {formatValue(stock.change, 'percent', { digits: 1, signed: true }).text}
              </span>
            )}
            {stock.boards > 0 && <em>{t`${stock.boards} 板`}</em>}
          </button>
        ))}
      </div>
    </>
  )
}
