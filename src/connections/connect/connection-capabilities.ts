// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'
import type { Connection } from './connection'
import { sourceIdOf } from './connection'
import type { Channel, ConnectionChannels } from './connection-state'
import type { DataSource } from '../sources/source-types'
import type { AssetRow } from '@katanaview/market/instruments'

// Agent 只拿状态码，不转发交易所原文、用户名称、账户号或凭据。
function signal({ status }: Channel) {
  if (status.kind === 'error') return { state: status.kind, category: status.category }
  if (status.kind === 'connected' && status.stale) return { state: 'stale' as const }
  if (status.kind === 'unconfigured' && status.noCredentials) return { state: 'missingCredentials' as const }
  return { state: status.kind }
}

export function connectionCapabilities(
  connections: readonly Connection[],
  channels: ReadonlyMap<string, ConnectionChannels>,
  sources: readonly Pick<DataSource, 'id' | 'venues'>[],
) {
  return connections.flatMap((connection) => {
    const row = channels.get(connection.id)
    if (!row || !connection.on) return []
    const market = signal(row.market)
    const account = signal(row.account)
    const source = sources.find((item) => item.id === sourceIdOf(connection))
    return [
      {
        provider: connection.provider,
        env: connection.env,
        venues: [...(source?.venues ?? [])],
        market,
        account,
        trading: signal(row.trading),
        preferred: market.state === 'connected' && account.state === 'connected',
      },
    ]
  })
}

type Capabilities = ReturnType<typeof connectionCapabilities>
const snapshots = new WeakMap<object, Capabilities>()
const listeners = new WeakMap<object, Set<() => void>>()

export function subscribeCapabilities(owner: object, listener: () => void) {
  const group = listeners.get(owner) ?? new Set()
  listeners.set(owner, group)
  group.add(listener)
  return () => void group.delete(listener)
}

export function publishCapabilities(owner: object, value: Capabilities) {
  snapshots.set(owner, value)
  listeners.get(owner)?.forEach((listener) => listener())
  return () => {
    if (snapshots.get(owner) !== value) return
    snapshots.delete(owner)
    // 顶栏每次渲染都会先清理再发布。只有同轮没有新发布时，清理才表示行情消失。
    if (listeners.get(owner)?.size)
      queueMicrotask(() => {
        if (!snapshots.has(owner)) listeners.get(owner)?.forEach((listener) => listener())
      })
  }
}

export const readCapabilities = (owner: object) => structuredClone(snapshots.get(owner) ?? [])
export const PreferredVenues = createContext('')

// 只交换同一品种、相同合约类型和计价币的候选位置。保留市场分组、现货与永续的原始顺序。
export function preferBoundMarkets(rows: AssetRow[], venues: string): AssetRow[] {
  if (!venues) return rows
  const preferred = new Set(venues.split(','))
  return rows.map((row) => {
    if (row.instruments.length < 2) return row
    const instruments = [...row.instruments]
    const groups = new Map<string, number[]>()
    row.instruments.forEach(({ instrument }, index) => {
      const key = JSON.stringify([instrument.code, instrument.product, instrument.quote, instrument.kind])
      const indexes = groups.get(key) ?? []
      indexes.push(index)
      groups.set(key, indexes)
    })
    for (const indexes of groups.values()) {
      if (indexes.length < 2) continue
      const ordered = indexes
        .map((index) => row.instruments[index])
        .sort((a, b) => Number(preferred.has(b.instrument.venue)) - Number(preferred.has(a.instrument.venue)))
      indexes.forEach((index, at) => {
        instruments[index] = ordered[at]
      })
    }
    return { ...row, instruments }
  })
}
