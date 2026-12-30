// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'
import type { PanelHost } from '../host'

// 面板能拿来下单的账户（下单面板、盘口共用，#1700）：网关报了场所、账户通道连着；回放账户是这一段回放里没结束的那个，排在前面。
// 当前交易账户是个人偏好（prefs.tradeAccount，下单面板与盘口共用一个选择，#1702），不在可选里（断了、归档了）就退回第一个。

export const tradableAccounts = (host: Pick<PanelHost, 'execution'>, accounts: readonly Account[]): Account[] =>
  accounts
    .filter((item) => host.execution.tradable(item))
    .sort((a, b) => Number(b.source === 'replay') - Number(a.source === 'replay'))

export const pickTradeAccount = (choices: readonly Account[], picked: unknown): Account | null =>
  choices.find((item) => item.id === picked) ?? choices[0] ?? null

/** 选过的账户还在、只是暂时不能下单（通道断了）；选的是回放、已归档或已删的不算。 */
export const waitingAccount = (
  choices: readonly Account[],
  accounts: readonly Account[],
  picked: unknown,
): Account | null =>
  choices.some((item) => item.id === picked)
    ? null
    : (accounts.find((item) => item.id === picked && !item.archivedAt && item.source !== 'replay') ?? null)

/** 图上、盘口点一下就下单用的账户：选过的断了就等它，绝不自己换成别的账户（模拟断了会落到实盘）。 */
export const pickClickAccount = (
  choices: readonly Account[],
  accounts: readonly Account[],
  picked: unknown,
): Account | null => (waitingAccount(choices, accounts, picked) ? null : pickTradeAccount(choices, picked))
