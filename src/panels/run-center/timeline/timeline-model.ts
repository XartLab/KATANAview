// SPDX-License-Identifier: AGPL-3.0-only
import { zoneOffsetMs } from '@katanaview/chart'
import {
  blockKind,
  segmentsOf,
  type BlockKind,
  type EngineHistory,
  type HistoryInstance,
  type HistoryLeg,
  type HistoryReading,
  type HistorySegment,
} from '@katanaview/market/wire/engine-history'
import { t } from '@lingui/core/macro'
import type { DisplayZone } from '../../../time/zone'
import { instanceStateName } from '../run-center-model'

/** size：同品种在这段时间里最大仓位的几分之几，空头为负；拿着几个品种时是 null（大小不能相加）。 */
export type Holding = { since: number; until: number; legs: HistoryLeg[]; size: number | null }
export type Band = { id: string; history: HistoryInstance | undefined; segments: HistorySegment[]; holdings: Holding[] }

export type Summary = {
  /** 有记录的毫秒数（各实例相加）。 */
  known: number
  unknown: number
  /** 能开仓的毫秒数，占比拿 told 当分母；引擎没说过是 null。 */
  canOpen: number | null
  /** 有记录、引擎也说了能不能开仓的毫秒数。 */
  told: number
  /** 在跑但被拦着的，按类；拦得久的在前。 */
  blocks: { kind: BlockKind; ms: number; count: number }[]
}

const isKnown = (reading: HistoryReading) => typeof reading === 'object'

/** 每个实例一条带：眼下有的照原来的次序，已经不在的接在后面。 */
export function bandsOf(history: EngineHistory | null, live: readonly string[], from: number, to: number): Band[] {
  const past = (history?.instances ?? []).map((row) => row.id).filter((id) => !live.includes(id))
  return [...live, ...past].map((id) => {
    const row = history?.instances.find((item) => item.id === id)
    const segments = segmentsOf(history ?? { service: [], engine: [] }, row, from, to)
    return { id, history: row, segments, holdings: holdingsOf(row, segments) }
  })
}

function holdingsOf(row: HistoryInstance | undefined, segments: readonly HistorySegment[]): Holding[] {
  if (!row) return []
  const peak = new Map<string, number>()
  for (const { legs } of row.positions)
    for (const leg of legs) {
      const size = Math.abs(Number(leg.quantity))
      peak.set(leg.instrumentId, Math.max(size, peak.get(leg.instrumentId) ?? 0))
    }
  // 首尾相接的有记录段先连起来，仓位再按它裁。
  const known: { since: number; until: number }[] = []
  for (const { since, until, reading } of segments) {
    if (!isKnown(reading)) continue
    const last = known.at(-1)
    if (last?.until === since) last.until = until
    else known.push({ since, until })
  }
  return row.positions.flatMap(({ at, legs }, i) => {
    if (legs.length === 0) return []
    const end = row.positions[i + 1]?.at ?? Infinity
    const [leg] = legs
    const share = Math.abs(Number(leg.quantity)) / (peak.get(leg.instrumentId) || 1)
    const size = legs.length > 1 ? null : leg.side === 'SHORT' ? -share : share
    // 断开以后服务会重新记一次仓位，所以一条只管到它所在的那段为止。
    const span = known.find((item) => item.until > at && item.since < end)
    if (!span) return []
    return [{ since: Math.max(at, span.since), until: Math.min(end, span.until), legs, size }]
  })
}

export function summaryOf(bands: readonly Band[]): Summary {
  let known = 0
  let unknown = 0
  let canOpen: number | null = null
  let told = 0
  const blocks = new Map<BlockKind, { kind: BlockKind; ms: number; count: number }>()
  for (const { segments } of bands)
    for (const { since, until, reading } of segments) {
      const ms = until - since
      if (typeof reading !== 'object') {
        unknown += ms
        continue
      }
      known += ms
      if (reading.canOpen !== null) {
        told += ms
        canOpen = (canOpen ?? 0) + (reading.canOpen && reading.state === 'running' ? ms : 0)
      }
      const kind = blockKind(reading)
      if (kind === null) continue
      const row = blocks.get(kind) ?? { kind, ms: 0, count: 0 }
      row.ms += ms
      row.count += 1
      blocks.set(kind, row)
    }
  return { known, unknown, canOpen, told, blocks: [...blocks.values()].sort((a, b) => b.ms - a.ms) }
}

export function readingName(reading: HistoryReading): string {
  if (reading === 'no-record') return t`没有记录（服务没在记）`
  if (reading === 'no-engine') return t`收不到引擎`
  if (reading === 'not-there') return t`引擎里没有这个实例`
  if (reading.state === 'engine_stopped') return t`引擎停着`
  return instanceStateName(reading.state)
}

export function blockName(kind: BlockKind): string {
  switch (kind) {
    case 'drawdown':
      return t`回撤碰线`
    case 'streak':
      return t`连亏暂停`
    case 'data':
      return t`行情断了`
    case 'warming':
      return t`指标没热好`
    case 'claim':
      return t`等你认领仓位`
    case 'reconcile':
      return t`对账没完`
    case 'stopped':
      return t`被停用或锁住`
    case 'other':
      return t`其他原因`
  }
}

/** 时长：最多写两级，不到两分钟写秒。 */
export function durationText(ms: number): string {
  if (ms < 1000) return t`不到 1 秒`
  const seconds = Math.round(ms / 1000)
  if (seconds < 120) return t`${seconds} 秒`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return t`${minutes} 分`
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60]
  if (hours < 24) return rest ? t`${hours} 小时 ${rest} 分` : t`${hours} 小时`
  const [days, left] = [Math.floor(hours / 24), hours % 24]
  return left ? t`${days} 天 ${left} 小时` : t`${days} 天`
}

const STEPS = [1, 5, 10, 15, 30, 60, 120, 240, 720, 1440].map((minutes) => minutes * 60_000)

/** 落在显示时区整点上的刻度，最多 7 个。 */
export function ticksOf(from: number, to: number, zone: DisplayZone): number[] {
  const step = STEPS.find((item) => (to - from) / item <= 6) ?? STEPS[STEPS.length - 1]
  const offset = zoneOffsetMs(from, zone)
  const ticks: number[] = []
  for (let at = Math.ceil((from + offset) / step) * step - offset; at <= to; at += step) ticks.push(at)
  return ticks
}

export function receiptRange(a: number, b: number, from: number, to: number): [number, number] {
  return [Math.max(from, Math.floor(a / 1000) * 1000), Math.min(to, Math.floor(b / 1000) * 1000 + 999)]
}
