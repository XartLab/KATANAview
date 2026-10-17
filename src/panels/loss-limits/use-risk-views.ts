// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import type { AccountRiskView } from '../../execution'
import type { Account } from '../../ledger/types'
import { accountCode } from '../../portfolio/book-leaves'
import type { Prices } from '../../portfolio/money'
import { usePanelHost } from '../kit/host'
import { readAccounts, readPositions } from '../ledger-tables/ledger-view'
import { useLedgerRead, usePrices } from '../ledger-tables/use-ledger'

// 亏损限额面板读 Gateway 的钩子：未归档的账户、每个账户的风险视图、现在的系统时间（待生效的倒计时用）。
// 订阅 Gateway 的 version（限额、锁变了）和台账的 version（成交），每秒再读一次（价格与倒计时没有通知）。
// 回放账户的价格由场所给（回放到的最新价）；不经网关的账户（手工、导入）才用实时行情，把行情作为参数传进去。

export type RiskViews = {
  accounts: Account[]
  views: Map<string, AccountRiskView>
  now: number
  /** 实时行情的价（不经网关的账户用；回放账户的价由场所给）。 */
  prices: Prices
  /** 账户短码（A、B、…），和仓位簿同一套：按台账里账户的顺序（含已归档的）排。 */
  codes: Map<string, string>
}

export function useRiskViews(): RiskViews {
  const host = usePanelHost()
  const { execution, ledger } = host
  const version = useSelector(execution.store, (state) => state.version)
  const ledgerVersion = useSelector(ledger.store, (state) => state.version)
  const allAccounts = useLedgerRead(readAccounts)
  const positions = useLedgerRead(readPositions)
  const accounts = useMemo(() => allAccounts.filter((account) => account.archivedAt === null), [allAccounts])
  const prices = usePrices(useMemo(() => [...new Set(positions.map((row) => row.instrument))], [positions]))
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const views = useMemo(() => {
    const result = new Map<string, AccountRiskView>()
    for (const account of accounts) {
      const view = execution.risk.view(account.id)
      if (!view) continue
      // 不经网关的账户：回放场所没有它的价，改用实时行情
      result.set(account.id, view.enforced ? view : (execution.risk.view(account.id, prices) ?? view))
    }
    return result
    // version / ledgerVersion / now 是读的输入（读的是网关和台账这两个可变对象），所以放进依赖。
    // oxlint-disable-next-line react/exhaustive-deps
  }, [accounts, execution, prices, version, ledgerVersion, now])
  const codes = useMemo(
    () => new Map(allAccounts.map((account, index) => [account.id, accountCode(index)])),
    [allAccounts],
  )
  return { accounts, views, now, prices, codes }
}
