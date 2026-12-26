// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { dec, formatQty } from '@katanaview/ledger'
import type { ExecutionClient, PositionView } from '../../../execution/client'

// OKX 同一个合约可以同时有全仓、逐仓两份。图、盘口、下单面板只有一行位置，写第一份，别的几份跟在后面注明。

/** 一个账户在一个品种上的几份仓位（不是零的）；别的账户最多一份。 */
export const heldBooks = (execution: ExecutionClient, accountId: string, instrument: string): PositionView[] =>
  execution.positions(accountId).filter((row) => row.instrument === instrument && !dec(row.qty).isZero())

const modeText = (row: { mode?: 'cross' | 'isolated' }): string =>
  row.mode === undefined ? '' : row.mode === 'cross' ? t`全仓` : t`逐仓`

/** 逐仓单独写出来；全仓是平常的，只有跟别的份并列时才写。 */
export const bookTag = (row: { mode?: 'cross' | 'isolated' }, several: boolean): string =>
  several || row.mode === 'isolated' ? modeText(row) : ''

/** 「另有逐仓 空 2」；没有别的份是空的。 */
export function otherBooks(
  others: readonly { mode?: 'cross' | 'isolated'; qty: string }[],
  places: number | null,
): string {
  if (others.length === 0) return ''
  const each = others.map((row) => {
    const size = formatQty(dec(row.qty).abs().toFixed(), places)
    return `${modeText(row)} ${dec(row.qty).gt(0) ? t`多 ${size}` : t`空 ${size}`}`.trim()
  })
  return t`另有${each.join('、')}`
}
