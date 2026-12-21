// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'

/**
 * 图上「持仓账户」设置能画的账户：没归档、不是回放账户（回放账户的持仓是回放时刻的，只在回放交易里画，这个设置管不到它）。
 * 设置窗的下拉与图上的持仓线（chart/position-lines）共用这一条，下拉里列的就是设置真正支持的。
 */
export const isPositionLineAccount = (account: Pick<Account, 'archivedAt' | 'source'>): boolean =>
  account.archivedAt === null && account.source !== 'replay'

/** 设置窗的账户下拉列哪些账户：持仓线只认非回放账户；成交与委托账户（#716）还认没归档的回放账户，因为平时图上照样画它们的成交。 */
export type AccountChoice = 'position-lines' | 'unarchived'

export const accountChoices = <T extends Pick<Account, 'archivedAt' | 'source'>>(
  accounts: readonly T[],
  choice: AccountChoice,
): T[] =>
  accounts.filter((account) =>
    choice === 'position-lines' ? isPositionLineAccount(account) : account.archivedAt === null,
  )
