// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import type { Account, AccountSnapshot } from '@katanaview/ledger'
import { useEffect, useMemo, useState } from 'react'
import { inboxClient, type InboxPage } from '../connections/inbox'
import { monitorClient, type MonitorView } from '../connections/monitor'
import type { ConsoleController } from '../workspace/store'
import { buildHandover, handoverAccounts, type Handover } from './handover-model'
import { usePendingItems } from './use-pending-items'

// 交班的数据（#2353）：只读已有的几处，不新开数据源。待确认与账户快照在页面里（同步读）；收件箱未读、监控的策略实例在本机服务里，
// 连上以后读一次，开屏页还停着就每 3 秒再读（清单别过时）。

/**
 * 服务连上以后，最多等这么久让收件箱与监控答回来；到了就用手上有的数定去向（没答回来的算「没有」）。
 * 起步值 600 毫秒：规格 #2353 给的体验值，待测量（回环请求一般几毫秒，这条只防请求挂住把开屏页卡死）。
 */
export const HANDOVER_BUDGET_MS = 600
const REFRESH_MS = 3000

type Remote = { inbox: InboxPage | null; instances: MonitorView['instances'] | null; loaded: boolean }

export function useHandover(
  controller: ConsoleController,
  connected: boolean,
  now: number,
): { handover: Handover; ready: boolean } {
  const items = usePendingItems(controller)
  const ledgerVersion = useSelector(controller.ledger.store, (state) => state.version)
  const [remote, setRemote] = useState<Remote>({ inbox: null, instances: null, loaded: false })
  const [budgetUp, setBudgetUp] = useState(false)

  useEffect(() => {
    if (!connected) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const budget = setTimeout(() => setBudgetUp(true), HANDOVER_BUDGET_MS)
    const pull = async () => {
      const [inbox, monitor] = await Promise.all([inboxClient.list({ limit: 50 }), monitorClient.view()])
      if (stopped) return
      setRemote({ inbox, instances: monitor?.instances ?? null, loaded: true })
      timer = setTimeout(() => void pull(), REFRESH_MS)
    }
    void pull()
    return () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(budget)
    }
  }, [connected])

  const accounts = useMemo(() => {
    // 版本是读的输入（台账是可变的 store）。
    void ledgerVersion
    const list = controller.ledger.queryAll({ kind: 'accounts' }) as Account[]
    const snapshots = controller.ledger.queryAll({ kind: 'accountSnapshots' }) as AccountSnapshot[]
    return handoverAccounts(list, snapshots, now)
  }, [controller, ledgerVersion, now])

  const handover = useMemo(
    () =>
      buildHandover({
        pending: items.filter((item) => item.state === 'pending'),
        inbox: remote.inbox,
        instances: remote.instances,
        accounts,
      }),
    [items, remote, accounts],
  )
  return { handover, ready: remote.loaded || budgetUp }
}
