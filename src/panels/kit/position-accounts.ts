// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'

/**
 * 图上「持仓账户」设置能画的账户：没归档、不是回放账户（回放账户的持仓是回放时刻的，只在回放交易里画，这个设置管不到它）。
 * 设置窗的下拉与图上的持仓线（chart/position-lines）共用这一条，下拉里列的就是设置真正支持的。
 */
export const isPositionLineAccount = (account: Pick<Account, 'archivedAt' | 'source'>): boolean =>
  account.archivedAt === null && account.source !== 'replay'
