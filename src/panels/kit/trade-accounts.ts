// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'
import type { PanelHost } from './host'

// 面板能拿来下单的账户（下单面板、盘口共用，#1700）：网关报了场所、账户通道连着；回放账户是这一段回放里没结束的那个，排在前面。
// 面板设置里的 account 记着上次选的账户号，不在可选里（断了、归档了）就退回第一个。

export const tradableAccounts = (host: PanelHost, accounts: readonly Account[]): Account[] =>
  accounts
    .filter((item) => host.execution.tradable(item))
    .sort((a, b) => Number(b.source === 'replay') - Number(a.source === 'replay'))

export const pickTradeAccount = (choices: readonly Account[], picked: unknown): Account | null =>
  choices.find((item) => item.id === picked) ?? choices[0] ?? null
