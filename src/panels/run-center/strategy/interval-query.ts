// SPDX-License-Identifier: AGPL-3.0-only
import { archivedTrades } from '../../../connections/sources/trade-prices'
import type { DataSource } from '../../../connections/sources/source-types'
import { intervalSnapshot, readInterval, type WindowSpec } from './interval-cost'

export type Snapshot = NonNullable<Awaited<ReturnType<typeof readInterval>>>
export type IntervalResponse = {
  snapshot: Snapshot | null
  archived?: boolean
  error?: 'unsupported' | 'failed' | 'offline' | 'duration'
}

// 订单明细和整组的优先级、完整性与失败条件必须相同。
export async function queryInterval(
  source: DataSource | null,
  spec: WindowSpec,
  signal: AbortSignal,
  origin: 'auto' | 'archive' | 'feed' = 'auto',
): Promise<IntervalResponse> {
  if (spec.end - spec.start > 7 * 86400000) return { snapshot: null, error: 'duration' }
  const archive = origin === 'feed' ? null : await archivedTrades(spec, signal)
  signal.throwIfAborted()
  if (archive === 'limit') return { snapshot: null }
  if (archive) return { archived: true, snapshot: intervalSnapshot(spec, archive.trades, archive.coverage) }
  if (!source || origin === 'archive') return { snapshot: null, error: 'offline' }
  const feed = source.feed()
  if (!feed.getTrades) return { snapshot: null, error: 'unsupported' }
  const snapshot = await readInterval(feed, spec, signal)
  return { snapshot }
}
