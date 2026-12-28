// SPDX-License-Identifier: AGPL-3.0-only
import type { Ledger, Order } from '@katanaview/ledger'
import type { ExecutionClient } from './client'

// 本机模拟盘强平了：盯着台账报出新的强平单，界面弹一条、响一声（一次到线连着平掉的几份仓位算一次）。

/** 一次到线会连着写几张强平单（全仓几份仓位依次平），等这么久再一起报。 */
const GATHER_MS = 300

/** 同一次强平：一个账户、几张强平单。 */
export type LiquidationNotice = { accountId: string; orders: Order[] }

/**
 * 只报在这里看着的时候新出现的；页面打开时台账里已有的不报，等台账首推到齐才开始认（服务换了一份库也重新认）。返回取消。
 */
export function watchLiquidations(
  ledger: Ledger,
  execution: Pick<ExecutionClient, 'store'>,
  onLiquidation: (notice: LiquidationNotice) => void,
): () => void {
  let told: Set<string> | null = null
  let gathered: Order[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    timer = null
    const byAccount = new Map<string, Order[]>()
    for (const order of gathered) byAccount.set(order.accountId, [...(byAccount.get(order.accountId) ?? []), order])
    gathered = []
    for (const [accountId, orders] of byAccount) onLiquidation({ accountId, orders })
  }
  const look = () => {
    if (!execution.store.state.ledgerSynced) {
      told = null
      return
    }
    const orders = (ledger.queryAll({ kind: 'orders' }) as Order[]).filter((order) => order.liquidation)
    if (told === null) {
      told = new Set(orders.map((order) => order.id))
      return
    }
    for (const order of orders) {
      if (told.has(order.id)) continue
      told.add(order.id)
      gathered.push(order)
      timer ??= setTimeout(flush, GATHER_MS)
    }
  }
  look()
  const watches = [ledger.store.subscribe(look), execution.store.subscribe(look)]
  return () => {
    if (timer !== null) clearTimeout(timer)
    for (const watch of watches) watch.unsubscribe()
  }
}
