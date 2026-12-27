// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineOrder, EnginePosition, EngineSnapshot } from '@katanaview/market/wire/engine'
import { isWorking, subtract } from './run-center-model'

/** 停下一个实例（不给 id：停下整台引擎）以后还留着什么。只照快照里有的东西列。 */
export type Leftovers = {
  positions: EnginePosition[]
  orders: EngineOrder[]
  /** 同品种上记在别人名下的仓位（手工仓、对账仓、别的实例）：只给人看。 */
  others: EnginePosition[]
}

const isOpen = (position: EnginePosition) => Number(position.quantity) !== 0

export function leftovers(snapshot: EngineSnapshot, instanceId?: string): Leftovers {
  const open = snapshot.positions.filter(isOpen)
  const working = snapshot.orders.filter(isWorking)
  if (instanceId === undefined) return { positions: open, orders: working, others: [] }
  const positions = open.filter((position) => position.strategyId === instanceId)
  const orders = working.filter((order) => order.strategyId === instanceId)
  const symbols = new Set([
    ...(snapshot.instances.find((item) => item.id === instanceId)?.symbols ?? []),
    ...positions.map((position) => position.instrumentId),
  ])
  const others = open.filter((position) => position.strategyId !== instanceId && symbols.has(position.instrumentId))
  return { positions, orders, others }
}

const ATTENDING = new Set(['running', 'paused', 'entries_stopped', 'needs_setup'])

/** 这张单是不是这个仓位的止损：同一实例、同一品种、反方向的止损类挂单。 */
const protects = (order: EngineOrder, position: EnginePosition) =>
  order.strategyId === position.strategyId &&
  order.instrumentId === position.instrumentId &&
  order.orderSide === (position.positionSide === 'SHORT' ? 'BUY' : 'SELL') &&
  (order.role === 'stop' || /STOP/.test(order.orderType))

/** 仓位里没有止损单盖住的数量；'0' 之下或等于 0 表示盖住了。 */
export function uncovered(position: EnginePosition, orders: readonly EngineOrder[]): string {
  return orders
    .filter((order) => protects(order, position))
    .reduce((left, order) => subtract(left, subtract(order.quantity, order.filledQty)), position.quantity)
}

/** 没有在跑的实例管着的仓位、它们的挂单，以及没撤掉的入场单。旧引擎不报实例时无从判断，返回空。 */
export function unattended(snapshot: EngineSnapshot): Pick<Leftovers, 'positions' | 'orders'> {
  if (snapshot.instances.length === 0 && snapshot.strategies.length > 0) return { positions: [], orders: [] }
  const attended = new Set(snapshot.instances.filter((item) => ATTENDING.has(item.state)).map((item) => item.id))
  const positions = snapshot.positions.filter((position) => isOpen(position) && !attended.has(position.strategyId))
  const symbols = new Set(positions.map((position) => position.instrumentId))
  const orders = snapshot.orders.filter(
    (order) =>
      isWorking(order) &&
      !attended.has(order.strategyId) &&
      (order.role === 'entry' || symbols.has(order.instrumentId)),
  )
  return { positions, orders }
}
