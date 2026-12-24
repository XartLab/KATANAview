// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { createStore, useSelector } from '@tanstack/react-store'
import { useLayoutEffect } from 'react'
import type { ChartApi, Datafeed } from '@katanaview/chart'
import { tickSizeOf } from '@katanaview/market/rules'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import { rescaledPrices } from '../appearance/adjust-mode'
import type { ChartFeatureEnv } from '../feature-env'
import { BookHeat, HISTORY_MS, LEVELS, SAMPLE_MS } from './book-heat-layer'

type State = 'waiting' | 'empty' | 'offline' | 'history' | 'live' | 'both' | 'missing' | 'replay' | 'adjusted'
const states = createStore<Record<string, State>>({})

export function useBookHeatNote(id: string) {
  const state = useSelector(states, (all) => all[id])
  switch (state) {
    case 'waiting':
      return t`热力 · 等待订单簿`
    case 'empty':
      return t`热力 · 暂无挂单`
    case 'offline':
      return t`热力 · 盘口已断开`
    case 'missing':
      return t`热力 · 数据源不提供盘口`
    case 'replay':
      return t`热力 · 回放中暂停`
    case 'adjusted':
      return t`热力 · 后复权时暂停`
    case 'history':
      return t`热力 · 仅历史挂单`
    case 'live':
      return t`实时挂单 · 越亮量越大`
    case 'both':
      return t`挂单 · 越亮量越大`
    default:
      return null
  }
}

export function useBookHeat({ api, ctx, symbol, replay }: ChartFeatureEnv) {
  const id = ctx.instance.id
  const enabled = ctx.settings.heatmapLayer === true
  const resolved = useResolvedSymbol(enabled ? symbol : null, id)
  const ready = resolved.state === 'ready' ? resolved : null
  const source = ready?.source
  const feed = ready?.feed
  const tick = ready ? tickSizeOf(ready.instrument) : null
  const adjusted = enabled && rescaledPrices(ctx.settings, source ?? null, ctx.instance.config.layers)
  useLayoutEffect(() => {
    if (!api || !enabled || !source || !feed || !tick) return
    const report = (state: State) => {
      if (states.state[id] !== state) states.setState((all) => ({ ...all, [id]: state }))
    }
    let stop: (() => void) | undefined
    if (replay || source.replay) report('replay')
    else if (adjusted) report('adjusted')
    else stop = attachBookHeat(api, feed, symbol, tick, source.now(), report)
    return () => {
      stop?.()
      states.setState(({ [id]: _old, ...rest }) => rest)
    }
  }, [api, enabled, source, feed, symbol, tick, replay, adjusted, id])
}

export function attachBookHeat(
  api: Pick<ChartApi, 'attachPrimitive'>,
  feed: Datafeed,
  symbol: string,
  tick: number,
  end: number,
  report: (state: State) => void,
) {
  if (!feed.subscribeDepth && !feed.getDepthHistory) {
    report('missing')
    return
  }
  const heat = new BookHeat(tick)
  const detach = api.attachPrimitive(heat.primitive)
  const controller = new AbortController()
  const { signal } = controller
  let active = true
  let past = false
  let live = false
  report('waiting')
  const stop = feed.subscribeDepth?.(
    { symbol },
    (update) => {
      if (!active) return
      const populated = heat.depth(update)
      if (populated === null) return
      live = populated
      report(live ? (past ? 'both' : 'live') : past ? 'history' : 'empty')
    },
    (connected) => {
      if (!active) return
      if (!connected) {
        controller.abort()
        heat.reset()
        live = past = false
        report('offline')
      } else if (!live && !past) report('waiting')
    },
  )
  if (!signal.aborted && feed.getDepthHistory) {
    const start = Math.floor((end - HISTORY_MS) / SAMPLE_MS) * SAMPLE_MS
    void feed.getDepthHistory({ symbol, start, end, step: SAMPLE_MS, group: tick, depth: LEVELS, signal }).then(
      (books) => {
        if (signal.aborted) return
        past = heat.history(books)
        if (past) report(live ? 'both' : 'history')
        else if (!stop) report('empty')
      },
      () => {
        if (!signal.aborted && !stop) report('offline')
      },
    )
  }
  return () => {
    active = false
    controller.abort()
    stop?.()
    detach()
    heat.reset()
  }
}
