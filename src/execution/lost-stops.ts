// SPDX-License-Identifier: AGPL-3.0-only
import { guardedQty, RESTART_LOST, type Ledger, type Order, type PositionRow } from '@katanaview/ledger'
import type { ExecutionClient, TradingState } from './client'

/**
 * 没了的止损，而它保护的仓位还开着、也没有别的单盖住。restart：服务重启时没接回、被撤掉；
 * close：现货平仓先撤了止盈止损，没卖掉，又没能挂回（挂回时被交易所拒了，或者交易所没有确认原单是怎么没的、不敢挂）。
 * order 是原来的那张（restart、挂回被拒）或者那张平仓单；why 是原因。
 */
export type LostStop = { order: Order; position: PositionRow; cause: 'restart' | 'close'; why: string }

const isLive = (order: Order) => order.state === 'working' || order.state === 'partial'
const isStop = (order: Order) => order.type === 'stop' || order.type === 'stop_limit'

function lossOf(order: Order): Pick<LostStop, 'cause' | 'why'> | null {
  if (isLive(order)) return null
  if (order.lostStop) return { cause: 'close', why: order.lostStop }
  if (order.type === 'market') return null
  if (order.state === 'canceled' && isStop(order) && order.comment.startsWith(RESTART_LOST))
    return { cause: 'restart', why: order.comment }
  return order.state === 'rejected' && order.freed ? { cause: 'close', why: order.comment } : null
}

/** 从台账现算，不另存：补上止损或平掉仓位以后自然就没有了。 */
export function lostStops(ledger: Ledger): LostStop[] {
  const all = ledger.queryAll({ kind: 'orders' }) as Order[]
  const positions = (ledger.query({ kind: 'positions' }) as PositionRow[]).filter((row) => Number(row.qty) !== 0)
  return positions.flatMap((position) => {
    const exitSide = Number(position.qty) > 0 ? 'sell' : 'buy'
    const exits = all.filter(
      (order) =>
        order.accountId === position.accountId && order.instrument === position.instrument && order.side === exitSide,
    )
    // 仓位是撤掉以后才开的，跟那张止损无关
    const lost = exits.flatMap((order) => {
      const loss = lossOf(order)
      return loss && position.lots.some((lot) => lot.time <= (order.endedAt ?? 0)) ? [{ order, position, ...loss }] : []
    })
    const live = exits.filter((order) => isLive(order) && order.type !== 'market')
    /** 剩下的单盖不盖得住整个仓位（撤的几项可能只挂回了一部分）；二选一的一对只算一份。 */
    const covers = (orders: readonly Order[]) => {
      const covered = new Map<string, number>()
      for (const order of orders) {
        const pair = order.exchangeOrderId?.startsWith('bracket:') ? order.exchangeOrderId : order.id
        const parent = all.find((item) => item.id === order.parentId)
        covered.set(pair, Math.max(covered.get(pair) ?? 0, Number(guardedQty(order, parent))))
      }
      const total = [...covered.values()].reduce((sum, qty) => sum + qty, 0)
      return total >= Math.abs(Number(position.qty)) * (1 - 1e-9)
    }
    return lost
      .filter(({ order, cause }) =>
        cause === 'restart'
          ? !live.some(isStop)
          : // 平仓以前就挂着的，交易所没说清还在不在：不算数，只认之后挂上的
            !covers(order.lostStop ? live.filter((item) => item.createdAt > order.createdAt) : live),
      )
      .slice(0, 1)
  })
}

/** 仓位已经没了、交易所那边却没撤掉的止盈止损（网关把原因记在单上）。留着的话到价会开出新仓位。 */
export const stuckStops = (ledger: Ledger): Order[] => {
  const stuck = (ledger.queryAll({ kind: 'orders' }) as Order[]).filter((order) => isLive(order) && order.cancelFailed)
  if (stuck.length === 0) return stuck
  const open = (ledger.query({ kind: 'positions' }) as PositionRow[]).filter((row) => Number(row.qty) !== 0)
  // 后来又开了仓：它重新护着（或者挂着）新的仓位，不再是残留
  return stuck.filter(
    (order) => !open.some((row) => row.accountId === order.accountId && row.instrument === order.instrument),
  )
}

/** 盯着台账，每张撤不掉的报一次。返回取消。 */
export function watchStuckStops(ledger: Ledger, onStuck: (order: Order) => void): () => void {
  const told = new Set<string>()
  const look = () => {
    for (const order of stuckStops(ledger)) {
      if (told.has(order.id)) continue
      told.add(order.id)
      onStuck(order)
    }
  }
  look()
  const watch = ledger.store.subscribe(look)
  return () => watch.unsubscribe()
}

/** 盯着台账，每张丢掉的止损报一次（页面重新打开会再报，直到补上）。返回取消。 */
export function watchLostStops(ledger: Ledger, onLost: (lost: LostStop) => void): () => void {
  const told = new Set<string>()
  const look = () => {
    for (const lost of lostStops(ledger)) {
      if (told.has(lost.order.id)) continue
      told.add(lost.order.id)
      onLost(lost)
    }
  }
  look()
  const watch = ledger.store.subscribe(look)
  return () => watch.unsubscribe()
}

export type UnsentStop = TradingState['unsentStops'][number]

/** 盯着服务报来的「该发没发出去」的止盈止损：新出现的报一次（onUnsent 返回提示的 id），发出去了就拿那个 id 收提示。返回取消。 */
export function watchUnsentStops(
  execution: Pick<ExecutionClient, 'store'>,
  onUnsent: (stop: UnsentStop) => string,
  onSent: (toast: string) => void,
): () => void {
  const shown = new Map<string, string>()
  const look = () => {
    const { unsentStops } = execution.store.state
    for (const stop of unsentStops) if (!shown.has(stop.orderId)) shown.set(stop.orderId, onUnsent(stop))
    for (const [orderId, toast] of shown) {
      if (unsentStops.some((stop) => stop.orderId === orderId)) continue
      shown.delete(orderId)
      onSent(toast)
    }
  }
  look()
  const watch = execution.store.subscribe(look)
  return () => watch.unsubscribe()
}
