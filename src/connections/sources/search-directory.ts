// SPDX-License-Identifier: AGPL-3.0-only
import { PreferredVenues, preferBoundMarkets } from '../connect/connection-capabilities'
import { useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { isCnVenue } from '@katanaview/market/catalog'
import type { AssetRow } from '@katanaview/market/instruments'
import type { Directory } from '@katanaview/market/wire/source'
import { serviceSources } from './service-sources'
import { useDirectory, useLiveQuotes, useReplay, type DirectoryState, type DirectoryFailure } from './data-sources'

// 搜索、自选可以看到尚未接行情的证券。行情订阅、执行、回放只读原目录，不用日参考值撮合。
type Entry = { part?: Directory; pending: boolean; failure?: DirectoryFailure; loadedAt?: number }
let entries = new Map<string, Entry>()
const snapshot = () => entries
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
function publish(id: string, entry: Entry) {
  entries = new Map(entries).set(id, entry)
  for (const listener of listeners) listener()
}

function request(id: string, force = false) {
  const current = entries.get(id)
  // 与 loadDirectory 采用相同的 1 分钟窗口，实际日频目录由服务缓存。
  if (current?.pending || (!force && current?.loadedAt && Date.now() - current.loadedAt < 60_000)) return
  const read = serviceSources.directory(id)
  if (!read) return
  publish(id, { pending: true, part: current?.part })
  void read().then(
    (part) => publish(id, { part, pending: false, loadedAt: Date.now() }),
    (error: unknown) => {
      const info = serviceSources.infos().find((source) => source.id === id)
      const name = typeof info?.name === 'string' ? info.name : id
      publish(id, {
        pending: false,
        part: current?.part,
        failure: { source: 'reference:' + id, name, message: error instanceof Error ? error.message : String(error) },
      })
    },
  )
}

export function retryReference(source: string) {
  if (!source.startsWith('reference:')) return false
  request(source.slice('reference:'.length), true)
  return true
}

export function withReferences(
  live: DirectoryState | null,
  ids: readonly string[],
  cache: ReadonlyMap<string, Entry>,
): DirectoryState | null {
  if (!ids.length) return live
  const byRef = new Map(live?.byRef)
  const quotes = new Map(live?.quotes)
  const referenceRefs = new Set<string>()
  const failures = [...(live?.failures ?? [])]
  const pending = [...(live?.pending ?? [])]
  for (const id of ids) {
    const entry = cache.get(id)
    if (!entry || entry.pending) pending.push('reference:' + id)
    if (entry?.failure) failures.push(entry.failure)
    if (!entry?.part) continue
    for (const item of entry.part.instruments) {
      if (byRef.has(item.ref)) continue
      byRef.set(item.ref, item)
      referenceRefs.add(item.ref)
      // 未接入的 A 股目录只读元数据，避免把它的盘中快照当成已经订阅的行情。
      const quote = id === 'ashare' ? undefined : entry.part.quotes.get(item.ref)
      if (quote) quotes.set(item.ref, quote)
    }
  }
  const ready = byRef.size > 0 || live?.status === 'ready'
  return {
    status: ready ? 'ready' : pending.length ? 'loading' : 'error',
    refreshing: ready && pending.length > 0,
    byRef,
    quotes,
    referenceRefs,
    failures,
    pending,
    instruments: [...byRef.values()],
    sources: live?.sources ?? [],
    loadedAt: live?.loadedAt ?? 0,
  }
}

export function useSearchDirectory(connections: readonly string[], enabled = true) {
  const live = useDirectory(connections)
  const replay = useReplay()
  const sources = useSyncExternalStore(serviceSources.subscribe, serviceSources.infos, serviceSources.infos)
  const cache = useSyncExternalStore(subscribe, snapshot, snapshot)
  const includeCn = !connections.includes('service:ashare')
  const ids = useMemo(() => {
    if (!enabled || replay) return []
    const names = sources
      .filter((info) => info.id.startsWith('reference-') && info.capabilities.directory?.ok)
      .map((info) => info.id)
    if (names.length && includeCn && sources.some((info) => info.id === 'ashare' && info.state === 'ready'))
      names.push('ashare')
    return names
  }, [enabled, includeCn, replay, sources])
  useEffect(() => {
    for (const id of ids) request(id)
  }, [ids])
  return useMemo(() => withReferences(live, ids, cache), [live, ids, cache])
}

// 盘后包的成交额仍供排序，搜索结果的价格与涨跌只看当前订阅。只订阅命中页，不轮询整份目录。
export function useSearchQuotes(candidates: AssetRow[], connections: readonly string[]): AssetRow[] {
  const preferred = useContext(PreferredVenues)
  const matches = useMemo(() => preferBoundMarkets(candidates, preferred), [candidates, preferred])
  const refs = useMemo(
    () =>
      connections.includes('service:ashare')
        ? matches.flatMap((row) =>
            row.instruments
              .filter(({ instrument }) => isCnVenue(instrument.venue))
              .map(({ instrument }) => instrument.ref),
          )
        : [],
    [matches, connections],
  )
  const live = useLiveQuotes(refs, connections)
  if (!refs.length) return matches
  return matches.map((row) => ({
    ...row,
    instruments: row.instruments.map((item) =>
      isCnVenue(item.instrument.venue) ? { ...item, quote: live.get(item.instrument.ref) ?? null } : item,
    ),
  }))
}
