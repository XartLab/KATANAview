// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook } from '@katanaview/chart'
import { msg } from '@lingui/core/macro'
import type { Text } from '../../i18n/text'
import { bidBucket } from '../kit/toolbar/grouping'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint/paint-protocol'
import type { QuantityUnits } from '@katana-ui/react/quant/format'
import {
  CHART_HEIGHT,
  HEAD_HEIGHT,
  ROW_HEIGHT,
  drawBookDelta,
  hitLadder,
  layoutLadder,
  type BookDeltaPalette,
  type LadderLayout,
} from './book-delta-draw'
import {
  BUCKETS,
  bucketLabel,
  deltaRows,
  deltaTotals,
  deltaWindow,
  histogram,
  inUnits,
  liveBook,
  snapshotBook,
  type Book,
  type DeltaPeriod,
  type DeltaWindow,
} from './book-delta-model'

// 订单簿 Delta 在画图 Worker 里的那一半：先订实时盘口，再向数据源要时段里各格格初的那一本（12 本），
// 实时这本减去第一本就是每个价位的净变化。过了一个格界，就把那一刻的实时整本记成新的一格、丢掉最早的一格，不重新要；
// 一下过了好几格（例：电脑睡过一阵）、或者那一刻实时盘口没连着（手上那本是旧的）就重新要。时段、档位变了才重新要，
// 换单位只重画。要不到（出错、不全）过一阵再要；数据源在时段起点没有记录就直说，不拿空本去减。
// 最新价从逐笔来（打开时先拉最近一笔），涨跌时铺一下颜色。
// 行、滚动、回到中间跟市场深度一样；点一行在它下面展开直方图，再点一下收起。

export const BOOK_DELTA_PAINTER = 'bookDelta'
/** 主线程发来的命令：回到中间。 */
export const BOOK_DELTA_CENTER = 'center'

/** 主线程算好的画法参数：档位已按品种解析，颜色与字体已从 CSS 变量读出。 */
export type BookDeltaView = {
  /** 只有实时订阅的来源没有可查询的时段起点。 */
  liveOnly?: boolean
  period: DeltaPeriod
  units: QuantityUnits
  tick: number
  step: number
  /** 向数据源要历史时每侧要几档。只在重新要历史时读，价格小变不重新要。 */
  depth: number
  /** 价梯上价格的小数位；最新价的小数位。 */
  decimals: number
  lastDecimals: number
  palette: BookDeltaPalette
  font: string
  /** 直方图最后一格下面的字（「现在」）：Worker 里不翻译，主线程按界面语言给。 */
  nowLabel: string
}

/**
 * 回报给主线程：实时盘口到没到、连没连着，历史要到没有。missing 是数据源在时段起点没有记录，error 是要不到或不全；
 * 两种都由 message 说明。covered 为 false 时，时段起点那本没铺到现价附近（价格走远了），买一那一行变没变不知道。
 */
export type BookDeltaStatus = {
  since?: number
  type: 'status'
  ready: boolean
  live: boolean
  history: 'loading' | 'ready' | 'missing' | 'error'
  /** 说明：要翻的存描述符（Worker 里不翻译，主线程渲染时翻）；数据源给的原话是字符串。 */
  message?: Text
  covered: boolean
}

/** 多久看一次过没过格界。 */
const ROLL_CHECK_MS = 1000
/** 最新价涨跌后铺多久颜色。演示视频里一秒内就没了，具体多久量不出来。 */
export const FLASH_MS = 800
/** 历史要不到时，过多久再要。 */
export const RETRY_MS = 10_000

/** 时段、档位变了才重新要历史。 */
const sourceKey = (view: BookDeltaView) => `${view.period}:${view.tick}:${view.step}:${!!view.liveOnly}`

export function createBookDeltaPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as BookDeltaView
  let size = initialSize
  let book = new OrderBook()
  let key = sourceKey(view)
  let range: DeltaWindow = deltaWindow(view.period, env.now())
  /** 各格格初的那一本（数据源那一刻没有记录的是 null）；还没要到是 null。 */
  let snapshots: (Book | null)[] | null = null
  let request: AbortController | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  /** 用户滚过之后最上面一行的档位；null 表示跟着买一。 */
  let anchor: number | null = null
  let wheel = 0
  let top = 0
  let selected: number | null = null
  let hover: { x: number; y: number } | null = null
  let layout: LadderLayout = { rows: [], chart: null }
  let last: { price: number; direction: 1 | -1 | 0; at: number } | null = null
  let flashTimer: ReturnType<typeof setTimeout> | undefined
  const status: BookDeltaStatus = { type: 'status', ready: false, live: false, history: 'loading', covered: true }
  const report = (patch: Partial<BookDeltaStatus>) => {
    if (Object.entries(patch).every(([name, value]) => status[name as keyof BookDeltaStatus] === value)) return
    Object.assign(status, patch)
    env.report({ ...status })
  }

  const width = () => view.tick * view.step
  const live = () => liveBook(book.bids, book.asks, view.tick, view.step)

  /** 记下各格格初的那一本；第一本没有记录时整段算不出来，说清从哪一刻起才有。 */
  function settle(list: (Book | null)[]) {
    snapshots = list
    const first = list.findIndex((snapshot) => snapshot !== null)
    if (first === 0) report({ history: 'ready', message: undefined })
    else if (first < 0) report({ history: 'missing', message: msg`数据源这段时间没有订单簿记录。` })
    else
      report({
        history: 'missing',
        message: msg`数据源从 ${bucketLabel(range.start + first * range.step, false, view.nowLabel)} 起才有订单簿记录，选短一点的时段。`,
      })
    env.invalidate()
  }

  function fail(message: Text) {
    report({ history: 'error', message })
    retry = setTimeout(load, RETRY_MS)
  }

  // 缺少历史接口时只记录实际观察到的盘口。起点落在当前格内，之前的格保留为空。
  function beginLive() {
    if (book.time === null || snapshots || !view.liveOnly) return
    const baseline = live()
    if (!baseline) return
    snapshots = Array.from({ length: BUCKETS }, (_, i) => (i === BUCKETS - 1 ? baseline : null))
    report({ history: 'ready', since: env.now(), message: undefined })
  }

  function load() {
    request?.abort()
    clearTimeout(retry)
    const controller = (request = new AbortController())
    range = deltaWindow(view.period, env.now())
    snapshots = null
    const group = width()
    report({ history: 'loading', message: undefined })
    env.invalidate()
    if (view.liveOnly) {
      beginLive()
      return
    }
    env.feed.getDepthHistory!({
      symbol: env.symbol,
      start: range.start,
      end: range.start + (BUCKETS - 1) * range.step,
      step: range.step,
      group,
      depth: view.depth,
      signal: controller.signal,
    })
      .then((books) => {
        if (controller.signal.aborted) return
        // 不全：常见的是本机的钟比数据源快，刚过格界时数据源还没有最后那一刻；过一阵再要就有了。
        if (books.length !== BUCKETS) return fail(msg`订单簿历史不全：要 ${BUCKETS} 本，回来 ${books.length} 本。`)
        settle(books.map((snapshot) => snapshotBook(snapshot.bids, snapshot.asks, group)))
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) fail(error instanceof Error ? error.message : String(error))
      })
  }

  const stopDepth = env.feed.subscribeDepth!(
    { symbol: env.symbol },
    (update) => {
      book.apply(update)
      if (book.time !== null) report({ ready: true })
      beginLive()
      env.invalidate()
    },
    (connected) => {
      if (!connected && view.liveOnly) {
        book = new OrderBook()
        snapshots = null
        last = null
        report({ ready: false, history: 'loading', since: undefined })
        env.invalidate()
      }
      report({ live: connected })
    },
  )

  const setLast = (price: number) => {
    const moved = last !== null && price !== last.price
    const direction = moved ? (price > last!.price ? 1 : -1) : (last?.direction ?? 0)
    last = { price, direction, at: moved ? performance.now() : (last?.at ?? -Infinity) }
    if (moved) {
      clearTimeout(flashTimer)
      flashTimer = setTimeout(() => env.invalidate(), FLASH_MS)
    }
    env.invalidate()
  }
  const trades = new AbortController()
  const stopTrades =
    env.feed.subscribeTrades?.({ symbol: env.symbol }, (batch) => {
      if (batch.length) setLast(batch[batch.length - 1].price)
    }) ?? (() => {})
  env.feed.getTrades?.({ symbol: env.symbol, limit: 1, signal: trades.signal }).then(
    ([trade]) => {
      if (trade && last === null) setLast(trade.price)
    },
    () => {},
  )

  const roll = setInterval(() => {
    const current = Math.floor(env.now() / range.step) * range.step
    const lastStart = range.start + (BUCKETS - 1) * range.step
    if (current <= lastStart) return
    if (current === lastStart + range.step && snapshots && status.live && book.time !== null) {
      range = { start: range.start + range.step, step: range.step }
      const next = [...snapshots.slice(1), live()]
      if (view.liveOnly) {
        snapshots = next
        if (status.since !== undefined && range.start >= status.since) report({ since: undefined })
        env.invalidate()
      } else settle(next)
    } else {
      load()
    }
  }, ROLL_CHECK_MS)
  load()

  return {
    view(next) {
      const previous = view
      view = next as BookDeltaView
      // 换了档位：档位序号的意思变了，点开的那一行、滚到的位置都作废。
      if (view.tick !== previous.tick || view.step !== previous.step) {
        selected = null
        anchor = null
        wheel = 0
      }
      if (sourceKey(view) !== key) {
        key = sourceKey(view)
        load()
      }
      env.invalidate()
    },
    resize(next) {
      size = next
    },
    input(input: PaintInput) {
      if (input.type === 'command') {
        if (input.name === BOOK_DELTA_CENTER) {
          anchor = null
          wheel = 0
          env.invalidate()
        }
        return
      }
      if (input.type === 'wheel') {
        // 照市场深度：按像素累计，满一行挪一行；往下滚看更低的价。第一次滚就从「跟着买一」切到「停在这里」。
        wheel += input.deltaY
        const rows = Math.trunc(wheel / ROW_HEIGHT)
        if (rows === 0) return
        wheel -= rows * ROW_HEIGHT
        anchor = (anchor ?? top) - rows
        env.invalidate()
        return
      }
      if (input.type !== 'pointer') return
      if (input.phase === 'leave') {
        hover = null
      } else {
        hover = { x: input.x, y: input.y }
        if (input.phase === 'down') {
          const hit = hitLadder(layout, input.x, input.y, size.width)
          if (hit?.type === 'row') {
            selected = selected === hit.index ? null : hit.index
            // 点开的是靠底的一行、直方图放不下：往下翻几行，让直方图整块露出来，但点的那一行不翻出画面。
            // 位置按收起原来那块直方图之后算（点的行在它下面时会往上挪一块）。
            const entry = layout.rows.find(({ row }) => row.index === selected)
            if (entry) {
              const y = entry.y - (layout.chart && entry.y > layout.chart.y ? CHART_HEIGHT : 0)
              const rows = Math.min(
                (y - HEAD_HEIGHT) / ROW_HEIGHT,
                Math.ceil((y + ROW_HEIGHT + CHART_HEIGHT - size.height) / ROW_HEIGHT),
              )
              if (rows > 0) anchor = (anchor ?? top) - rows
            }
          }
        }
      }
      env.invalidate()
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const count = Math.ceil((size.height - HEAD_HEIGHT) / ROW_HEIGHT)
      const bid = book.bestBid()
      const best = bid === null ? null : bidBucket(Math.round(bid / view.tick), view.step)
      if (anchor === null && best !== null) top = best + Math.floor(count / 2)
      else if (anchor !== null) top = anchor
      const now = live()
      const start = (view.liveOnly ? snapshots?.find((snapshot) => snapshot !== null) : snapshots?.[0]) ?? null
      const rows =
        best === null
          ? []
          : deltaRows({
              now,
              start,
              top,
              count,
              width: width(),
              units: view.units,
              best,
            })
      report({ covered: !start || best === null || (best >= start.low && best <= start.high) })
      layout = layoutLadder(rows, selected, size.height)
      const open = layout.chart
      const chart =
        open && snapshots
          ? {
              values: histogram(snapshots, now, open.index).map((value) =>
                value === null ? null : inUnits(value, open.index * width(), view.units),
              ),
              starts: snapshots.map((snapshot, i) =>
                snapshot
                  ? Math.max(status.since ?? range.start, range.start + i * range.step)
                  : range.start + i * range.step,
              ),
            }
          : null
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      drawBookDelta(g, layout, {
        width: size.width,
        height: size.height,
        palette: view.palette,
        font: view.font,
        decimals: view.decimals,
        lastDecimals: view.lastDecimals,
        units: view.units,
        nowLabel: view.nowLabel,
        hover,
        selected,
        chart,
        totals: deltaTotals(start, now, width(), view.units),
        last: last && { price: last.price, direction: last.direction, flash: performance.now() - last.at < FLASH_MS },
      })
    },
    dispose() {
      request?.abort()
      trades.abort()
      stopDepth()
      stopTrades()
      clearInterval(roll)
      clearTimeout(flashTimer)
      clearTimeout(retry)
    },
  }
}
