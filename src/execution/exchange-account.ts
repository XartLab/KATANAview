// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'

// 经执行网关下单的加密交易所。平仓要带上人看到的那几份、现货平仓先问卖多少、断线后台账可能落后，这几家都一样。
// 加一家交易所时在这里加一个 id（docs/architecture/adding-an-exchange.md）。
const EXCHANGES: ReadonlySet<string> = new Set(['okx', 'binance'])

export const isExchangeAccount = (account: Pick<Account, 'external'> | undefined): boolean =>
  account?.external != null && EXCHANGES.has(account.external.provider)
