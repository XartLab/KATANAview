// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { ResolvedSymbol } from '../kit/symbol/resolve-symbol'
import type { Settings } from '../kit/types'
import { copyDepth, type Quotes } from './spot-cross'
import { BookStream, bookFrame, type BookFrame } from './book-model'

export type Source = Extract<ResolvedSymbol, { state: 'ready' }>
type Command = 'trades' | 'changes' | 'reset' | 'restore'

export function useBook(
  resolved: Source,
  settings: Settings,
  step: number,
  count: number,
  offset: number,
  anchor: number | null,
  linkedTop?: number,
  includeDepth = false,
) {
  const { symbol, instrument } = resolved
  const tick = instrument.tickSize
  const retention = Number(settings.retention) * 1000
  const [frame, setFrame] = useState<(BookFrame & { quotes?: Quotes }) | null>(null)
  const [offline, setOffline] = useState(false)
  const api = useRef<{ refresh: () => void; clear: (command: Command) => void } | null>(null)
  const current = useEffectEvent(() => resolved)
  const interval = useEffectEvent(() => Number(settings.updateMs))
  const render = useEffectEvent((stream: BookStream) => {
    stream.tally.prune(resolved.source.now())
    const next = bookFrame(stream, settings, step, count, offset, anchor, linkedTop)
    setFrame(includeDepth && next ? { ...next, quotes: copyDepth(stream.depth) } : next)
  })
  useEffect(() => {
    const { feed } = current()
    if (!feed.subscribeDepth) return
    const stream = new BookStream(tick, retention)
    let stopped = false
    let pending: number | undefined
    let timer: number | undefined
    const refresh = () => {
      if (stopped || pending !== undefined || timer !== undefined) return
      const paint = () => {
        timer = undefined
        pending = requestAnimationFrame(() => {
          pending = undefined
          if (!stopped) render(stream)
        })
      }
      const delay = interval()
      if (delay > 0) timer = window.setTimeout(paint, delay)
      else paint()
    }
    api.current = {
      refresh,
      clear(command) {
        if (command === 'changes') stream.clearChanges()
        else if (command === 'trades') stream.tally.clear()
        else if (command === 'restore') stream.tally.restore()
        else stream.tally.reset()
        refresh()
      },
    }
    const stop = feed.subscribeDepth(
      { symbol },
      (update) => {
        if (stopped) return
        setOffline(false)
        stream.changes.record(stream.depth, update)
        stream.depth.apply(update)
        refresh()
      },
      (live) => {
        if (!stopped) setOffline(!live)
        if (!live && !stopped) {
          stream.disconnect()
          setFrame(null)
        }
      },
    )
    const stopTrades = feed.subscribeTrades?.(
      { symbol },
      (trades) => {
        if (stopped) return
        stream.trade(trades)
        refresh()
      },
      (live) => {
        if (!live && !stopped) {
          stream.last = undefined
          stream.tally.reset()
          refresh()
        }
      },
    )
    return () => {
      stopped = true
      api.current = null
      stopTrades?.()
      stop()
      if (pending !== undefined) cancelAnimationFrame(pending)
      clearTimeout(timer)
    }
  }, [symbol, tick, retention])
  useEffect(() => {
    api.current?.refresh()
  }, [
    count,
    offset,
    anchor,
    linkedTop,
    includeDepth,
    settings.pullWindow,
    settings.heatmap,
    settings.sensitivity,
    step,
    settings.fixedCenter,
    settings.emptyLevels,
    settings.measure,
    settings.changes,
    settings.mode,
    settings.layout,
    settings.units,
  ])
  return { frame, offline, clear: (command: Command) => api.current?.clear(command) }
}
