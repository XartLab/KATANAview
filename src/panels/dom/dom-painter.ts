// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook } from '@katanaview/chart'
import { groupSide } from '../kit/grouping'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint-protocol'
import type { ColumnState } from '../kit/types'
import { ROW_HEIGHT, drawDom, layoutDomColumns, type DomPalette } from './dom-draw'
import { TradeTally, bestBidIndex, domRows, topForCenter, type Units } from './dom-model'

// 市场深度在画图 Worker 里的那一半：订阅盘口与逐笔、记住翻到哪、按调度器的节奏画（主线程只留列头与输入转发）。
// 照 OpenMarket：上下滚动看远处的档位，「回到中间」让买一回到中间那一行；没滚过时一直跟着买一走。

export const DOM_PAINTER = 'dom'

/** 主线程算好的画法参数：档位已按品种解析，颜色与字体已从 CSS 变量读出。 */
export type DomView = {
  units: Units
  sensitivity: number
  step: number
  tick: number
  decimals: number
  columns: readonly ColumnState[]
  palette: DomPalette
  font: string
}

/** 最优买卖价与量（读屏摘要用；没有那一侧的挂单是 null）。 */
export type DomSummary = { bid: [price: number, amount: number] | null; ask: [price: number, amount: number] | null }

/** 回报给主线程：盘口到没到、实时订阅连没连着、最优买卖价量（读屏摘要，每秒最多报一次，没变不报）。 */
export type DomStatus = { ready: boolean; live: boolean; summary: DomSummary | null }

/** 读屏摘要多久采一次（毫秒）。 */
export const DOM_SUMMARY_MS = 1000

export const DOM_CENTER = 'center'

export function createDomPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as DomView
  let size = initialSize
  const book = new OrderBook()
  const tally = new TradeTally(view.tick)
  /** 用户滚过之后最上面一行的档位；null 表示跟着买一。 */
  let anchor: number | null = null
  let wheel = 0
  let top = 0
  const status: DomStatus = { ready: false, live: false, summary: null }
  const report = (patch: Partial<DomStatus>) => {
    if (Object.entries(patch).every(([key, value]) => status[key as keyof DomStatus] === value)) return
    Object.assign(status, patch)
    env.report({ ...status })
  }

  const stopDepth = env.feed.subscribeDepth!(
    { symbol: env.symbol },
    (update) => {
      book.apply(update)
      if (book.time !== null) report({ ready: true })
      env.invalidate()
    },
    (live) => report({ live }),
  )
  const stopTrades = env.feed.subscribeTrades!({ symbol: env.symbol }, (trades) => {
    tally.add(trades)
    env.invalidate()
  })
  let summaryKey = ''
  const summarizer = setInterval(() => {
    if (book.time === null) return
    const bid = book.bestBid()
    const ask = book.bestAsk()
    const summary: DomSummary = {
      bid: bid === null ? null : [bid, book.bids.get(bid) ?? 0],
      ask: ask === null ? null : [ask, book.asks.get(ask) ?? 0],
    }
    const key = JSON.stringify(summary)
    if (key === summaryKey) return
    summaryKey = key
    report({ summary })
  }, DOM_SUMMARY_MS)

  return {
    view(next) {
      view = next as DomView
    },
    resize(next) {
      size = next
    },
    input(input: PaintInput) {
      if (input.type === 'command') {
        if (input.name === DOM_CENTER) {
          anchor = null
          wheel = 0
          env.invalidate()
        }
        return
      }
      if (input.type !== 'wheel') return
      // 滚轮：按像素累计，满一行挪一行；往下滚看更低的价。第一次滚就从「跟着买一」切到「停在这里」。
      wheel += input.deltaY
      const rows = Math.trunc(wheel / ROW_HEIGHT)
      if (rows === 0) return
      wheel -= rows * ROW_HEIGHT
      anchor = (anchor ?? top) - rows
      env.invalidate()
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const count = Math.ceil(size.height / ROW_HEIGHT)
      const best = bestBidIndex(groupSide(book.bids, view.tick, view.step, 'bid'))
      if (anchor === null && best !== null) top = topForCenter(best, Math.floor(count / 2))
      else if (anchor !== null) top = anchor
      const rows = domRows({
        bids: book.bids,
        asks: book.asks,
        tally,
        tick: view.tick,
        step: view.step,
        units: view.units,
        top,
        count,
      })
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      drawDom(g, best === null ? [] : rows, layoutDomColumns(view.columns, size.width), {
        width: size.width,
        height: size.height,
        rowHeight: ROW_HEIGHT,
        palette: view.palette,
        sensitivity: view.sensitivity,
        decimals: view.decimals,
        font: view.font,
      })
    },
    dispose() {
      stopDepth()
      stopTrades()
      clearInterval(summarizer)
    },
  }
}
