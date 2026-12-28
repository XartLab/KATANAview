// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import { type Account, accountCode } from '@katanaview/ledger'
import type { AccountRiskView } from '../../execution/risk'
import { usePanelHost } from '../kit/host'
import { readAccounts } from './ledger-view'
import { useLedgerRead } from './use-ledger'

// 亏损限额面板读风控的钩子：未归档的账户、服务算好推来的风险视图、现在的系统时间（待生效的倒计时用）。
// 视图只有经网关的账户（回放、模拟、实盘）才有；手工、导入的账户服务里没有网关，也就没有限额（决策记录 0029 的 PR3 落地记录）。

export type RiskViews = {
  accounts: Account[]
  views: Map<string, AccountRiskView>
  now: number
  /** 账户短码（A、B、…），和仓位簿同一套：按台账里账户的顺序（含已归档的）排。 */
  codes: Map<string, string>
}

export function useRiskViews(accountId?: string): RiskViews {
  const host = usePanelHost()
  const { execution } = host
  const version = useSelector(execution.store, (state) => state.version)
  const allAccounts = useLedgerRead(readAccounts)
  const accounts = useMemo(
    () =>
      allAccounts.filter(
        (account) => account.archivedAt === null && (accountId === undefined || account.id === accountId),
      ),
    [allAccounts, accountId],
  )
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const views = useMemo(() => {
    const result = new Map<string, AccountRiskView>()
    for (const account of accounts) {
      const view = execution.risk.view(account.id)
      if (view) result.set(account.id, view)
    }
    return result
    // version 是读的输入（风控视图在客户端的 store 里），所以放进依赖。
    // oxlint-disable-next-line react/exhaustive-deps
  }, [accounts, execution, version])
  const codes = useMemo(
    () => new Map(allAccounts.map((account, index) => [account.id, accountCode(index)])),
    [allAccounts],
  )
  return { accounts, views, now, codes }
}
