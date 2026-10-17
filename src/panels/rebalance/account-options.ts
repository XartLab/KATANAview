// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '../../ledger/types'
import { accountCode } from '../../portfolio/book-leaves'

/** 账户选项：短码 + 名字 + 币种（短码按台账里账户的先后，同仓位簿）；归档的不给选。 */
export function accountOptions(accounts: readonly Account[]): (readonly [string, string])[] {
  return accounts.flatMap((account, index) =>
    account.archivedAt === null
      ? [[account.id, `${accountCode(index)} ${account.name} · ${account.currency}`] as const]
      : [],
  )
}
