// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import type { EngineOrderRejectRecord } from '@katanaview/market/wire/engine-orders'
import type { EnginePosition, EngineSnapshot } from '@katanaview/market/wire/engine'
import { t } from '@lingui/core/macro'
import { formatTime } from '../../time/format'
import {
  effectiveState,
  interventionActionName,
  interventionSourceName,
  orderCheckName,
  recentInterventions,
} from './run-center-model'

// 运行中心实例列表顶上的「要处理」与实例行里的持仓。只摆引擎和服务已经给出的事实，
// 前端不另算盈亏、仓位（累计、账户合计由引擎给，见 2233admin/k-atana#3744）。

/** 按键分组，组内保持原顺序（应用的 lib 目标还没有 Map.groupBy）。 */
function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

/** 引擎说行情没到或不能开新仓时的一句话；没什么可说返回 null。 */
function dataText(strategy: EngineSnapshot['strategies'][number]): string | null {
  const id = strategy.strategyId
  const blocked = strategy.canOpen === false
  const late = (strategy.dataFeeds ?? []).filter((feed) => !feed.ok)
  if (late.length === 0) {
    if (!blocked) return null
    const reason = strategy.blockedReason ?? t`引擎没说原因`
    return t`${id} 现在不会开新仓：${reason}；止损和减仓照常`
  }
  const feed = late.find((item) => item.lastReceivedMs === null) ?? late[0]
  const what = feedName(feed.waitingFor)
  const fact =
    feed.lastReceivedMs === null
      ? t`${id} 还没收到行情（${what}）`
      : t`${id} 行情断了（${what}，最后一次 ${formatTime(feed.lastReceivedMs)}）`
  return blocked ? t`${fact}，不会开新仓；止损和减仓照常` : fact
}

function feedName(waitingFor: string): string {
  const at = waitingFor.indexOf(':')
  const kind = waitingFor.slice(0, at)
  const target = waitingFor.slice(at + 1)
  if (kind === 'bar') return t`K 线 ${target}`
  if (kind === 'funding') return t`资金费 ${target}`
  return waitingFor
}

export interface AttentionItem {
  key: string
  text: string
  /** 事情发生的时刻；引擎没给就是 null（状态类的事实是眼下的，不带时刻）。 */
  at: number | null
  /** 能定位到的实例；实例列表里没有这个实例时是 null，不给「查看」。 */
  instanceId: string | null
}

/** 一件事一行；同一实例的多次拒单、同一动作的多次失败并成一行，写次数和最近一次。 */
export function attentionItems(
  snapshot: EngineSnapshot,
  budgets: Record<string, EngineBudgetState>,
  rejects: readonly EngineOrderRejectRecord[],
): AttentionItem[] {
  const known = new Set(snapshot.instances.map((item) => item.id))
  const locate = (id: string) => (known.has(id) ? id : null)
  const items: AttentionItem[] = []

  const { halted } = snapshot.engine
  if (halted) items.push({ key: 'halted', text: t`引擎停住了：${halted}`, at: null, instanceId: null })

  const gate = snapshot.engine.drawdownGate
  if (gate?.status === 'stopped' || gate?.status === 'warn') {
    const what = gate.status === 'stopped' ? t`账户回撤到停止线，已停止加仓；减仓和止损照常` : t`账户回撤到警戒线`
    const pct = gate.drawdownPct
    items.push({
      key: 'drawdown',
      text: pct === null ? what : t`${what}（当前回撤 ${pct}%）`,
      at: gate.at,
      instanceId: null,
    })
  }

  for (const instance of snapshot.instances) {
    const id = instance.id
    const state = effectiveState(instance, budgets[id])
    if (state === 'error') items.push({ key: `state:${id}`, text: t`${id} 出错了`, at: null, instanceId: id })
    if (state === 'risk_paused')
      items.push({ key: `state:${id}`, text: t`${id} 回撤到线，已暂停`, at: null, instanceId: id })
  }

  snapshot.strategies.forEach((strategy, index) => {
    const count = strategy.errors.length
    if (count === 0) return
    const id = strategy.strategyId
    const message = strategy.errors[count - 1]
    items.push({
      key: `plan:${index}`,
      text: t`${id} 的计划报错 ${count} 条：${message}`,
      at: null,
      instanceId: locate(id),
    })
  })

  const trading = snapshot.strategies.filter(
    (strategy) => snapshot.instances.find((item) => item.id === strategy.strategyId)?.state !== 'stopped',
  )
  // 旧引擎不带这几个字段：不能当成行情正常。整台引擎一行。
  if (trading.some((strategy) => strategy.dataFeeds === undefined && strategy.canOpen === undefined))
    items.push({ key: 'data-unreported', text: t`引擎没有报告行情状态，请更新引擎`, at: null, instanceId: null })

  trading.forEach((strategy, index) => {
    const id = strategy.strategyId
    const text = dataText(strategy)
    if (text) items.push({ key: `data:${index}`, text, at: null, instanceId: locate(id) })
  })

  // 服务给的拒单新的在前，每个实例第一次见到的就是最近一笔。
  for (const [id, mine] of groupBy(rejects, (reject) => reject.instance)) {
    const count = mine.length
    const check = orderCheckName(mine[0].check)
    const reason = mine[0].reason
    items.push({
      key: `reject:${id}`,
      text: t`${id} 有 ${count} 笔下单被网关拒，最近拦在${check}：${reason}`,
      at: mine[0].at,
      instanceId: locate(id),
    })
  }

  const failed = (recentInterventions(snapshot) ?? []).filter((row) => row.outcome === 'failed')
  // 干预记录不带实例名，定位不到；它的 reason 是人填的理由，不是失败原因，不写进这一行。
  for (const [key, mine] of groupBy(failed, (row) => `${row.action}:${row.source}`)) {
    const count = mine.length
    const action = interventionActionName(mine[0].action)
    const source = interventionSourceName(mine[0].source)
    items.push({
      key: `intervention:${key}`,
      text: t`${source}发的「${action}」失败 ${count} 次，见干预记录`,
      at: mine[0].recordedAt,
      instanceId: null,
    })
  }

  return items
}

export interface HeldPosition {
  position: EnginePosition
  /** 引擎的浮动盈亏按品种取（k-atana snapshot.py）：同品种有多条持仓时是品种合计，不能算成这一条的。 */
  sharedInstrument: boolean
}

export function heldPositions(snapshot: EngineSnapshot, instanceId: string): HeldPosition[] {
  const perInstrument = groupBy(snapshot.positions, (position) => position.instrumentId)
  return snapshot.positions
    .filter((position) => position.strategyId === instanceId)
    .map((position) => ({ position, sharedInstrument: perInstrument.get(position.instrumentId)!.length > 1 }))
}

/** 实例的品种上有不在它名下的持仓（重启对账接回来的记在 EXTERNAL 名下）：它名下没有时不能写「空仓」。 */
export function heldElsewhere(snapshot: EngineSnapshot, instanceId: string, symbols: readonly string[]): boolean {
  return snapshot.positions.some(
    (position) => position.strategyId !== instanceId && symbols.includes(position.instrumentId),
  )
}
