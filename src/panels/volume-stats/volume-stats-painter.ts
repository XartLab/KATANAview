// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { INTERVAL, WINDOW, bucketsAt, hasBuyVolume, mergeBar } from '../kit/paint/bar-flow'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint/paint-protocol'
import { drawStatsChart, statsIndex, type StatsChartPalette } from '../kit/table/stats-chart'
import { volumeReadout, type VolumeReadout } from './volume-stats-model'

// 成交量统计在画图 Worker 里的那一半：先订 30 分钟 K 线，再拉最近 48 小时的（前 24 小时给「跟前一天比」用），
// 拉回来之前到的实时 K 线先攒着（跟图表接数据源一样，不漏）。拉不到就过 10 秒再拉，这期间实时 K 线照样攒着：
// 只凭实时那几根算出来的「24 小时」是错的，不显示。图在这里画；头部的读数（DOM）由这里算好回报给主线程，
// 指针在图上移动时跟着换成那一格的。

export const VOLUME_STATS_PAINTER = 'volumeStats'
/** 拉不到 K 线时，过多久再拉。 */
export const RETRY_MS = 10_000

export type VolumeStatsView = { palette: StatsChartPalette }

/**
 * 回报给主线程。state：loading 在拉；ready 有数；empty 最近 24 小时没有成交；no-split 数据源的 K 线没有主动买量；
 * error 没拉到（message 说明）。readout 是头部的读数。
 */
export type VolumeStatsStatus = {
  type: 'status'
  state: 'loading' | 'ready' | 'empty' | 'no-split' | 'error'
  message?: string
  readout: VolumeReadout | null
}

export function createVolumeStatsPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as VolumeStatsView
  let size = initialSize
  let bars: Bar[] = []
  let queued: Bar[] | null = []
  let hover: number | null = null
  let status: VolumeStatsStatus = { type: 'status', state: 'loading', readout: null }
  const report = (patch: Partial<VolumeStatsStatus>) => {
    const next = { ...status, ...patch }
    if (JSON.stringify(next) === JSON.stringify(status)) return
    status = next
    env.report(status)
  }

  /** 最近 24 小时与再往前 24 小时的格；算读数、回报、标脏。 */
  const update = () => {
    if (queued) return
    if (!hasBuyVolume(bars)) return report({ state: 'no-split', readout: null })
    const now = env.now()
    const current = bucketsAt(bars, now)
    const readout = volumeReadout(current, bucketsAt(bars, now, WINDOW, WINDOW), hover)
    report({ state: current.some((bucket) => bucket.buy + bucket.sell > 0) ? 'ready' : 'empty', readout })
    env.invalidate()
  }

  const abort = new AbortController()
  let retry: ReturnType<typeof setTimeout> | undefined
  const stop = env.feed.subscribeBars({ symbol: env.symbol, interval: INTERVAL }, (bar) => {
    if (queued) {
      queued.push(bar)
      return
    }
    bars = mergeBar(bars, bar)
    update()
  })
  function load() {
    env.feed
      .getBars({ symbol: env.symbol, interval: INTERVAL, limit: 2 * WINDOW, signal: abort.signal })
      .then((history) => {
        if (abort.signal.aborted) return
        bars = history.slice(-2 * WINDOW)
        const pending = queued ?? []
        queued = null
        for (const bar of pending) bars = mergeBar(bars, bar)
        update()
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return
        report({ state: 'error', message: error instanceof Error ? error.message : String(error), readout: null })
        retry = setTimeout(load, RETRY_MS)
      })
  }
  load()

  return {
    view(next) {
      view = next as VolumeStatsView
      env.invalidate()
    },
    resize(next) {
      size = next
    },
    input(input: PaintInput) {
      if (input.type !== 'pointer') return
      const next = input.phase === 'leave' ? null : statsIndex(input.x, size.width, WINDOW)
      if (next === hover) return
      hover = next
      update()
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      const buckets = queued || status.state === 'no-split' ? [] : bucketsAt(bars, env.now())
      drawStatsChart(
        g,
        buckets.map((bucket) => bucket.buy),
        buckets.map((bucket) => bucket.sell),
        {
          width: size.width,
          height: size.height,
          palette: view.palette,
          hover,
          zero: true,
        },
      )
    },
    dispose() {
      abort.abort()
      stop()
      clearTimeout(retry)
    },
  }
}
