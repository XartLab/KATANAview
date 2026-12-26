// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'

/** 交易所报的这个币可用多少；余额还没到是 null，到了但没有这个币是 '0'。 */
export function coinAvailable(account: Pick<Account, 'venue'>, ccy: string): string | null {
  const balances = account.venue?.balances
  if (!balances) return null
  return balances.items.find((item) => item.ccy === ccy)?.available ?? '0'
}
