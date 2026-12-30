// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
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

/** 连上就能下单的账户：本机模拟盘，或接了交易所、券商的；手工、导入、回放和引擎的账户不算。 */
const canConnect = (account: Account) =>
  !account.archivedAt &&
  (account.source === 'paper' ||
    (account.source !== 'replay' &&
      !!account.external &&
      !['replay', 'engine', 'bit'].includes(account.external.provider)))

export type ClickHold = { why: 'offline'; account: Account } | { why: 'choose' }

/**
 * 图上、盘口点一下就下单的地方先停住的原因：绝不自己换账户（模拟盘断了会落到实盘）。
 * 选过的账户断了就等它；没选过而第一个是实盘、又不止一个账户，先让人选。
 */
export const clickHold = (
  choices: readonly Account[],
  accounts: readonly Account[],
  picked: unknown,
): ClickHold | null => {
  if (choices.some((item) => item.id === picked)) return null
  const known = accounts.filter(canConnect)
  const waiting = known.find((item) => item.id === picked)
  if (waiting) return { why: 'offline', account: waiting }
  return choices[0]?.source === 'live' && known.length > 1 ? { why: 'choose' } : null
}

export const holdText = (hold: ClickHold): string =>
  hold.why === 'offline'
    ? t`账户「${hold.account.name}」已断开，等它连上或换一个账户`
    : t`有不止一个账户，先选好用哪个下单`

export const pickClickAccount = (
  choices: readonly Account[],
  accounts: readonly Account[],
  picked: unknown,
): Account | null => (clickHold(choices, accounts, picked) ? null : pickTradeAccount(choices, picked))
