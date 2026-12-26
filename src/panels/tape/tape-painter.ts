// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook, type Trade } from '@katanaview/chart'
import { CLEAR_COMMAND } from '../kit/toolbar/clear-command'
import type { PaintSize, Painter, PainterEnv } from '../kit/paint/paint-protocol'
import { alertMatches, firstAlert, type TapeAlert } from '../kit/alerts/tape-alert-model'
import { drawTape, layoutTapeColumns, type BestLevel, type TapePalette } from './tape-draw'
import {
  RECENT,
  emptyMeter,
  filterRows,
  inRange,
  mergeTrades,
  meterAdd,
  meterRate,
  meterStrength,
  quantityOf,
  recentStats,
  tapeRows,
  type TapeRow,
} from '../kit/tape-model'
import type { TapeView } from './tape-settings'

// 逐笔成交带在画图 Worker 里的那一半：先订实时成交、同时拉最近 RECENT 笔历史，按 id 去重合并（跟图表接数据源的做法一样，
// 先订再拉，不漏）；有新成交或设置变了才重画。速率每半秒算一次，跟筛选后有没有剩下的一起回报给主线程。
// 冻结（ATAS 的 Freeze）：画面停在冻结那一刻，成交照收、速率照算，解冻接上最新的。清空（Reset / Ctrl+R）：清掉全部成交，设置不动。
// 提醒：合提醒的行铺底色；实时进来的成交合了要响的提醒，回报一次 alert（同一批里每条提醒最多一次），主线程放提示音。
// 打开时拉的历史不响。速率与买方强弱跟速率一起每半秒回报。

export const TAPE_PAINTER = 'tape'

/** 主线程算好的画法参数：设置解析出的显示参数，加上从 CSS 变量读出的颜色、字体，与价格小数位、冻没冻结、开着的提醒。 */
export type TapePaintView = TapeView & {
  palette: TapePalette
  font: string
  decimals: number
  frozen: boolean
  alerts: readonly TapeAlert[]
  /** 钉住的卖一、买一两行写的字（画线程里没有界面语言，主线程翻好传来）。 */
  bestLabels: { ask: string; bid: string }
}

/** 读屏摘要里的一笔成交。 */
export type TapeSummaryTrade = { time: number; side: Trade['side']; price: number; amount: number }

/** 回报给主线程：有没有成交、是不是全被筛掉了、每秒几笔与买的占比（还没有成交时是 null）、最近 3 笔（读屏摘要，最新的在前，没变不报）。 */
export type TapeStatus = {
  type: 'status'
  ready: boolean
  filteredOut: boolean
  rate: number | null
  strength: number | null
  recent: readonly TapeSummaryTrade[]
}
/** 实时成交合了一条要响的提醒。 */
export type TapeAlertEvent = { type: 'alert'; id: string; tone: TapeAlert['tone'] }

const RATE_EVERY_MS = 500

export function createTapePainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as TapePaintView
  let size = initialSize
  let trades: Trade[] = []
  /** 冻结那一刻的成交（成交对象不会再改，留住数组就够）。 */
  let frozen: Trade[] | null = null
  const status: TapeStatus = {
    type: 'status',
    ready: false,
    filteredOut: false,
    rate: null,
    strength: null,
    recent: [],
  }
  const report = (patch: Partial<TapeStatus>) => {
    if (Object.entries(patch).every(([key, value]) => status[key as keyof TapeStatus] === value)) return
    Object.assign(status, patch)
    env.report({ ...status })
  }
  /** 速率与买方强弱的计数（不受只留 MAX_TRADES 笔的限制）；上次清空的时刻，速率从这儿开始数。 */
  let meter = emptyMeter()
  let clearedAt = -Infinity

  /** 收进一批（时间升序），返回真正新的那些（按 id 去掉已有的、这一批里重的）。 */
  const take = (incoming: readonly Trade[]): Trade[] => {
    const known = new Set(trades.map((trade) => trade.id))
    const fresh = incoming.filter((trade) => !known.has(trade.id) && (known.add(trade.id), true))
    if (fresh.length === 0) return fresh
    trades = mergeTrades(trades, fresh)
    meterAdd(meter, fresh, view.strengthHalfLifeMs)
    report({ ready: true })
    if (!frozen) env.invalidate()
    return fresh
  }

  /** 画面上的行（筛选之后）、每一行所在的那一单、每一笔所在的那一行：画与响提醒用同一份。 */
  const layout = (source: readonly Trade[]) => {
    const orders = new Map<string, TapeRow>()
    const rowOf = new Map<string, TapeRow>()
    const rows = tapeRows(source, view.cumulative, rowOf)
    // 提醒要按「累计成交」看时，还要知道每一行所在的那一单（画面没合成时另合一遍）。
    if (view.cumulative) for (const [id, row] of rowOf) orders.set(id, row)
    else if (view.alerts.some((alert) => alert.mode === 'cumulative')) tapeRows(source, true, orders)
    const range = view.cumulative ? { min: view.cumulativeMin, max: view.cumulativeMax } : null
    const visible = filterRows(rows, {
      side: view.side,
      minNotional: view.minNotional,
      level1BidMin: view.level1BidMin,
      level1AskMin: view.level1AskMin,
      units: view.units,
      range,
    })
    const orderOf = (row: TapeRow) => orders.get(row.id) ?? row
    return { rows, visible, rowOf, orderOf }
  }

  /** 新进来的成交里，有没有落在画面上、合了要响的提醒的行（同一批里每条提醒最多响一次）。 */
  const ring = (fresh: readonly Trade[]) => {
    const loud = view.alerts.filter((alert) => alert.sound)
    if (loud.length === 0 || fresh.length === 0) return
    const { visible, rowOf, orderOf } = layout(trades)
    const shown = new Set(visible)
    const touched = new Set<TapeRow>()
    for (const trade of fresh) {
      const row = rowOf.get(trade.id)
      if (row && shown.has(row)) touched.add(row)
    }
    for (const alert of loud) {
      for (const row of touched) {
        if (!alertMatches(alert, row, orderOf(row), view.units)) continue
        env.report({ type: 'alert', id: alert.id, tone: alert.tone } satisfies TapeAlertEvent)
        break
      }
    }
  }

  const abort = new AbortController()
  let pending: Trade[] | null = []
  /** 历史回来之前就清空了：历史不要了，只接着收实时的。 */
  let discardHistory = false
  const stop = env.feed.subscribeTrades!({ symbol: env.symbol }, (batch) => {
    if (pending) pending.push(...batch)
    else ring(take(batch))
  })
  const history = env.feed.getTrades
    ? env.feed.getTrades({ symbol: env.symbol, limit: RECENT, signal: abort.signal })
    : Promise.resolve([])
  const settle = (past: readonly Trade[]) => {
    const queued = pending ?? []
    pending = null
    take([...(discardHistory ? [] : past), ...queued])
  }
  history.then(settle, () => settle([]))
  let recentKey = '[]'

  // 当前买一卖一：显示打开且数据源有盘口才订（关着不占带宽），关了就退订；冻结时停在冻结那一刻。
  const book = new OrderBook()
  let stopDepth: (() => void) | null = null
  let frozenBest: { ask: BestLevel | null; bid: BestLevel | null } | null = null
  const bestNow = () => {
    const ask = book.bestAsk()
    const bid = book.bestBid()
    return {
      ask: ask === null ? null : { price: ask, size: book.asks.get(ask) ?? 0 },
      bid: bid === null ? null : { price: bid, size: book.bids.get(bid) ?? 0 },
    }
  }
  const syncDepth = () => {
    const want = view.showBest && env.feed.subscribeDepth !== undefined
    if (want && !stopDepth) {
      stopDepth = env.feed.subscribeDepth!({ symbol: env.symbol }, (update) => {
        book.apply(update)
        if (!frozen) env.invalidate()
      })
    } else if (!want && stopDepth) {
      stopDepth()
      stopDepth = null
      book.bids.clear()
      book.asks.clear()
      book.time = null
    }
  }
  syncDepth()
  const timer = setInterval(() => {
    const now = env.now()
    const strength = view.showStrength ? meterStrength(meter, now, view.strengthHalfLifeMs) : null
    report({
      rate: trades.length ? Math.round(meterRate(meter, now, clearedAt, view.speedWindowMs) * 10) / 10 : null,
      strength: strength === null ? null : Math.round(strength * 100) / 100,
    })
    // 最近 3 笔：每 RATE_EVERY_MS 看一眼，变了才报（主线程再按 1 秒限频写 DOM）。
    const recent = (frozen ?? trades)
      .slice(0, 3)
      .map(({ time, side, price, amount }) => ({ time, side, price, amount }))
    const key = JSON.stringify(recent)
    if (key !== recentKey) {
      recentKey = key
      report({ recent })
    }
  }, RATE_EVERY_MS)

  /** 单笔高亮：不累计、下限大于 0 时，量在范围里的那一行。 */
  const marked = (row: TapeRow) =>
    !view.cumulative &&
    view.separatedMin > 0 &&
    inRange(quantityOf(row, view.units), view.separatedMin, view.separatedMax)

  return {
    view(next) {
      const previous = view
      view = next as TapePaintView
      // 半衰期改了：用手上的成交重算一遍强弱（更早的已经不在了，算到哪儿是哪儿）。
      if (view.strengthHalfLifeMs !== previous.strengthHalfLifeMs) {
        const stamps = meter
        meter = emptyMeter()
        meterAdd(meter, [...trades].reverse(), view.strengthHalfLifeMs)
        meter.stamps = stamps.stamps
        meter.head = stamps.head
      }
      syncDepth()
      if (view.frozen && !frozen) {
        frozen = trades
        frozenBest = bestNow()
      }
      if (!view.frozen) {
        frozen = null
        frozenBest = null
      }
      env.invalidate()
    },
    resize(next) {
      size = next
    },
    input(input) {
      if (input.type !== 'command' || input.name !== CLEAR_COMMAND) return
      trades = []
      meter = emptyMeter()
      clearedAt = env.now()
      if (frozen) frozen = []
      if (pending) {
        pending = []
        discardHistory = true
      }
      report({ rate: null, strength: null })
      env.invalidate()
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const { rows, visible, orderOf } = layout(frozen ?? trades)
      const alertOf = view.alerts.length
        ? (row: TapeRow) => firstAlert(view.alerts, row, orderOf(row), view.units)
        : undefined
      const { average, max } = recentStats(rows)
      report({ filteredOut: rows.length > 0 && visible.length === 0 })
      // 不透明画布：Chrome 才给文字做子像素抗锯齿（跟页面文字一样清楚），透明画布只有灰度抗锯齿。
      const g = env.canvas.getContext('2d', { alpha: false })!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      // 文字对齐整像素要知道像素比（tape-draw）。
      Object.assign(g, { ratio: size.ratio })
      drawTape(g, visible, layoutTapeColumns(view.columns, size.width), {
        width: size.width,
        height: size.height,
        rowHeight: view.rowHeight,
        palette: view.palette,
        units: view.units,
        size: view.size,
        decimals: view.priceDigits ?? view.decimals,
        milliseconds: view.milliseconds,
        previousLevel1: view.previousLevel1,
        average,
        max,
        font: view.font,
        marked,
        alertOf,
        best: stopDepth ? (frozenBest ?? bestNow()) : undefined,
        bestLabels: view.bestLabels,
      })
    },
    dispose() {
      abort.abort()
      stop()
      stopDepth?.()
      clearInterval(timer)
    },
  }
}
