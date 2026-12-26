// SPDX-License-Identifier: AGPL-3.0-only
// 实例的策略仓位与账户仓位对不对得上（NinjaTrader Strategies 页签的 Sync 与 Acct. position，NT8 帮助 2026-11-15 读）。
// 两边都来自引擎桥的同一帧：策略这边是计划的方向（strategies[].side：long、short、flat），账户这边是引擎持仓（positions[]：方向与数量）。
// 对不上的几种：策略说有仓（long / short）账户却没有或方向反；策略说空仓账户却有仓。数量只看有没有（引擎不报策略的计划数量，不猜）。
// 归属只按策略号等于实例号认（引擎里两者是同一个值，见 k-atana attach.py）。不按品种、也不按名字包含去猜：
// 同品种的两个实例会互相顶替，A1 会认到 A10。认不出来的是 unknown，不当作对得上。

import type { EngineInstance, EngineSnapshot } from '@katanaview/market/wire/engine'

export type SyncState = 'synced' | 'unsynced' | 'unknown'

export type InstanceSync = {
  instanceId: string
  state: SyncState
  /** 对不上的具体说法（品种、策略方向、账户方向）；对得上或不知道时没有。 */
  detail?: string
}

/** 这一行（策略、仓位、委托）是不是这个实例的。 */
export const belongsTo = (instance: Pick<EngineInstance, 'id'>, row: { strategyId: string }): boolean =>
  row.strategyId === instance.id

const held = (snapshot: EngineSnapshot, strategyId: string) =>
  snapshot.positions.filter(
    (item) => item.strategyId === strategyId && Number(item.quantity) > 0 && item.positionSide.toLowerCase() !== 'flat',
  )

/** 这个策略在这个品种上持有的方向；多空两边都有是 both，跟哪个计划方向都对不上。 */
const heldSide = (snapshot: EngineSnapshot, instrumentId: string, strategyId: string) => {
  const sides = new Set(
    held(snapshot, strategyId)
      .filter((item) => item.instrumentId === instrumentId)
      .map((item) => item.positionSide.toLowerCase()),
  )
  if (sides.size > 1) return 'both'
  const [side] = sides
  return side === 'long' || side === 'short' ? side : 'flat'
}

/** 一个实例的同步状态：没有关联到任何策略，或名下有仓的品种这一帧没有策略可对，是 unknown（不当作对得上）。 */
export function checkInstanceSync(snapshot: EngineSnapshot, instance: EngineInstance): InstanceSync {
  const strategies = snapshot.strategies.filter((strategy) => belongsTo(instance, strategy))
  if (strategies.length === 0) return { instanceId: instance.id, state: 'unknown' }
  for (const strategy of strategies) {
    const account = heldSide(snapshot, strategy.instrumentId, strategy.strategyId)
    if (strategy.side !== account)
      return {
        instanceId: instance.id,
        state: 'unsynced',
        detail: `${strategy.instrumentId}: strategy ${strategy.side}, account ${account}`,
      }
  }
  const planned = new Set(strategies.map((strategy) => strategy.instrumentId))
  const covered = held(snapshot, instance.id).every((item) => planned.has(item.instrumentId))
  return { instanceId: instance.id, state: covered ? 'synced' : 'unknown' }
}

export const checkSync = (snapshot: EngineSnapshot): InstanceSync[] =>
  snapshot.instances.map((instance) => checkInstanceSync(snapshot, instance))
