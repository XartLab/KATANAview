// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook } from '@katanaview/chart'
import { msg } from '@lingui/core/macro'
import type { Text } from '../../i18n/text'
import { bandSides, levelsOf } from '../kit/paint/book-band'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint/paint-protocol'
import { drawStatsChart, statsIndex, type StatsChartPalette } from '../kit/table/stats-chart'
import {
  BUCKET_MS,
  SAMPLE_MS,
  WINDOW,
  bucketAverages,
  liquidityReadout,
  type LiquidityReadout,
  type Sample,
} from './liquidity-stats-model'

// 流动性统计在画图 Worker 里的那一半：先订实时盘口，再向数据源要 24 个半小时里每分钟一本的盘口历史（多要一格，
// 第一格才有得比），每本只记离中间价 ±2.5% 以内的买、卖挂单额。之后每过一分钟从实时盘口采一本接上，不重新要。
// 头部的读数（DOM）每半秒算一次回报给主线程：没指着图时是现在的盘口；指着图时是那一格的平均，跟着指针换。
// 要不到就过 10 秒再要。档宽变了（打开时还不知道价格，按最小价位要的历史只覆盖最优价附近一小段）就重新要。

export const LIQUIDITY_STATS_PAINTER = 'liquidityStats'
export const RETRY_MS = 10_000
/** 头部读数多久算一次：盘口 100 毫秒一变，读数跟到半秒就够看。 */
const READOUT_MS = 500
/** 上图 48 格，再多一格给第一格比。 */
const COUNT = WINDOW + 1

/** 主线程算好的画法参数：颜色，与向数据源要历史时的档宽、每侧档数（只在要历史时读）。 */
export type LiquidityStatsView = { palette: StatsChartPalette; group: number; depth: number }

/**
 * 回报给主线程。state：loading 在要历史；ready 有数；missing 数据源这 24 小时没有盘口记录；error 没要到（message 说明）。
 * readout 是头部的读数（还没有实时盘口、指着的格没有数时是 null）。
 */
export type LiquidityStatsStatus = {
  type: 'status'
  state: 'loading' | 'ready' | 'missing' | 'error'
  /** 说明：要翻的存描述符（Worker 里不翻译，主线程渲染时翻）；数据源给的原话是字符串。 */
  message?: Text
  readout: LiquidityReadout | null
}

export function createLiquidityStatsPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as LiquidityStatsView
  let size = initialSize
  const book = new OrderBook()
  let samples: Sample[] = []
  /** 最后一本采到哪一分钟；还没要到历史是 null。 */
  let sampled: number | null = null
  let hover: number | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let status: LiquidityStatsStatus = { type: 'status', state: 'loading', readout: null }
  const report = (patch: Partial<LiquidityStatsStatus>) => {
    const next = { ...status, ...patch }
    if (JSON.stringify(next) === JSON.stringify(status)) return
    status = next
    env.report(status)
  }

  const live = () => (book.time === null ? null : bandSides(levelsOf(book.bids), levelsOf(book.asks)))
  const readout = () => {
    if (sampled === null) return
    report({ readout: liquidityReadout(bucketAverages(samples, env.now(), COUNT), live(), hover) })
  }

  let request = new AbortController()
  const stop = env.feed.subscribeDepth!({ symbol: env.symbol }, (change) => book.apply(change))

  function load() {
    request.abort()
    clearTimeout(retry)
    const controller = (request = new AbortController())
    const now = env.now()
    const start = Math.floor(now / BUCKET_MS) * BUCKET_MS - (COUNT - 1) * BUCKET_MS
    sampled = null
    report({ state: 'loading', message: undefined, readout: null })
    env.feed.getDepthHistory!({
      symbol: env.symbol,
      start,
      end: now,
      step: SAMPLE_MS,
      group: view.group,
      depth: view.depth,
      signal: controller.signal,
    })
      .then((books) => {
        if (controller.signal.aborted) return
        samples = []
        for (const snapshot of books) {
          const sides = bandSides(snapshot.bids, snapshot.asks)
          if (sides) samples.push({ time: snapshot.time, ...sides })
        }
        sampled = books.length ? books[books.length - 1].time : Math.floor(now / SAMPLE_MS) * SAMPLE_MS
        report({
          state: samples.length ? 'ready' : 'missing',
          message: samples.length ? undefined : msg`数据源这 24 小时没有订单簿记录。`,
        })
        readout()
        env.invalidate()
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        report({ state: 'error', message: error instanceof Error ? error.message : String(error) })
        retry = setTimeout(load, RETRY_MS)
      })
  }
  load()

  // 每过一分钟从实时盘口采一本；最早那一格之前的丢掉。
  const timer = setInterval(() => {
    const minute = Math.floor(env.now() / SAMPLE_MS) * SAMPLE_MS
    if (sampled !== null && minute > sampled) {
      const sides = live()
      if (sides) {
        samples.push({ time: minute, ...sides })
        const first = Math.floor(minute / BUCKET_MS) * BUCKET_MS - (COUNT - 1) * BUCKET_MS
        samples = samples.filter((sample) => sample.time >= first)
        if (status.state === 'missing') report({ state: 'ready', message: undefined })
        env.invalidate()
      }
      sampled = minute
    }
    readout()
  }, READOUT_MS)

  return {
    view(next) {
      const previous = view
      view = next as LiquidityStatsView
      if (view.group !== previous.group || view.depth !== previous.depth) load()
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
      readout()
      env.invalidate()
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      const buckets = sampled === null ? [] : bucketAverages(samples, env.now(), COUNT).slice(-WINDOW)
      drawStatsChart(
        g,
        buckets.map(({ bucket }) => bucket?.bid ?? NaN),
        buckets.map(({ bucket }) => bucket?.ask ?? NaN),
        {
          width: size.width,
          height: size.height,
          palette: view.palette,
          hover,
          zero: false,
        },
      )
    },
    dispose() {
      request.abort()
      stop()
      clearInterval(timer)
      clearTimeout(retry)
    },
  }
}
