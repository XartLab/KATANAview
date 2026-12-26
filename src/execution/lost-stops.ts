// SPDX-License-Identifier: AGPL-3.0-only
import { RESTART_LOST, type Ledger, type Order, type PositionRow } from '@katanaview/ledger'

/** 服务重启时没接回、被撤掉的止损，而它保护的仓位还开着、也没有别的止损。 */
export type LostStop = { order: Order; position: PositionRow }

/** 从台账现算，不另存：补上止损或平掉仓位以后自然就没有了。 */
export function lostStops(ledger: Ledger): LostStop[] {
  const orders = ledger.queryAll({ kind: 'orders' }) as Order[]
  const positions = (ledger.query({ kind: 'positions' }) as PositionRow[]).filter((row) => Number(row.qty) !== 0)
  return positions.flatMap((position) => {
    const exitSide = Number(position.qty) > 0 ? 'sell' : 'buy'
    const stops = orders.filter(
      (order) =>
        order.accountId === position.accountId &&
        order.instrument === position.instrument &&
        order.type === 'stop' &&
        order.side === exitSide,
    )
    if (stops.some((order) => order.state === 'working' || order.state === 'partial')) return []
    // 仓位是撤掉以后才开的，跟那张止损无关
    const order = stops.find(
      (stop) =>
        stop.state === 'canceled' &&
        stop.comment.startsWith(RESTART_LOST) &&
        position.lots.some((lot) => lot.time <= (stop.endedAt ?? 0)),
    )
    return order ? [{ order, position }] : []
  })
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
