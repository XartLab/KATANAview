// SPDX-License-Identifier: AGPL-3.0-only
import { lotsToEnd, type AlertAction } from '@katanaview/alerts'
import type { Account, Ledger, PositionRow } from '@katanaview/ledger'
import type { AlertMirror } from '../../connections/service/alerts-mirror'
import type { ExecutionClient } from '../../execution/client'
import type { ActionResult } from '../../panels/kit/types'

// 持仓提醒（#3067）跟着台账停：批次卖完（FIFO 扣光）、账户删了，它的提醒停下并写明原因（endLots）。台账在页面里，告警簿在本机服务里，
// 所以由页面来对：台账读好了（ready）、交易账户的镜像首推到了（连着本机服务时）、告警镜像读到了，三样都齐才对，免得启动时台账还空着就把提醒全停了。
// 几个标签页各对各的：endLots 对已经标过的不再改，重复发也无害。卖出发生在页面关着的时候（模拟盘的委托在服务里成交），下次打开页面时停。

type Sources = {
  ledger: Pick<Ledger, 'query' | 'store'>
  execution: Pick<ExecutionClient, 'store'>
  mirror: Pick<AlertMirror, 'store'>
  act: (action: AlertAction) => Promise<ActionResult>
}

export function followLotReminders({ ledger, execution, mirror, act }: Sources): () => void {
  let running = false
  let again = false
  const check = () => {
    if (running) {
      again = true
      return
    }
    const { link, book } = mirror.store.state
    const syncing = execution.store.state.connected && !execution.store.state.ledgerSynced
    if (link !== 'online' || ledger.store.state.status !== 'ready' || syncing) return
    if (!book.alerts.some((alert) => alert.lot && !alert.lot.ended)) return
    const accounts = (ledger.query({ kind: 'accounts' }) as Account[]).map((account) => account.id)
    const lots = (ledger.query({ kind: 'positions' }) as PositionRow[]).flatMap((row) =>
      row.lots.map((lot) => ({ account: row.accountId, trade: lot.id })),
    )
    const ends = lotsToEnd(book.alerts, { accounts, lots })
    if (ends.length === 0) return
    running = true
    void act({ type: 'endLots', lots: ends }).finally(() => {
      running = false
      if (again) {
        again = false
        check()
      }
    })
  }
  const stops = [ledger.store.subscribe(check), execution.store.subscribe(check), mirror.store.subscribe(check)].map(
    (subscription) => () => subscription.unsubscribe(),
  )
  check()
  return () => {
    for (const stop of stops) stop()
  }
}
