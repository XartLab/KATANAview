// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook } from '@katanaview/chart'
import { groupSide } from '../kit/grouping'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint-protocol'
import type { ColumnState } from '../kit/types'
import { ROW_HEIGHT, drawDom, layoutDomColumns, type CenterLine, type DomPalette, type FlowDisplay } from './dom-draw'
import {
  DepthChanges,
  TradeTally,
  bestBidIndex,
  domRows,
  topForCenter,
  type AmountFormat,
  type ChangeMode,
  type FlowMode,
  type Units,
} from './dom-model'

// 市场深度在画图 Worker 里的那一半：订阅盘口与逐笔、记住翻到哪、按调度器的节奏画（主线程只留列头与输入转发）。
// 照 OpenMarket：上下滚动看远处的档位，「回到中间」让买一回到中间那一行；没滚过时一直跟着买一走。
// 照 ATAS 的 Auto-Center：滚过之后买一离中间那一行超过设定的行数，自动回到中间；双击也回到中间（双击价格列居中）。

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
  /** 主动买卖只算最近多久（毫秒）；0 是从打开起一直累计。 */
  retention: number
  flow: FlowMode
  flowDisplay: FlowDisplay
  changeMode: ChangeMode
  format: AmountFormat
  /** 中心线的粗细与颜色（空串用主题色）；null 不画。 */
  centerLine: CenterLine | null
  /** 滚过之后买一离中间超过几行就自动回中；0 不自动。 */
  autoCenter: number
}

/** 最优买卖价与量（读屏摘要用；没有那一侧的挂单是 null）。 */
export type DomSummary = { bid: [price: number, amount: number] | null; ask: [price: number, amount: number] | null }

/** 回报给主线程：盘口到没到、实时订阅连没连着、最优买卖价量（读屏摘要，每秒最多报一次，没变不报）。 */
export type DomStatus = { ready: boolean; live: boolean; summary: DomSummary | null }

/** 读屏摘要多久采一次（毫秒）。 */
export const DOM_SUMMARY_MS = 1000

export const DOM_CENTER = 'center'
/** 清空主动买卖与最新成交（ATAS 的 Clear Current Trades）。 */
export const DOM_CLEAR_TRADES = 'clear-trades'
/** 恢复清空前的主动买卖（ATAS 直方轮廓的 R）。 */
export const DOM_RESTORE_TRADES = 'restore-trades'
/** 重置轮廓：清空主动买卖并丢掉恢复点（ATAS 的 Reset Volume Profile）。 */
export const DOM_RESET_PROFILE = 'reset-profile'
/** 清空挂单增减（ATAS 的 Clear Depth Changes）；增减与成交列也一起清。 */
export const DOM_CLEAR_CHANGES = 'clear-changes'

export function createDomPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as DomView
  let size = initialSize
  const book = new OrderBook()
  let tally = new TradeTally(view.tick, view.retention)
  const changes = new DepthChanges(view.tick)
  /** 最近一条盘口或成交的交易所时间：自清按它算，不按本机时钟（回放、测试车道拨时间时也对）。 */
  let now = 0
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
      changes.record(book, update)
      book.apply(update)
      now = Math.max(now, update.time)
      if (book.time !== null) report({ ready: true })
      env.invalidate()
    },
    (live) => report({ live }),
  )
  const stopTrades = env.feed.subscribeTrades!({ symbol: env.symbol }, (trades) => {
    tally.add(trades, { bid: book.bestBid(), ask: book.bestAsk() })
    changes.trade(trades)
    for (const trade of trades) now = Math.max(now, trade.time)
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

  // 没有新行情时成交也要按时自清：保留时长不是 0 就每 250 毫秒按本机时钟（和最近一条行情的时间取大的）清一次，清了才重画。
  const sweep = setInterval(() => {
    if (tally.retention > 0 && tally.prune(Math.max(now, env.now()))) env.invalidate()
  }, 250)

  const recenter = () => {
    anchor = null
    wheel = 0
  }

  return {
    view(next) {
      const previous = view
      view = next as DomView
      // 换了档距：滚到的那一行按价格换算到新档位上，不然同一个序号在新档距下是另一个价，一屏都是空的。
      if (anchor !== null && previous.step !== view.step) anchor = Math.round((anchor * previous.step) / view.step)
      // 改了保留时长就从现在重新算：一直累计时没记逐笔，补不回保留窗口里的那些。
      if (view.retention !== tally.retention) tally = new TradeTally(view.tick, view.retention)
    },
    resize(next) {
      size = next
    },
    input(input: PaintInput) {
      if (input.type === 'command') {
        if (input.name === DOM_CENTER) recenter()
        else if (input.name === DOM_CLEAR_TRADES) tally.clear()
        else if (input.name === DOM_RESTORE_TRADES) tally.restore()
        else if (input.name === DOM_RESET_PROFILE) tally.reset()
        else if (input.name === DOM_CLEAR_CHANGES) changes.clear()
        env.invalidate()
        return
      }
      if (input.type === 'dblclick') {
        recenter()
        env.invalidate()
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
      const middle = Math.floor(count / 2)
      const best = bestBidIndex(groupSide(book.bids, view.tick, view.step, 'bid'))
      if (anchor !== null && best !== null && view.autoCenter > 0 && Math.abs(anchor - middle - best) > view.autoCenter)
        recenter()
      tally.prune(now)
      if (anchor === null && best !== null) top = topForCenter(best, middle)
      else if (anchor !== null) top = anchor
      const rows = domRows({
        bids: book.bids,
        asks: book.asks,
        tally,
        changes,
        tick: view.tick,
        step: view.step,
        units: view.units,
        flow: view.flow,
        changeMode: view.changeMode,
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
        flow: view.flow,
        flowDisplay: view.flowDisplay,
        format: view.format,
        center: view.centerLine && { row: middle, ...view.centerLine },
      })
    },
    dispose() {
      clearInterval(sweep)
      stopDepth()
      stopTrades()
      clearInterval(summarizer)
    },
  }
}
