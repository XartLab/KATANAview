// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import type { EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import { t } from '@lingui/core/macro'
import { oldCodeNotice } from '../../connections/service/engine'
import { heldElsewhere, heldPositions } from './attention-model'
import { capFieldName, instanceNotes, minutesUntil, quoteCurrencyOf, unknownStateNote } from './run-center-model'
import { durationText } from './timeline/timeline-model'
import { drawdownLines, lineOwner, type WatchRow } from './watch-model'

/** 行上那一句提醒：text 是行里写的，full 是细节和悬停里的整句。 */
export type InstanceAlert = { key: string; text: string; full: string }

/** 这个实例眼下要人知道的事，要紧的在前。每条都写在行上，不藏进悬停；没有就是空的。 */
export function instanceAlerts(
  { row, ruler, silentFor }: WatchRow,
  snapshot: EngineSnapshot,
  budget: EngineBudgetState | undefined,
  now: number,
): InstanceAlert[] {
  const { instance } = row
  const alerts: InstanceAlert[] = []
  const add = (key: string, text: string, full = text) => alerts.push({ key, text, full })
  if (silentFor !== null) add('silent', t`没回音：在等 ${silentFor}`)
  const unknown = unknownStateNote(instance)
  if (unknown) add('unknown', t`不认识引擎报的「${instance.stateRaw ?? '—'}」，按不能开仓处理`, unknown)
  if (instance.note) add('note', instance.note)
  for (const item of instance.setupMissing ?? []) add(`setup:${item.code}`, item.message)
  const held = heldPositions(snapshot, instance.id).some(({ position }) => Number(position.quantity) !== 0)
  if (!held && heldElsewhere(snapshot, instance.id, instance.symbols)) add('elsewhere', t`有仓位，没记在本实例名下`)
  const { stop, stopMissing } = instanceNotes(snapshot, instance.id)
  if (stop && stopMissing) add('stop', stop)
  if (snapshot.strategies.find((item) => item.strategyId === instance.id)?.placesStop === false)
    add('no-stop', t`这个策略没有止损`)
  if (ruler.staleFor !== null) {
    const age = durationText(ruler.staleFor)
    add('stale', t`价格 ${age}没更新`, t`价格 ${age}没更新，浮盈和回撤可能不准`)
  }
  if (budget && budget.unpriced.length > 0)
    add('unpriced', t`回撤暂时量不全：${budget.unpriced.join(' / ')} 还没有浮动盈亏`)
  if (ruler.state === 'line')
    for (const line of drawdownLines(instance, budget, quoteCurrencyOf(instance.symbols[0])))
      if (line.blind) add(`blind:${line.by}`, t`${lineOwner(line.by)}算不出：${line.text}`)
  if (budget?.pending)
    add(
      'pending',
      now < budget.pending.confirmableAt
        ? t`回撤线放宽待生效：${minutesUntil(budget.pending.confirmableAt, now)} 分钟后生效`
        : t`回撤线放宽冷却已到，等你确认`,
    )
  for (const item of instance.limitsPending ?? []) {
    const name = capFieldName(item.field)
    const cooling = item.confirmableAt === null || now < item.confirmableAt
    add(`cap:${item.field}`, cooling ? t`${name} 放宽还在冷却` : t`${name} 放宽等你确认`)
  }
  if (row.outdated) add('old', t`跑的是旧版代码，重启引擎后换新版`, oldCodeNotice())
  return alerts
}
