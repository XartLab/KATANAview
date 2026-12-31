// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EngineSnapshot, EngineInstanceRecord } from '@katanaview/market/wire/engine'
import { t } from '@lingui/core/macro'
import { limitGapText, oldCodeNotice } from '../../connections/service/engine'
import { heldSize, heldUnits } from './held-size'
import type { EngineDirectory } from '../kit/engine-symbol'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { heldElsewhere, heldPositions } from './attention-model'
import {
  capFieldName,
  instanceNotes,
  noStopAllByDesign,
  noStopLines,
  sideName,
  unknownStateNote,
} from './run-center-model'
import { durationText } from './timeline/timeline-model'
import { runsLoose, type WatchRow } from './watch-model'

/**
 * 本实例名下持着仓的品种引擎是否都给了「为什么没挂」。都给了才省掉面板按订单看出来的那句；
 * 引擎的清单不保证盖住账户里的每个仓，有一个没列到就照旧提醒。
 */
export function noStopCoversHeld(snapshot: EngineSnapshot, instance: EngineInstance): boolean {
  const listed = new Set(instance.noStop?.map((item) => item.instrumentId))
  const held = heldPositions(snapshot, instance.id).filter(({ position }) => Number(position.quantity) !== 0)
  return held.length > 0 && held.every(({ position }) => listed.has(position.instrumentId))
}

/** 行上那一句提醒：text 是行里写的，full 是细节和悬停里的整句。 */
export type InstanceAlert = { key: string; text: string; full: string }

/** 这个实例眼下要人知道的事，要紧的在前。每条都写在行上，不藏进悬停；没有就是空的。 */
export function instanceAlerts(
  { row, ruler }: WatchRow,
  snapshot: EngineSnapshot,
  record: EngineInstanceRecord | undefined,
  now: number,
  directory?: EngineDirectory,
): InstanceAlert[] {
  const { instance } = row
  const instruments = heldUnits(snapshot)
  const alerts: InstanceAlert[] = []
  const add = (key: string, text: string, full = text) => alerts.push({ key, text, full })
  if (instance.closeUnfinished) add('close-unfinished', t`上次平仓没平完，请再点一次`)
  const missing = record?.limitsMissing ?? []
  const loose = runsLoose(instance, record)
  if (missing.length > 0 && (loose || instance.state === 'paused')) {
    const what = missing.map(limitGapText).join(t`；`)
    const text = loose ? t`限额没落实，还没停下` : t`限额没落实，已暂停`
    add('limits', text, t`${text}：${what}`)
  }
  const unknown = unknownStateNote(instance)
  if (unknown) add('unknown', t`不认识引擎报的「${instance.stateRaw ?? '—'}」，按不能开仓处理`, unknown)
  // 停了但引擎自己记的仓还在（不够一张单的零头、或直接点了停止）：停下不等于平完。
  if (instance.state === 'stopped' && instance.ownPositions?.length) {
    const what = instance.ownPositions
      .map(
        (p) =>
          `${instrumentCode(p.instrumentId)} ${sideName(p.side)} ${heldSize(instruments, p.instrumentId, p.quantity, directory).text}`,
      )
      .join(t`；`)
    add('left', t`已停止，仓位还在`, t`已停止，引擎报本实例名下还有仓位：${what}`)
  }
  if (instance.note) add('note', instance.note)
  if (instance.unconfirmedPositions) {
    const what = instance.unconfirmedPositions
      .map(
        (p) =>
          `${instrumentCode(p.instrumentId)} ${sideName(p.side)} ${heldSize(instruments, p.instrumentId, p.quantity, directory).text}`,
      )
      .join(t`；`)
    add('unconfirmed', t`有仓位归属未确认，不会自动平`, t`有仓位归属未确认，不会自动平：${what}`)
  }
  for (const item of instance.setupMissing ?? []) add(`setup:${item.code}`, item.message)
  const held = heldPositions(snapshot, instance.id).some(({ position }) => Number(position.quantity) !== 0)
  if (!held && heldElsewhere(snapshot, instance.id, instance.symbols)) add('elsewhere', t`有仓位，没记在本实例名下`)
  const { stop, stopMissing } = instanceNotes(snapshot, instance.id)
  const uncovered = noStopLines(instance)
  for (const line of uncovered.filter((item) => !item.byDesign)) add(`no-stop:${line.instrumentId}`, line.text)
  if (stop && stopMissing && !noStopCoversHeld(snapshot, instance)) add('stop', stop)
  // 引擎说了本来就不设的，下面那几行知会已经讲清，不再另报「这个策略没有止损」。
  if (
    !noStopAllByDesign(instance) &&
    snapshot.strategies.find((item) => item.strategyId === instance.id)?.placesStop === false
  )
    add('no-stop', t`这个策略没有止损`)
  // 有回撤线的，价格旧了、缺了写在「离停手」那一格（余量算不准），这里不再写一遍。
  if (ruler.staleFor !== null && ruler.blind.length === 0) {
    const age = durationText(ruler.staleFor)
    add('stale', t`价格 ${age}没更新`, t`价格 ${age}没更新，浮盈和回撤可能不准`)
  }
  for (const item of instance.limitsPending ?? []) {
    const name = capFieldName(item.field)
    const cooling = item.confirmableAt === null || now < item.confirmableAt
    add(`cap:${item.field}`, cooling ? t`${name} 放宽还在冷却` : t`${name} 放宽等你确认`)
  }
  if (row.outdated) add('old', t`跑的是旧版代码，重启引擎后换新版`, oldCodeNotice())
  // 知会的排在要人处理的后面。
  for (const line of uncovered.filter((item) => item.byDesign)) add(`no-stop-design:${line.instrumentId}`, line.text)
  return alerts
}
