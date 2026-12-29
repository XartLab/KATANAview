// SPDX-License-Identifier: AGPL-3.0-only
import type { Adjust, Bar, ChartApi } from '@katanaview/chart'
import { parseFormulaRef } from '@katanaview/market/formula'
import { t } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import { now } from '../../../connections/clock'
import { openSourceIds } from '../../../connections/connect/connection'
import { useServiceSources } from '../../../connections/sources/data-sources'
import { serviceLink } from '../../../connections/sources/service-sources'
import { liveSourceFor } from '../../../connections/sources/sources'
import { usePanelHost } from '../../kit/host'
import { loadSpanBars, setSpanProgress, spanBarsKey } from '../../kit/order/backtest-bars'
import {
  BACKTEST_SETTING,
  backtestSetup,
  defaultSpan,
  withSpan,
  type BacktestSpan,
} from '../../kit/order/backtest-setup'
import { chartSlot } from '../../kit/order/current-report'
import type { RunSpan } from '../../kit/order/strategy-runs'
import type { PanelContext } from '../../kit/types'
import { effectiveAdjust } from '../appearance/adjust-mode'
import { chartFrame } from '../../kit/chart-interval'

// 图上策略回测用的那段 K 线：图表设置里存着的固定区间，自己从实时行情源取，不看图上加载了多少。
// 平移、来新 K 线、开回放都不动它；头一次没有区间时定一段存下来。从逐笔建的柱取不到历史，退回图上已有的，报告写明。

export type BacktestBars = {
  /** 变了就要重跑。 */
  key: string
  bars: readonly Bar[]
  span: RunSpan
  source: string | null
  adjust: Adjust
}
type Loaded = { key: string; data: BacktestBars | null; error: string | null }

export type BacktestFeed = {
  /** 图表设置里那段区间的键：品种加周期。 */
  slot: string
  /** 还没好、error 是 null 就是在取。 */
  data: BacktestBars | null
  error: string | null
}

/** 策略一份都没有（wanted 为假）时不取。 */
export function useBacktestBars(
  api: ChartApi | null,
  ctx: PanelContext,
  symbol: string,
  wanted: boolean,
): BacktestFeed {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  useServiceSources()
  const source = liveSourceFor(symbol, connections)
  const timeframe = chartFrame(ctx.settings)
  const slot = chartSlot(symbol, ctx.settings)
  const adjust = effectiveAdjust(ctx.settings, source, ctx.instance.config.layers)
  const stored = backtestSetup(ctx.settings).spans[slot]
  // 设置存不下来（只读的布局）时用这一份，不然会一直等。
  const [own, setOwn] = useState<{ slot: string; span: BacktestSpan } | null>(null)
  const span = stored ?? (own?.slot === slot ? own.span : null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [attempt, setAttempt] = useState(0)

  const save = (next: BacktestSpan) =>
    ctx.dispatch({ type: 'set', key: BACKTEST_SETTING, value: withSpan(ctx.settings, slot, next) })
  // 这个品种、周期头一次回测：定一段默认的，再存进图表设置。
  if (wanted && source !== null && span === null)
    setOwn({
      slot,
      span: timeframe === null ? { from: 0, to: now(), days: null } : defaultSpan(symbol, timeframe, now()),
    })
  const unsaved = wanted && !stored && span !== null
  useEffect(() => {
    if (unsaved) save(span)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 只在还没存过时存一次
  }, [unsaved, slot])

  const request =
    wanted && source && span && timeframe !== null
      ? { feed: source.feed(), source: source.id, symbol, interval: timeframe, adjust, span }
      : null
  const key = request ? spanBarsKey(request) : wanted && span ? JSON.stringify([slot, span.to]) : null
  const failed = loaded?.key === key && loaded.error !== null

  useEffect(() => {
    if (key === null || !span) return
    const chartId = ctx.instance.id
    if (!request) {
      if (!api || timeframe !== null) return
      // 从逐笔建的柱：图上有了就拷一份，之后不再跟着长。
      const take = () => {
        const bars = api.mainSeries().bars().slice(0, -1)
        if (bars.length === 0) return false
        const data: BacktestBars = {
          key,
          bars: bars.map((bar) => ({ ...bar })),
          span: { slot, from: bars[0]!.time, to: span.to, days: null, capped: false, chart: true },
          source: source?.id ?? null,
          adjust,
        }
        setLoaded({ key, data, error: null })
        return true
      }
      if (take()) return
      const timer = setInterval(() => take() && clearInterval(timer), 500)
      return () => clearInterval(timer)
    }
    const abort = new AbortController()
    setSpanProgress(chartId, 0)
    const load = async () => {
      const found = await loadSpanBars(request, abort.signal, (count) => setSpanProgress(chartId, count))
      if (found.bars.length > 0 || span.days === null) return found
      // 「最近几天」一根都没有：停牌、退市，或数据源慢了。最近改从它有的最后一根往前数。
      const { feed, symbol, interval, adjust } = request
      const [last] = await feed.getBars({ symbol, interval, adjust, limit: 1, signal: abort.signal })
      if (last && last.time < span.from && !abort.signal.aborted) {
        const moved = { ...span, from: last.time - (span.to - span.from), to: last.time }
        setOwn({ slot, span: moved })
        save(moved)
      }
      return found
    }
    void load()
      .then(
        ({ bars, capped }) => ({
          key,
          data:
            bars.length > 0
              ? { key, bars, span: { slot, ...span, capped, chart: false }, source: request.source, adjust }
              : null,
          error: bars.length > 0 ? null : t`这段时间没有 K 线，换一段区间再回测。`,
        }),
        (error: unknown) => ({
          key,
          data: null,
          error: t`K 线没取到：${error instanceof Error ? error.message : String(error)}`,
        }),
      )
      .then((next) => {
        if (abort.signal.aborted) return
        setSpanProgress(chartId, null)
        setLoaded(next)
      })
    return () => {
      abort.abort()
      setSpanProgress(chartId, null)
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- key 就是请求里的每一项
  }, [api, key, attempt, ctx.instance.id])

  // 没取到的，行情连上或换了地址再试。
  useEffect(() => (failed ? serviceLink.subscribe(() => setAttempt((count) => count + 1)) : undefined), [failed])

  const current = loaded !== null && loaded.key === key ? loaded : null
  // 公式品种是拼出来的价，不是能下单的品种：不回测，写明原因（不然一直显示在取）。
  if (parseFormulaRef(symbol)) return { slot, data: null, error: t`公式品种不能回测，换成其中一个品种。` }
  return { slot, data: current?.data ?? null, error: current?.error ?? null }
}
