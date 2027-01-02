// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Bar } from '@katanaview/chart'
import { pineCosts } from '../../../analysis/pine/costs'
import { backtestPine } from '../../../analysis/pine/study'
import { sweepCell } from '../../../analysis/pine/sweep-cell'
import { readVersions, type ScriptVersion } from '../../../analysis/script/history'
import type { SavedScript } from '../../../analysis/script/library'
import { openSourceIds } from '../../../connections/connect/connection'
import { useServiceSources } from '../../../connections/sources/data-sources'
import { liveSourceFor } from '../../../connections/sources/sources'
import { now } from '../../../connections/clock'
import { chartFrame } from '../../kit/chart-interval'
import { usePanelHost } from '../../kit/host'
import { loadSpanBars, spanBarsKey } from '../../kit/order/backtest-bars'
import { resolveCosts } from '../../kit/order/backtest-costs'
import { backtestSetup, defaultSpan } from '../../kit/order/backtest-setup'
import { chartSlot } from '../../kit/order/current-report'
import { useStrategyRuns } from '../../kit/order/strategy-runs'
import type { PanelInstance } from '../../kit/types'
import { usePineMarket } from '../../kit/use-pine-market'
import type { VersionResult } from '../../kit/version-curves'

/** 每份脚本留过的版本；脚本一改就重读。 */
export function useVersions(files: readonly SavedScript[]): ReadonlyMap<string, readonly ScriptVersion[]> {
  const [versions, setVersions] = useState<ReadonlyMap<string, readonly ScriptVersion[]>>(new Map())
  useEffect(() => {
    let live = true
    void Promise.all(files.map(async (file) => [file.id, await readVersions(file.id)] as const)).then((all) => {
      if (live) setVersions(new Map(all))
    })
    return () => {
      live = false
    }
  }, [files])
  return versions
}

// 窗口关了再开，先摆上次算好的，新的算出来再换。
let lastBars: { slot: string; bars: readonly Bar[] } | null = null
let lastDone: { symbol: string; map: Results } = { symbol: '', map: new Map() }

/** 都在这张图的品种、周期和报告那一段上跑，几个策略才能直接比，数也跟报告对得上；null 是还没取到。 */
export function useBars(chart: PanelInstance | undefined): readonly Bar[] | null {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  useServiceSources()
  const symbol = chart?.symbol ?? null
  const source = symbol ? liveSourceFor(symbol, connections) : null
  const settings = chart?.config.settings
  const interval = settings ? chartFrame(settings) : null
  const slot = symbol && settings ? chartSlot(symbol, settings) : ''
  const fresh = useMemo(
    () => (symbol && interval && slot ? defaultSpan(symbol, interval, now()) : null),
    [symbol, interval, slot],
  )
  const span = (settings && backtestSetup(settings).spans[slot]) ?? fresh
  const adjust = useStrategyRuns().find((run) => run.chartId === chart?.id)?.basis?.adjust ?? 'none'
  const request =
    source && symbol && interval && span
      ? { feed: source.feed(), source: source.id, symbol, interval, adjust, span }
      : null
  const key = request && spanBarsKey(request)
  const [loaded, setLoaded] = useState(lastBars)
  useEffect(() => {
    if (!request || !key) return
    const stop = new AbortController()
    loadSpanBars(request, stop.signal, () => {})
      .then(({ bars }) => {
        if (!stop.signal.aborted) setLoaded((lastBars = { slot, bars }))
      })
      // 没取到就不画曲线，名单照样能用。
      .catch(() => {})
    return () => stop.abort()
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- key 就是 request 的内容
  }, [key])
  // 同一个品种、周期只是区间挪了：旧的先用着，新的取到再换，曲线不闪没。
  return loaded?.slot === slot ? loaded.bars : null
}

type Results = ReadonlyMap<string, VersionResult | null>
const NONE: Results = new Map()

/** 一份份算：先把每个策略现在这版算出来，再补以前的几版。算不出来的是 null。 */
export function useResults(
  codes: readonly (readonly string[])[],
  bars: readonly Bar[] | null,
  chart: PanelInstance | undefined,
): Results {
  const symbol = chart?.symbol ?? null
  const market = usePineMarket(chart?.id ?? '', symbol, true)
  const [done, setDone] = useState(lastDone)
  const fresh = useRef<{ bars: readonly Bar[] | null; codes: Set<string> }>({ bars: null, codes: new Set() })
  const order = useMemo(() => {
    const depth = Math.max(0, ...codes.map((list) => list.length))
    return [...new Set(Array.from({ length: depth }, (_, i) => codes.flatMap((list) => list[i] ?? [])).flat())]
  }, [codes])
  useEffect(() => {
    if (!bars?.length || !symbol) return
    let live = true
    void (async () => {
      // 换了行情要全部重算；算好一份换一份，没轮到的先留着旧的。
      if (fresh.current.bars !== bars) fresh.current = { bars, codes: new Set() }
      const { codes: ready } = fresh.current
      for (const code of order) {
        if (ready.has(code)) continue
        const costs = resolveCosts(symbol, pineCosts(code), undefined)
        const change = {
          ...(costs.commission === null || costs.commissionFrom === 'script' ? {} : { commission: costs.commission }),
          ...(costs.slippage === null || costs.slippageFrom === 'script' ? {} : { slippage: costs.slippage }),
        }
        const reply = await backtestPine(code, {}, bars, 0, change, market)
        if (!live) return
        const cell = reply.ok ? sweepCell(reply.strategy) : null
        const result =
          reply.ok && cell ? { cell, equity: reply.strategy.equity, capital: reply.strategy.initial_capital } : null
        ready.add(code)
        lastDone = { symbol, map: new Map(lastDone.symbol === symbol ? lastDone.map : []).set(code, result) }
        setDone(lastDone)
      }
    })()
    return () => {
      live = false
    }
  }, [order, bars, symbol, market])
  return bars && done.symbol === symbol ? done.map : NONE
}
