// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import type { Account, AccountSnapshot, Cashflow } from '@katanaview/ledger'
import { useEffect, useMemo, useState } from 'react'
import { inboxClient, type InboxPage } from '../../connections/agent/inbox'
import { settleOutages } from '../../connections/agent/inbox-outages'
import { monitorClient, type MonitorView } from '../../connections/service/monitor'
import type { ConsoleController } from '../../workspace/store'
import { latestCheck, checkNeedsLook, checkVerdict } from '../../panels/accounts/fill-check'
import {
  buildHandover,
  handoverAccounts,
  HANDOVER_BUDGET_MS,
  toReading,
  type Reading,
  type Slot,
} from './handover-model'
import { usePendingItems } from './use-pending-items'

// 交班的数据（#2353）：只读已有的几处，不新开数据源。待确认在页面里（同步读，台账还没加载好时算没读到）、账户快照在台账里；
// 收件箱未读、监控的策略实例在本机服务里，连上以后读一次，开屏页还停着就每 REFRESH_MS 再读（清单别过时）。
// 每一类各自记「读到了 / 读失败 / 还在等」，超过预算还在等的算「读不到」；读不回来不等于没事（审查 #2359，判定在 gate-model.ts）。

/**
 * 交班页停着时重新读收件箱与监控的间隔。起步值 3 秒：对照收件箱面板闲时 1.5 秒（CHAT_IDLE_MS）、监控面板 1 秒，
 * 这一页只是人在看清单的那一会儿，读得比面板松一半；没有实测，量法与结论见 #2360。
 */
export const REFRESH_MS = 3000

export function useHandover(controller: ConsoleController, connected: boolean, now: number, includeChecks = false) {
  const items = usePendingItems(controller)
  const ledgerVersion = useSelector(controller.ledger.store, (state) => state.version)
  const ledgerStatus = useSelector(controller.ledger.store, (state) => state.status)
  const [inbox, setInbox] = useState<Slot<InboxPage>>({ status: 'loading' })
  const [instances, setInstances] = useState<Slot<MonitorView['instances']>>({ status: 'loading' })
  const [events, setEvents] = useState<MonitorView['events']>([])
  const [budgetUp, setBudgetUp] = useState(false)

  const [wasConnected, setWasConnected] = useState(connected)
  if (connected !== wasConnected) {
    setWasConnected(connected)
    setInbox({ status: 'loading' })
    setInstances({ status: 'loading' })
    setEvents([])
    setBudgetUp(false)
  }

  useEffect(() => {
    if (!connected) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const budget = setTimeout(() => setBudgetUp(true), HANDOVER_BUDGET_MS)
    // 两个接口各读各的：一个慢，不拖着另一个的结果。读不到（null）是失败，不是「没有」。
    const pull = () => {
      void inboxClient.list({ limit: 50 }).then((page) => {
        if (!stopped) setInbox(page ? { status: 'ok', value: settleOutages(page) } : { status: 'failed' })
      })
      // 服务说它没有监控（404）是「没有策略实例」，读到了空；读不到才是失败（monitor.ts 的 viewOrAbsent）。
      void monitorClient.viewOrAbsent().then((view) => {
        if (stopped) return
        if (includeChecks) setEvents(view && view !== 'absent' ? view.events : [])
        if (view === 'absent') setInstances({ status: 'ok', value: [] })
        else setInstances(view ? { status: 'ok', value: view.instances } : { status: 'failed' })
      })
      timer = setTimeout(pull, REFRESH_MS)
    }
    pull()
    return () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(budget)
    }
  }, [connected, includeChecks])

  const { accounts, checks } = useMemo(() => {
    // 版本是读的输入（台账是可变的 store）。
    // oxlint-disable-next-line typescript/no-meaningless-void-operator -- 声明对版本号的依赖，不是丢返回值
    void ledgerVersion
    const list = controller.ledger.queryAll({ kind: 'accounts' }) as Account[]
    const snapshots = controller.ledger.queryAll({ kind: 'accountSnapshots' }) as AccountSnapshot[]
    const cashflows = controller.ledger.queryAll({ kind: 'cashflows' }) as Cashflow[]
    const checks = includeChecks
      ? list.flatMap((account) => {
          if (account.archivedAt !== null) return []
          const run = latestCheck(controller.ledger, account.id)
          return run && checkNeedsLook(run) ? [{ id: account.id, text: account.name, detail: checkVerdict(run) }] : []
        })
      : undefined
    return { accounts: handoverAccounts(list, snapshots, now, cashflows), checks }
  }, [controller, ledgerVersion, now, includeChecks])

  const pendingSlot: Slot<typeof items> =
    ledgerStatus === 'loading'
      ? { status: 'loading' }
      : ledgerStatus === 'unavailable' || ledgerStatus === 'locked'
        ? { status: 'failed' }
        : { status: 'ok', value: items }

  const pending = toReading(pendingSlot, budgetUp)
  const inboxReading = toReading(inbox, budgetUp)
  const instancesReading = toReading(instances, budgetUp)
  const ready = pending !== null && inboxReading !== null && instancesReading !== null

  // 还在等的一类（没超预算）先按「没读到」算：ready 为 false 时开屏页不看清单，只是类型上要有值。
  const waiting: Reading<never> = { state: 'late' }
  const handover = buildHandover({
    pending:
      pending?.state === 'ok'
        ? { state: 'ok', value: pending.value.filter((item) => item.state === 'pending') }
        : (pending ?? waiting),
    inbox: inboxReading?.state === 'ok' ? { state: 'ok', value: inboxReading.value } : (inboxReading ?? waiting),
    instances:
      instancesReading?.state === 'ok' ? { state: 'ok', value: instancesReading.value } : (instancesReading ?? waiting),
    accounts,
    checks,
    today: includeChecks,
  })
  return { handover, ready, events, instances: instances.status === 'ok' ? instances.value : [] }
}
