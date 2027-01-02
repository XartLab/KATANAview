// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook } from '@katanaview/chart'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint/paint-protocol'
import { drawDepthChart, priceAtX, type DepthPalette } from './depth-chart-draw'
import {
  bandDepths,
  depthCurve,
  hoverAt,
  MAX_LEVELS,
  midPrice,
  sortedBook,
  type BandDepth,
  type DepthCurve,
  type DepthHover,
} from './depth-chart-model'

// 深度曲线在画图 Worker 里的那一半：订实时盘口，按节奏重算曲线与底部读数、重画；指针在图上时算那一处的读数。
// 读数（DOM 部分）经 status 回报给主线程。盘口约 100 毫秒一变，曲线与读数跟到半秒一次就够看（跟流动性统计的读数同一个节奏）；
// 第一本盘口到、指针移动这两种用户马上能感觉到的事不等。

export const DEPTH_CHART_PAINTER = 'depthChart'
/** 盘口一直在变，多久把累计与读数重算、重画一次。出处：流动性统计读数的 READOUT_MS（盘口 100 毫秒一变，跟到半秒就够看）；待定（#1778）。 */
export const REFRESH_MS = 500

/** 主线程算好的画法参数。 */
export type DepthChartView = { palette: DepthPalette; font: string; decimals: number; compact: boolean }
type Level = { price: number; size: number }

/**
 * 回报给主线程。state：waiting 盘口还没到；offline 订单簿断开了（旧盘口已丢，不画）；one-sided 盘口到了但只有一边有挂单（或买卖价倒挂），算不出中间价；ready 画得出来。
 * mid 是中间价，bands 是底部读数，hover 是指针处的读数（没指着图是 null）。
 */
export type DepthChartStatus = {
  type: 'status'
  state: 'waiting' | 'offline' | 'one-sided' | 'ready'
  mid: number | null
  bands: BandDepth[] | null
  hover: DepthHover | null
  /** 当前悬停读数是否来自同组别的面板（避免回声再发回去）。 */
  hoverExternal?: boolean
  /** 精简视图才传两边的原始挂单量。KatanaUI 的 DepthChart 自己合档、累计（0.8.0，2026-12-22 核对）。 */
  levels?: { bids: Level[]; asks: Level[] }
}

export function createDepthChartPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as DepthChartView
  let size = initialSize
  let book = new OrderBook()
  let curve: DepthCurve | null = null
  let hover: number | null = null
  let linkedHover: number | null = null
  let dirty = false
  let status: DepthChartStatus = { type: 'status', state: 'waiting', mid: null, bands: null, hover: null }

  function refresh() {
    dirty = false
    if (book.time === null) return
    const sorted = sortedBook(book.bids, book.asks)
    curve = depthCurve(sorted)
    const mid = midPrice(sorted)
    const levels = (side: typeof sorted.bids) =>
      side.slice(0, MAX_LEVELS).map(({ price, amount }) => ({ price, size: amount }))
    const next: DepthChartStatus = {
      type: 'status',
      state: curve ? 'ready' : 'one-sided',
      mid,
      bands: view.compact ? null : bandDepths(sorted),
      ...(view.compact && curve ? { levels: { bids: levels(sorted.bids), asks: levels(sorted.asks) } } : {}),
      hover: curve && (hover ?? linkedHover) !== null ? hoverAt(sorted, curve.mid, (hover ?? linkedHover)!) : null,
      hoverExternal: hover === null && linkedHover !== null,
    }
    if (JSON.stringify(next) !== JSON.stringify(status)) {
      status = next
      env.report(status)
    }
    env.invalidate()
  }

  const stop = env.feed.subscribeDepth!(
    { symbol: env.symbol },
    (change) => {
      const first = book.time === null
      book.apply(change)
      if (first) refresh()
      else dirty = true
    },
    (live) => {
      if (live) return
      // 断开后不留旧盘口（不画假数据）；重连后服务重发整本盘口，从空本子接着建。
      book = new OrderBook()
      curve = null
      hover = null
      dirty = false
      status = { type: 'status', state: 'offline', mid: null, bands: null, hover: null }
      env.report(status)
      env.invalidate()
    },
  )
  const timer = setInterval(() => {
    if (dirty) refresh()
  }, REFRESH_MS)

  return {
    view(next) {
      const compact = view.compact
      view = next as DepthChartView
      if (compact !== view.compact) {
        hover = null
        refresh()
      }
      env.invalidate()
    },
    resize(next) {
      size = next
    },
    input(input: PaintInput) {
      if (input.type === 'hoverPrice') {
        if (input.price === linkedHover) return
        linkedHover = input.price
        if (!view.compact) refresh()
        return
      }
      if (view.compact || input.type !== 'pointer') return
      const next = input.phase === 'leave' || !curve ? null : priceAtX(curve, size.width, input.x)
      if (next === hover) return
      hover = next
      refresh()
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      drawDepthChart(g, view.compact ? null : curve, {
        width: size.width,
        height: size.height,
        palette: view.palette,
        font: view.font,
        decimals: view.decimals,
        hover: curve ? (hover ?? linkedHover) : null,
      })
    },
    dispose() {
      stop()
      clearInterval(timer)
    },
  }
}
