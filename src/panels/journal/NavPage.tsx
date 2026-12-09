// SPDX-License-Identifier: AGPL-3.0-only
import type { Account, Trade } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { AccountNav } from './AccountNav'
import { navAccounts, pickNavAccount } from './nav-page-model'

// 交易日志的「净值」页（#2728，TSP P09 / P10）：模拟盘账户（也能看回放交易账户）的每日定版净值对基准与 FIFO 回合。
// 跟回放交易概览用同一块「净值对基准」与同一张回合表（ledger-tables 共用）；这里多的是：选账户、多品种（账户做过的全部品种各取日 K）、
// 模拟盘的成交带记账时刻（收盘后补记的成交记冲正，定版值不改）。看哪个账户存面板设置 navAccount，改动走 ctx.dispatch。
// 不跟交易日志的时段、品种过滤走：净值是整个账户从起点到现在的一条线，截一段就不是净值了。

export function NavPage({
  ctx,
  accounts,
  trades,
  now,
  filteredAccount,
}: {
  ctx: PanelContext
  accounts: readonly Account[]
  trades: readonly Trade[]
  now: number
  filteredAccount: string
}) {
  const { t } = useLingui()
  const candidates = useMemo(() => navAccounts(accounts), [accounts])
  const account = pickNavAccount(candidates, ctx.settings.navAccount, filteredAccount)
  if (!account)
    return (
      <PanelState title={t`没有能算净值的账户`}>
        <p>{t`净值 = 当日权益 ÷ 初始资金，要有初始资金：在「连接」里开一个模拟盘账户，或开始一次设了初始资金的回放交易。`}</p>
      </PanelState>
    )
  return (
    <AccountNav
      key={account.id}
      ctx={ctx}
      account={account}
      candidates={candidates}
      trades={trades.filter((trade) => trade.accountId === account.id)}
      now={now}
    />
  )
}
