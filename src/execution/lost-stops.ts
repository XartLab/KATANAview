// SPDX-License-Identifier: AGPL-3.0-only
import { guardedQty, RESTART_LOST, type Ledger, type Order, type PositionRow } from '@katanaview/ledger'

/**
 * 没了的止损，而它保护的仓位还开着、也没有别的止损（挂不回的那种：剩下的止损盖不住整个仓位）。restart：服务重启时没接回、被撤掉；
 * close：现货平仓先撤了止损，没卖掉，再挂回时又被交易所拒了；
 * profit：同上，没能挂回的是止盈（一份币只冻结得住一张单，先给了止损）。
 */
export type LostStop = { order: Order; position: PositionRow; cause: 'restart' | 'close' | 'profit' }

const isLive = (order: Order) => order.state === 'working' || order.state === 'partial'
const isStop = (order: Order) => order.type === 'stop' || order.type === 'stop_limit'

const causeOf = (order: Order): LostStop['cause'] | null => {
  if (order.state === 'canceled' && order.comment.startsWith(RESTART_LOST)) return 'restart'
  if (order.state !== 'rejected' || !order.freed || !order.parentId) return null
  return isStop(order) ? 'close' : 'profit'
}

/** 从台账现算，不另存：补上止损或平掉仓位以后自然就没有了。 */
export function lostStops(ledger: Ledger): LostStop[] {
  const orders = ledger.queryAll({ kind: 'orders' }) as Order[]
  const positions = (ledger.query({ kind: 'positions' }) as PositionRow[]).filter((row) => Number(row.qty) !== 0)
  /** 后来自己补了一张限价出场单，就不用再提醒止盈。 */
  const hasProfit = (position: PositionRow, side: string) =>
    orders.some(
      (order) =>
        isLive(order) &&
        order.type === 'limit' &&
        order.side === side &&
        order.accountId === position.accountId &&
        order.instrument === position.instrument,
    )
  return positions.flatMap((position) => {
    const exitSide = Number(position.qty) > 0 ? 'sell' : 'buy'
    const stops = orders.filter(
      (order) =>
        order.accountId === position.accountId &&
        order.instrument === position.instrument &&
        (isStop(order) || causeOf(order) === 'profit') &&
        order.side === exitSide,
    )
    const live = stops.filter((order) => isStop(order) && isLive(order))
    const parentOf = (order: Order) => orders.find((item) => item.id === order.parentId)
    const covered = live.reduce((sum, order) => sum + Number(guardedQty(order, parentOf(order))), 0)
    const whole = covered >= Math.abs(Number(position.qty)) * (1 - 1e-9)
    // 仓位是撤掉以后才开的，跟那张止损无关
    return stops
      .filter((stop) => position.lots.some((lot) => lot.time <= (stop.endedAt ?? 0)))
      .flatMap((order) => {
        const cause = causeOf(order)
        // 平仓前先撤的几张止损可能只挂回了一部分：剩下的止损盖不住整个仓位就要提醒
        const safe = cause === 'close' ? whole : cause === 'profit' ? hasProfit(position, exitSide) : live.length > 0
        return cause === null || safe ? [] : [{ order, position, cause }]
      })
      .sort((a, b) => Number(a.cause === 'profit') - Number(b.cause === 'profit')) // 止损的事先说
      .slice(0, 1)
  })
}

/** 仓位已经没了、交易所那边却没撤掉的止盈止损（网关把原因记在单上）。留着的话到价会开出新仓位。 */
export const stuckStops = (ledger: Ledger): Order[] =>
  (ledger.queryAll({ kind: 'orders' }) as Order[]).filter((order) => isLive(order) && order.cancelFailed)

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
