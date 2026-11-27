// SPDX-License-Identifier: AGPL-3.0-only
// 实例的策略仓位与账户仓位对不对得上（NinjaTrader Strategies 页签的 Sync 与 Acct. position，NT8 帮助 2026-11-15 读）。
// 两边都来自引擎桥的同一帧：策略这边是计划的方向（strategies[].side：long、short、flat），账户这边是引擎持仓（positions[]：方向与数量）。
// 对不上的几种：策略说有仓（long / short）账户却没有或方向反；策略说空仓账户却有仓。数量只看有没有（引擎不报策略的计划数量，不猜）。
// 实例与策略没有显式关联（桥帧里没有 instance_id，待 k-atana 补，待核对）：先按策略号里含实例号，再按品种在实例的 symbols 里；同一品种有两个实例时两个都会算到它头上。

import type { EngineInstance, EngineSnapshot, EngineStrategy } from '@katanaview/market/wire/engine'

export type SyncState = 'synced' | 'unsynced' | 'unknown'

export type InstanceSync = {
  instanceId: string
  state: SyncState
  /** 对不上的具体说法（品种、策略方向、账户方向）；对得上或不知道时没有。 */
  detail?: string
}

const belongs = (instance: EngineInstance, strategy: EngineStrategy): boolean =>
  strategy.strategyId.includes(instance.id) || instance.symbols.includes(strategy.instrumentId)

const heldSide = (snapshot: EngineSnapshot, instrumentId: string, strategyId: string): 'long' | 'short' | 'flat' => {
  const position = snapshot.positions.find(
    (item) => item.instrumentId === instrumentId && item.strategyId === strategyId,
  )
  if (!position || !(Number(position.quantity) > 0)) return 'flat'
  const side = position.positionSide.toLowerCase()
  return side === 'long' || side === 'short' ? side : 'flat'
}

/** 一个实例的同步状态：没有关联到任何策略时是 unknown（不当作对得上）。 */
export function checkInstanceSync(snapshot: EngineSnapshot, instance: EngineInstance): InstanceSync {
  const strategies = snapshot.strategies.filter((strategy) => belongs(instance, strategy))
  if (strategies.length === 0) return { instanceId: instance.id, state: 'unknown' }
  for (const strategy of strategies) {
    const held = heldSide(snapshot, strategy.instrumentId, strategy.strategyId)
    if (strategy.side !== held)
      return {
        instanceId: instance.id,
        state: 'unsynced',
        detail: `${strategy.instrumentId}: strategy ${strategy.side}, account ${held}`,
      }
  }
  return { instanceId: instance.id, state: 'synced' }
}

export const checkSync = (snapshot: EngineSnapshot): InstanceSync[] =>
  snapshot.instances.map((instance) => checkInstanceSync(snapshot, instance))
