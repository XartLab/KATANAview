'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ALTERNATIVE_DATA_HORIZONS,
  type AlternativeDataSlice,
  type EventObservation,
  type EventDirection,
  type SlicePlan,
} from '@/types/alternative-data'
import type { Timeframe } from '@/lib/market-data'
import {
  DEFAULT_ALTERNATIVE_AS_OF,
  restoreAlternativeDataSnapshot,
  serializeAlternativeDataSnapshot,
} from '@/lib/alternative-data-slice'
export type AlternativeDataResource = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  slice?: AlternativeDataSlice
  error?: string
}

export type AlternativeDataStore = {
  get: (symbol: string, timeframe: Timeframe) => AlternativeDataResource
  request: (symbol: string, timeframe: Timeframe) => void
  saveSnapshot: (slice: AlternativeDataSlice) => Promise<string>
  restoreSnapshot: (snapshotId: string) => Promise<AlternativeDataSlice>
  latestSnapshotId: string | null
}

type FilterOptions = {
  query?: string
  direction?: EventDirection | 'all'
  category?: string | 'all'
}

/** The API plan is deliberately stable: both panels use this exact key and payload. */
export function createAlternativeDataPlan(venue: string, symbol: string, timeframe: Timeframe): SlicePlan {
  return {
    instrumentRef: { venue, symbol },
    timeframe,
    asOf: DEFAULT_ALTERNATIVE_AS_OF,
    horizons: ALTERNATIVE_DATA_HORIZONS,
    maxObservations: 100,
  }
}

export function sliceRequestKey(plan: Pick<SlicePlan, 'instrumentRef' | 'timeframe'>): string {
  return `${plan.instrumentRef.venue}:${plan.instrumentRef.symbol}:${plan.timeframe}`
}

export function filterAlternativeObservations(
  observations: readonly EventObservation[],
  options: FilterOptions = {},
): EventObservation[] {
  const query = options.query?.trim().toLocaleLowerCase() ?? ''
  return observations.filter((item) => {
    if (options.direction && options.direction !== 'all' && item.direction !== options.direction) return false
    if (options.category && options.category !== 'all' && item.category !== options.category) return false
    if (!query) return true
    return [item.headline, item.category, item.source?.provider, item.source?.dataset]
      .filter((value): value is string => typeof value === 'string')
      .some((value) => value.toLocaleLowerCase().includes(query))
  })
}

export function useAlternativeDataStore(): AlternativeDataStore {
  const [resources, setResources] = useState<Record<string, AlternativeDataResource>>({})
  const [latestSnapshotId, setLatestSnapshotId] = useState<string | null>(null)
  const inFlight = useRef(new Map<string, Promise<AlternativeDataSlice>>())
  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (active && typeof localStorage !== 'undefined') {
        setLatestSnapshotId(localStorage.getItem('katana-alternative-snapshot:last'))
      }
    })
    return () => {
      active = false
    }
  }, [])

  const request = useCallback((symbol: string, timeframe: Timeframe) => {
    const plan = createAlternativeDataPlan('KATANA', symbol, timeframe)
    const key = sliceRequestKey(plan)
    const current = resources[key]
    if (current && current.status !== 'idle') return
    if (inFlight.current.has(key)) return

    setResources((previous) => ({ ...previous, [key]: { status: 'loading' } }))
    const operation = fetch('/api/alternative-data/slices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan }),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`alternative data request failed (${response.status})`)
        const body = (await response.json()) as { data?: AlternativeDataSlice }
        if (!body.data) throw new Error('alternative data response is empty')
        return body.data
      })
      .then((slice) => {
        setResources((previous) => ({ ...previous, [key]: { status: 'ready', slice } }))
        return slice
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'alternative data request failed'
        setResources((previous) => ({ ...previous, [key]: { status: 'error', error: message } }))
        throw error
      })
      .finally(() => {
        inFlight.current.delete(key)
      })
    void operation.catch(() => undefined)
    inFlight.current.set(key, operation)
  }, [resources])

  const get = useCallback((symbol: string, timeframe: Timeframe): AlternativeDataResource => {
    const key = sliceRequestKey(createAlternativeDataPlan('KATANA', symbol, timeframe))
    return resources[key] ?? { status: 'idle' }
  }, [resources])

  const saveSnapshot = useCallback(async (slice: AlternativeDataSlice): Promise<string> => {
    const response = await fetch('/api/alternative-data/snapshots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slice }),
    })
    const body = (await response.json()) as { data?: { snapshotId?: string }; error?: string }
    if (!response.ok || !body.data?.snapshotId) throw new Error(body.error ?? 'snapshot save failed')
    const snapshotId = body.data.snapshotId
    // The API map is process-local; keep the exact encoded snapshot for browser refresh/offline restore.
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`katana-alternative-snapshot:${snapshotId}`, serializeAlternativeDataSnapshot(slice))
      localStorage.setItem('katana-alternative-snapshot:last', snapshotId)
    }
    setLatestSnapshotId(snapshotId)
    return snapshotId
  }, [])

  const restoreSnapshot = useCallback(async (snapshotId: string): Promise<AlternativeDataSlice> => {
    const normalizedId = snapshotId.trim()
    let slice: AlternativeDataSlice | undefined
    try {
      const response = await fetch(`/api/alternative-data/snapshots?id=${encodeURIComponent(normalizedId)}`)
      const body = (await response.json()) as { data?: { slice?: AlternativeDataSlice }; error?: string }
      if (response.ok && body.data?.slice) slice = body.data.slice
      else if (typeof localStorage === 'undefined') throw new Error(body.error ?? 'snapshot restore failed')
    } catch (error) {
      if (typeof localStorage === 'undefined') throw error
    }
    if (!slice && typeof localStorage !== 'undefined') {
      const encoded = localStorage.getItem(`katana-alternative-snapshot:${normalizedId}`)
      if (encoded) slice = restoreAlternativeDataSnapshot(encoded)
    }
    if (!slice) throw new Error('snapshot restore failed')
    const key = sliceRequestKey(slice.plan)
    setResources((previous) => ({ ...previous, [key]: { status: 'ready', slice } }))
    return slice
  }, [])

  return useMemo(() => ({ get, request, saveSnapshot, restoreSnapshot, latestSnapshotId }), [get, request, saveSnapshot, restoreSnapshot, latestSnapshotId])
}
