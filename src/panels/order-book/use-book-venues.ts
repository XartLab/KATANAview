// SPDX-License-Identifier: AGPL-3.0-only
import { venueById } from '@katanaview/market/catalog'
import { bookTerms } from '@katanaview/market/instruments'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { openSourceIds } from '../../connections/connect/connection'
import { useDirectory } from '../../connections/sources/data-sources'
import { sourceById, sourceFor, type DataSource } from '../../connections/sources/sources'
import { usePanelHost } from '../kit/host'
import { aggregateBook, comparableBooks, type BookVenue, type VenueReport } from '../kit/market/aggregate-book'
import type { ResolvedSymbol } from '../kit/symbol/resolve-symbol'

const canJoin = (source: DataSource | null, paper: boolean) => {
  if (
    !source ||
    source.state !== 'ready' ||
    source.replay ||
    source.offline ||
    source.failure ||
    (!paper &&
      (source.venues.some((id) => venueById(id)?.simulated) ||
        /(^|[:_-])(sim|fixture|test|mock|demo)([:_-]|$)/i.test(source.id)))
  )
    return false
  const feed = source.feed()
  return !!feed.subscribeDepth && !!feed.subscribeTrades
}

export function useBookVenues(resolved: ResolvedSymbol, value: string, settings = false) {
  const connections = useSelector(usePanelHost().store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  const selected = [...new Set(value.split(',').filter(Boolean))]
  const options = new Map<string, BookVenue>()
  let main: BookVenue | null = null
  if (
    (settings || selected.length) &&
    resolved.state === 'ready' &&
    directory?.status === 'ready' &&
    directory.sources.includes(resolved.source.id) &&
    canJoin(resolved.source, !!bookTerms(resolved.instrument)?.paper)
  ) {
    main = { symbol: resolved.symbol, source: resolved.source.id }
    for (const item of directory.instruments) {
      if (!comparableBooks(resolved.instrument, item) || options.has(item.venue)) continue
      const source = sourceFor(item.ref, connections)
      if (!source || !directory.sources.includes(source.id) || !canJoin(source, !!bookTerms(item)?.paper)) continue
      options.set(item.venue, { symbol: item.ref, source: source.id })
    }
  }
  const missing = selected.filter((id) => !options.has(id))
  const venues = main && selected.length && !missing.length ? [main, ...selected.map((id) => options.get(id)!)] : null
  // 目录行情的价格每次都会变，只有实际订阅清单变化时才重挂画布。
  const key = venues ? JSON.stringify(venues) : ''
  const [state, setState] = useState<{ key: string; events: Record<string, VenueReport> }>({ key, events: {} })
  if (state.key !== key) setState({ key, events: {} })
  const aggregate = useMemo(() => {
    if (!key) return null
    const entries = JSON.parse(key) as BookVenue[]
    const feed = aggregateBook(
      entries,
      (id) => sourceById(id)?.feed() ?? null,
      (event) => {
        setState((prev) =>
          prev.key !== key ? prev : { key, events: { ...prev.events, [event.symbol + event.kind]: event } },
        )
      },
    )
    return feed ? { feed, entries } : null
  }, [key])
  return { selected, missing, options, key, aggregate, events: state.events }
}
