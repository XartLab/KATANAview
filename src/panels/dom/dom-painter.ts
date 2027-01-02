// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook, type DepthUpdate, type Trade } from '@katanaview/chart'
import { bookStream, OrderEventBook, type OrderBookTexts } from '@katanaview/market/order-events'
import type { TradingDayClock } from '@katanaview/market/rules'
import { askBucket, bidBucket, groupSide } from '../kit/toolbar/grouping'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint/paint-protocol'
import type { ColumnState, Settings } from '../kit/types'
import { domGrid } from './dom-layout'
import { DomSignals } from './dom-signals'
import {
  ROW_HEIGHT,
  DOM_ACTION_COLUMNS,
  drawDom,
  layoutDomColumns,
  type CenterLine,
  type DomColumnId,
  type DomPalette,
  type FlowDisplay,
} from './dom-draw'
import type { DomPosition } from './dom-position'
import {
  clickOrder,
  clickStop,
  moved,
  CANCEL_ZONE,
  mineByIndex,
  type DomAction,
  type DomOrderMark,
} from '../ledger-tables/click-orders'
import {
  DepthChanges,
  TradeTally,
  bestBidIndex,
  depthPressure,
  distanceFromMid,
  domRows,
  formatAmount,
  midPrice,
  topForCenter,
  type AmountFormat,
  type ChangeMode,
  type DepthMode,
  type FlowMode,
  type Units,
  type MineCell,
} from '../kit/market/dom-model'

// 市场深度在画图 Worker 里的那一半：订阅盘口与逐笔、记住翻到哪、按调度器的节奏画（主线程只留列头与输入转发）。
// 照 OpenMarket：上下滚动看远处的档位，「回到中间」让买一回到中间那一行；没滚过时一直跟着买一走。
// 照 ATAS 的 Auto-Center：滚过之后买一离中间那一行超过设定的行数，自动回到中间；双击也回到中间（双击价格列居中）。

export const DOM_PAINTER = 'dom'

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** 主线程算好的画法参数：档位已按品种解析，颜色与字体已从 CSS 变量读出。 */
export type DomView = {
  simOrders?: boolean
  ordersSource?: { day: TradingDayClock; texts: OrderBookTexts }
  linkedTop?: number | undefined
  signalSettings?: Settings
  bestHeight?: number
  pairTrades?: boolean
  runningDelta?: boolean
  rowHeight?: number
  edgeAmounts?: boolean
  pressureLine?: boolean
  centerOn?: 'bid' | 'last'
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
  /** 买单、卖单两列写单档还是累计。 */
  depth: DepthMode
  format: AmountFormat
  /** 中心线的粗细与颜色（空串用主题色）；null 不画。 */
  centerLine: CenterLine | null
  /** 滚过之后买一离中间超过几行就自动回中；0 不自动。 */
  autoCenter: number
  /** 点价下单（#1700）：有账户时带着我们自己的挂单（画在「我的挂单」列）；interactive 是能撤能拖（没连上时挂单照画、不能动）；placeable 是能点价下新单（交易锁锁着时是 false：撤单与改价照旧，由网关按风险变化放行或拒，#1702）；null 是没有账户，盘口只看。 */
  trade?: {
    account?: string
    orders: readonly DomOrderMark[]
    interactive: boolean
    placeable: boolean
    forceStop?: boolean
  } | null
  /** 这个品种上的持仓（#1732 F8，价格列的标记与「盈亏」列）；没有是 null。 */
  position?: DomPosition | null
}

/** 最优买卖价与量（读屏摘要用；没有那一侧的挂单是 null）。 */
export type DomSummary = { bid: [price: number, amount: number] | null; ask: [price: number, amount: number] | null }

/**
 * 回报给主线程：盘口到没到、实时订阅连没连着、最优买卖价量（读屏摘要，每秒最多报一次，没变不报）、
 * 最近一个点价动作（点、撤、拖；seq 加一才是新的）。
 */
export type DomStatus = {
  queueReady?: boolean
  ahead?: Record<string, { count: number; qty: number }>
  orderNotice?: string | null
  centerPrice?: number
  alarm?: number
  signalTotal?: string
  ready: boolean
  live: boolean
  summary: DomSummary | null
  act?: DomAction | null
  /** 指针停着那一档距中间价的百分比，连同读数该摆的位置（CSS 像素，相对画布）；指针不在梯子上、没有买一或卖一时是 null。 */
  hover?: DomHover | null
  /** 净买卖压力：当前画出来的那些档里买量占（买 + 卖）的整数百分比；一边挂单都没有是 null。 */
  pressure?: number | null
  /** 底栏的买量、卖量合计（照 TradingView 盘口底部的 Bid size / Ask size）：跟压力条同一个范围，按格子的写法写好；没有是空串。 */
  bidTotal?: string
  askTotal?: string
  /** 是不是跟着买一走（底栏的锁）：滚过、或点锁解开以后是 false。 */
  follow?: boolean
}

/** 悬停读数：percent 是距中间价的百分比；left / right 是价格列的左右边（读数贴在它旁边）；y 是读数的上边。 */
export type DomHover = {
  lot?: { id: string; priority: number; remaining: number; price: number; side: string }
  order?: { side: string; kind: string; price: string }
  price: number
  percent: number
  left: number
  right: number
  y: number
}

/** 读数条的高度（CSS 像素，跟 panel.css 的 .kc-dom-hover 一致）：竖直方向跟指着的那一行居中。 */
export const HOVER_READOUT_HEIGHT = 22

/** 读屏摘要多久采一次（毫秒）。 */
export const DOM_SUMMARY_MS = 1000

export const DOM_LOCATE = 'locate-order:'
export const DOM_CENTER = 'center'
/** 清空主动买卖与最新成交（ATAS 的 Clear Current Trades）。 */
export const DOM_CLEAR_TRADES = 'clear-trades'
/** 恢复清空前的主动买卖（ATAS 直方轮廓的 R）。 */
export const DOM_RESTORE_TRADES = 'restore-trades'
/** 重置轮廓：清空主动买卖并丢掉恢复点（ATAS 的 Reset Volume Profile）。 */
export const DOM_RESET_PROFILE = 'reset-profile'
/** 清空挂单增减（ATAS 的 Clear Depth Changes）；增减与成交列也一起清。 */
export const DOM_CLEAR_CHANGES = 'clear-changes'
/** 停在现在这一屏，不再跟着买一走（底栏的锁解开）。 */
export const DOM_UNFOLLOW = 'unfollow'

export function createDomPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as DomView
  let rowHeight = view.rowHeight || ROW_HEIGHT
  let grid = domGrid(rowHeight, rowHeight, -1)
  let locked = false
  const signals = new DomSignals()
  let size = initialSize
  let book = new OrderBook()
  let disposed = false
  let waitingSnapshot = false
  let signalWake = Infinity
  let summaryKey = ''
  let tally = new TradeTally(view.tick, view.retention)
  const changes = new DepthChanges(view.tick)
  /** 最近一条盘口或成交的交易所时间：自清按它算，不按本机时钟（回放、测试车道拨时间时也对）。 */
  let now = 0
  /** 用户滚过之后最上面一行的档位；null 表示跟着买一。 */
  let anchor: number | null = null
  let wheel = 0
  let top = 0
  let linkedHoverPrice: number | null = null
  const status: DomStatus = {
    ready: false,
    live: false,
    summary: null,
    act: null,
    hover: null,
    pressure: null,
    bidTotal: '',
    askTotal: '',
    follow: true,
  }
  const report = (patch: Partial<DomStatus>) => {
    if (Object.entries(patch).every(([key, value]) => status[key as keyof DomStatus] === value)) return
    Object.assign(status, patch)
    env.report({ ...status })
  }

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
    const time = Math.max(now, env.now())
    if ((tally.retention > 0 && tally.prune(time)) || time >= signalWake) {
      signalWake = Infinity
      env.invalidate()
    }
  }, 250)

  const recenter = () => {
    locked = false
    anchor = null
    wheel = 0
  }

  const centerCommand = () => {
    recenter()
    if (view.linkedTop === undefined) return
    const price = tally.last ? tally.last.ticks * view.tick : (book.bestBid() ?? book.bestAsk())
    // 只回报这次指令，不能存进持续回报的状态，否则行情一更新又会把用户拉回去。
    if (price != null) env.report({ ...status, centerPrice: price })
  }

  // ---- 点价下单（#1700）：Worker 只管把指针翻成「哪一档、哪一列」，点哪里下什么单由主线程决定（dom-orders.ts） ----
  let mine: ReadonlyMap<number, MineCell> = mineByIndex(view.trade?.orders ?? [], view.step)
  let hover: number | null = null
  /** 指针在梯子上的位置（CSS 像素，相对画布）；换算成哪一档在画的时候做，滚轮把别的档滚到指针下也跟得上。 */
  let cursor: { x: number; y: number; ctrl: boolean } | null = null
  let hoverKey = ''
  /** 在我们的挂单上按下、可能要拖：ids 是那一行的委托，from 是原来的档，to 是现在指着的档。 */
  let drag: { ids: string[]; from: number; to: number } | null = null
  /** 在别处按下、等松开时确认还在同一档才算点。 */
  let pending: { index: number; column: DomColumnId; x: number; y: number; stop: boolean } | null = null
  // 两条订阅可以各自掉线。先声明所有指针状态，再注册可能立即回调的订阅。
  const clearActivity = () => {
    tally.reset()
    changes.clear()
    signals.reset()
    signalWake = Infinity
  }
  const sim = view.simOrders && env.symbol === 'SIM1USDT-PERP.SIM'
  let orders: OrderEventBook | null = null
  let queues: ReturnType<typeof groupOrders> | undefined
  let queueStep = 0
  // 只认撮合簿中的账户委托号。合档不改变同价 FIFO，尚未入簿的单不显示前量。
  const updateAhead = () => {
    const ahead: NonNullable<DomStatus['ahead']> = Object.create(null)
    for (const mark of view.trade?.orders ?? []) {
      const index = (mark.side === 'buy' ? bidBucket : askBucket)(mark.ticks, view.step)
      let count = 0,
        qty = 0
      for (const order of queues?.get(index) ?? []) {
        if (order.side !== mark.side || Math.round(order.price / view.tick) !== mark.ticks) continue
        if (order.id === 'P:' + mark.id) {
          ahead[mark.id] = { count, qty }
          break
        }
        count++
        qty += order.remaining
      }
    }
    if (JSON.stringify(status.ahead) !== JSON.stringify(ahead)) report({ ahead })
  }
  const onDepth = (update: DepthUpdate) => {
    queues = undefined
    if (disposed || (!update.snapshot && book.time === null)) return
    if (sim) {
      if (update.snapshot) {
        report({ ahead: undefined })
        orders = update.orderEvents ? new OrderEventBook() : null
        changes.clear()
      }
      if (update.orderEvents && orders) {
        orders.apply(update.orderEvents)
        if (!update.snapshot) changes.recordOrders(update.orderEvents)
      }
      report({ queueReady: !!orders })
    }
    if (view.signalSettings) signals.depth(book, update)
    if (!sim || !orders) changes.record(book, update)
    book.apply(update)
    waitingSnapshot = false
    now = Math.max(now, update.time)
    report({ ready: true })
    env.invalidate()
  }
  const depthStatus = (live: boolean) => {
    if (disposed) return
    if (live) {
      report({ live })
      return
    }
    // 断线后的增量没有基准，丢掉旧快照和停留其上的动作，等下一份整本。
    waitingSnapshot = true
    if (sim) {
      orders = null
      queues = undefined
      report({ queueReady: false, ahead: undefined })
    }
    book = new OrderBook()
    now = 0
    clearActivity()
    summaryKey = ''
    hoverKey = ''
    cursor = hover = drag = pending = null
    recenter()
    report({
      ready: false,
      live: false,
      summary: null,
      act: null,
      hover: null,
      pressure: null,
      bidTotal: '',
      askTotal: '',
      follow: true,
      ...(status.signalTotal ? { signalTotal: '' } : {}),
    })
    env.invalidate()
  }
  const onTrades = (trades: readonly Trade[]) => {
    if (disposed || waitingSnapshot) return
    if (view.signalSettings) signals.trades(trades)
    tally.add(trades, { bid: book.bestBid(), ask: book.bestAsk() })
    if (!sim || !orders) changes.trade(trades)
    for (const trade of trades) now = Math.max(now, trade.time)
    env.invalidate()
  }
  const tradeStatus = (live: boolean) => {
    if (disposed || live) return
    clearActivity()
    if (status.signalTotal) report({ signalTotal: '' })
    env.invalidate()
  }
  const { getOrderEvents, subscribeOrderEvents } = env.feed
  let stop: () => void
  if (view.ordersSource && getOrderEvents && subscribeOrderEvents) {
    const { day, texts } = view.ordersSource
    stop = bookStream(
      { getOrderEvents: getOrderEvents.bind(env.feed), subscribeOrderEvents: subscribeOrderEvents.bind(env.feed) },
      env.symbol,
      env.now,
      day,
      texts,
      {
        built(state, _history, queued) {
          orders = state.current
          onDepth(orders.snapshot() ?? { time: env.now(), snapshot: true, bids: [], asks: [] })
          onTrades(queued.trades)
        },
        step(step, current) {
          orders = current
          if (step.depth) onDepth(step.depth)
          onTrades(step.trades)
        },
        cleared() {
          orders = null
          queues = undefined
          depthStatus(false)
        },
        status(live, message) {
          report({ live, orderNotice: message ?? null })
        },
      },
    )
  } else {
    const stopDepth = env.feed.subscribeDepth!(
      {
        symbol: env.symbol,
        ...(sim ? { withOrders: true, ...(view.trade?.account ? { paperAccount: view.trade.account } : {}) } : {}),
      },
      onDepth,
      depthStatus,
    )
    const stopTrades = env.feed.subscribeTrades!({ symbol: env.symbol }, onTrades, tradeStatus)
    stop = () => {
      stopDepth()
      stopTrades()
    }
  }
  let seq = 0
  const emit = (act: DistributiveOmit<DomAction, 'seq'>) => {
    seq += 1
    report({ act: { seq, ...(view.trade?.account ? { account: view.trade.account } : {}), ...act } as DomAction })
  }
  const hit = (x: number, y: number): { index: number; column: DomColumnId; x: number; width: number } | null => {
    if (y < 0 || x < 0 || x > size.width) return null
    const index = top - grid.indexAt(y)
    const column = layoutDomColumns(view.columns, size.width).find((item) => x >= item.x && x < item.x + item.width)
    return column ? { index, column: column.id, x: column.x, width: column.width } : null
  }
  const touch = () => ({
    bidTicks: book.bestBid() === null ? null : Math.round(book.bestBid()! / view.tick),
    askTicks: book.bestAsk() === null ? null : Math.round(book.bestAsk()! / view.tick),
  })
  const pointer = (input: Extract<PaintInput, { type: 'pointer' }>) => {
    const previousColumn = cursor && hit(cursor.x, cursor.y)?.column
    const rowBefore = cursor ? grid.indexAt(cursor.y) : null
    if (input.phase === 'leave') cursor = null
    else if (input.phase === 'move' || input.phase === 'down') cursor = { x: input.x, y: input.y, ctrl: !!input.ctrl }
    if (previousColumn === 'mbo' || (cursor && hit(cursor.x, cursor.y)?.column === 'mbo')) env.invalidate()
    // 读数只跟着「指着哪一档」变：换了一档或进出梯子才重画，指针在同一档里挪不重画。
    if ((cursor ? grid.indexAt(cursor.y) : null) !== rowBefore) env.invalidate()
    if (!status.ready || !view.trade?.interactive) {
      drag = null
      pending = null
      if (hover !== null) {
        hover = null
        env.invalidate()
      }
      return
    }
    const cellHit = hit(input.x, input.y)
    const at =
      cellHit && DOM_ACTION_COLUMNS.includes(cellHit.column) && !(view.pairTrades && cellHit.column === 'buys')
        ? cellHit
        : null
    if (input.phase === 'leave') {
      hover = null
      env.invalidate()
      return
    }
    if (input.phase === 'move') {
      const next = at?.index ?? null
      if (pending && moved(pending, input)) pending = null
      const changed = next !== hover || previousColumn !== at?.column
      hover = next
      if (drag && at) drag.to = at.index
      if (changed || drag) env.invalidate()
      return
    }
    if (input.phase === 'down') {
      pending = null
      if (!at) return
      if (input.button === 'secondary' && at.column !== 'bids' && at.column !== 'asks' && at.column !== 'mine') return
      const cell = mine.get(at.index)
      // 中键或 Ctrl+点：撤这一档的全部挂单（有挂单才撤，没有的格子不当点价下单）
      if (input.button === 'middle' || input.ctrl === true || (input.button === 'secondary' && at.column === 'mine')) {
        if (cell) emit({ type: 'cancel', ids: cell.ids })
        return
      }
      if (at.column === 'mine' && cell) {
        if (input.x >= at.x + at.width - CANCEL_ZONE) emit({ type: 'cancel', ids: cell.ids })
        else drag = { ids: cell.ids, from: at.index, to: at.index }
        return
      }
      if (view.trade.placeable)
        pending = {
          index: at.index,
          column: at.column,
          x: input.x,
          y: input.y,
          stop: input.button === 'secondary' || !!view.trade.forceStop,
        }
      return
    }
    // up
    const done = drag
    const click = pending
    drag = null
    pending = null
    env.invalidate()
    if (done) {
      if (at && done.to !== done.from) emit({ type: 'move', ids: done.ids, ticks: done.to * view.step })
      return
    }
    if (
      click &&
      at &&
      !moved(click, input) &&
      at.index === click.index &&
      at.column === click.column &&
      view.trade.placeable
    ) {
      const point = { ticks: click.index * view.step, column: click.column, ...touch() }
      const chosen = click.stop ? clickStop(point) : null
      emit({
        type: 'place',
        ...point,
        ...(chosen ? { requireValidStop: true, chosen } : {}),
      })
    }
  }

  return {
    view(next) {
      const previous = view
      view = next as DomView
      if (previous.trade?.account !== view.trade?.account) {
        report({ ahead: undefined })
      }
      if (
        !view.trade?.interactive ||
        previous.trade?.account !== view.trade?.account ||
        previous.step !== view.step ||
        previous.linkedTop !== view.linkedTop ||
        previous.rowHeight !== view.rowHeight
      ) {
        pending = null
        drag = null
        hover = null
      }
      rowHeight = view.rowHeight || ROW_HEIGHT
      mine = mineByIndex(view.trade?.orders ?? [], view.step)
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
        if (input.name === 'cancel-gesture') {
          pending = null
          drag = null
        } else if (input.name === DOM_CENTER) centerCommand()
        else if (input.name.startsWith(DOM_LOCATE)) {
          const id = input.name.slice(DOM_LOCATE.length)
          const mark = view.trade?.orders.find((order) => order.id === id)
          if (!mark) return
          if (view.linkedTop !== undefined) env.report({ ...status, centerPrice: mark.ticks * view.tick })
          else {
            const index = (mark.side === 'buy' ? bidBucket : askBucket)(mark.ticks, view.step)
            anchor = topForCenter(index, Math.floor(Math.ceil(size.height / rowHeight) / 2))
            locked = true
            wheel = 0
          }
        } else if (input.name === DOM_CLEAR_TRADES) tally.clear()
        else if (input.name === DOM_RESTORE_TRADES) tally.restore()
        else if (input.name === DOM_RESET_PROFILE) {
          tally.reset()
          signals.reset()
        } else if (input.name === DOM_CLEAR_CHANGES) changes.clear()
        else if (input.name === DOM_UNFOLLOW) {
          locked = true
          anchor ??= top
        }
        env.invalidate()
        return
      }
      if (input.type === 'hoverPrice') {
        if (input.price === linkedHoverPrice) return
        linkedHoverPrice = input.price
        env.invalidate()
        return
      }
      if (input.type === 'pointer') return pointer(input)
      if (input.type === 'dblclick') {
        centerCommand()
        env.invalidate()
        return
      }
      if (input.type !== 'wheel') return
      // 滚轮：按像素累计，满一行挪一行；往下滚看更低的价。第一次滚就从「跟着买一」切到「停在这里」。
      wheel += input.deltaY
      const rows = Math.trunc(wheel / rowHeight)
      if (rows === 0) return
      wheel -= rows * rowHeight
      anchor = (anchor ?? top) - rows
      env.invalidate()
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const count = Math.ceil(size.height / rowHeight)
      const middle = Math.floor(count / 2)
      const best = bestBidIndex(groupSide(book.bids, view.tick, view.step, 'bid'))
      tally.prune(now)
      const last = tally.last
      const center =
        view.centerOn === 'last' && last ? (last.side === 'buy' ? askBucket : bidBucket)(last.ticks, view.step) : best
      if (
        anchor !== null &&
        center !== null &&
        !locked &&
        view.autoCenter > 0 &&
        Math.abs(anchor - middle - center) > view.autoCenter
      )
        recenter()
      if (view.linkedTop !== undefined) top = view.linkedTop
      else if (anchor === null && center !== null) top = topForCenter(center, middle)
      else if (anchor !== null) top = anchor
      grid = domGrid(rowHeight, view.bestHeight ?? rowHeight, best === null ? -1 : top - best)
      const rows = domRows({
        totalColumn: view.columns.some((c) => c.id === 'total' && c.visible),
        bids: orders?.bids ?? book.bids,
        asks: orders?.asks ?? book.asks,
        tally,
        changes,
        tick: view.tick,
        step: view.step,
        units: view.units,
        flow: view.flow,
        changeMode: view.changeMode,
        depth: view.depth,
        top,
        count: Math.min(count, grid.indexAt(size.height - 1) + 1),
        mine,
      })
      // 指针停着那一档距中间价（中间价 = (最优买 + 最优卖) / 2，用盘口里没合并过的最优价）。
      const columns = layoutDomColumns(view.columns, size.width)
      const mid = midPrice(book.bestBid(), book.bestAsk())
      let nextHover: DomHover | null = null
      let hoverRow: number | null = null
      if (cursor && mid !== null && cursor.y >= 0 && cursor.y < size.height) {
        const row = rows[grid.indexAt(cursor.y)]
        const percent = row ? distanceFromMid(row.price, mid) : null
        const anchorColumn = columns.find((column) => column.id === 'price') ?? columns[0]
        if (row && percent !== null && anchorColumn) {
          hoverRow = row.index
          const i = grid.indexAt(cursor.y)
          const centered = (grid.topOf(i) + grid.topOf(i + 1) - HOVER_READOUT_HEIGHT) / 2
          const column = hit(cursor.x, cursor.y)?.column
          const chosen =
            view.trade?.placeable &&
            column &&
            DOM_ACTION_COLUMNS.includes(column) &&
            !(view.pairTrades && column === 'buys') &&
            !(column === 'mine' && mine.has(row.index))
              ? (view.trade.forceStop ? clickStop : clickOrder)({ column, ticks: row.index * view.step, ...touch() })
              : null
          nextHover = {
            ...(chosen
              ? {
                  order: {
                    side: chosen.side,
                    kind: chosen.kind,
                    price: row.price.toFixed(view.decimals),
                  },
                }
              : {}),
            price: row.price,
            percent: Math.round(percent * 100) / 100,
            left: anchorColumn.x,
            right: anchorColumn.x + anchorColumn.width,
            y: Math.min(Math.max(0, centered), Math.max(0, size.height - HOVER_READOUT_HEIGHT)),
          }
        }
      }
      const time = Math.max(now, env.now())
      const signalRows =
        view.signalSettings && best !== null
          ? signals.rows(rows, view.signalSettings, view.tick, view.step, time)
          : undefined
      signalWake = Infinity
      if (signalRows) {
        // 休市也要淡出最近成交、让挂撤和补单到点消失、按交易日切换分布。
        const day = 86400000
        const boundary = Number(view.signalSettings?.sessionBoundaryUtcMinutes || 0) * 60000
        signalWake = (Math.floor((time - boundary) / day) + 1) * day + boundary
        for (const signal of signalRows.values()) {
          if (signal.recent !== undefined) {
            signalWake = time + 1
            break
          }
          if (signal.bidChanges !== undefined || signal.askChanges !== undefined || signal.label?.includes('↻')) {
            signalWake = Math.min(signalWake, (Math.floor(time / 1000) + 1) * 1000)
          }
        }
        report({ alarm: signals.alarm, signalTotal: signals.total })
      } else if (status.signalTotal) report({ signalTotal: '' })
      const pressure = depthPressure(rows)
      const shown = pressure !== null && best !== null
      report({
        pressure: shown ? Math.round(pressure.share * 100) : null,
        bidTotal: shown ? formatAmount(pressure.buy, view.format) : '',
        askTotal: shown ? formatAmount(pressure.sell, view.format) : '',
        follow: anchor === null,
      })
      const dragged = drag && drag.to !== drag.from ? mine.get(drag.from) : undefined
      // 不透明画布：Chrome 才给文字做子像素抗锯齿（跟页面文字一样清楚），透明画布只有灰度抗锯齿。
      const g = env.canvas.getContext('2d', { alpha: false })!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      // 文字对齐整像素要知道像素比（dom-draw 的 text）。
      Object.assign(g, { ratio: size.ratio })
      if (orders && (!queues || queueStep !== view.step)) {
        queueStep = view.step
        queues = groupOrders(orders, view.tick, view.step)
      }
      if (sim && queues) updateAhead()
      drawDom(g, best === null ? [] : rows, columns, {
        queues,
        pointer: cursor,
        onLot: (order, priority) => {
          if (nextHover && cursor?.ctrl) nextHover.lot = { ...order, priority }
        },
        quoteOrders: view.units === 'usd',
        width: size.width,
        height: size.height,
        rowHeight,
        grid,
        signalRows,
        pairTrades: view.pairTrades,
        runningDelta: view.runningDelta,
        edgeAmounts: view.edgeAmounts,
        pressureShare: view.pressureLine ? pressure?.share : null,
        palette: view.palette,
        sensitivity: view.sensitivity,
        decimals: view.decimals,
        font: view.font,
        flow: view.flow,
        flowDisplay: view.flowDisplay,
        format: view.format,
        center: view.centerLine && { row: middle, ...view.centerLine },
        hoverRow: view.trade?.placeable ? null : hoverRow,
        linkedHoverRow: (() => {
          if (linkedHoverPrice === null || cursor !== null) return null
          const maxGap = view.step * view.tick * 1.0001
          let bestIndex: number | null = null
          let bestGap = Infinity
          for (const row of rows) {
            const gap = Math.abs(row.price - linkedHoverPrice)
            if (gap <= maxGap && gap < bestGap) {
              bestGap = gap
              bestIndex = row.index
            }
          }
          return bestIndex
        })(),
        trade: view.trade && {
          interactive: view.trade.interactive,
          hover: view.trade.placeable ? hover : null,
          dragging: new Set(drag && drag.to !== drag.from ? drag.ids : []),
          ghost: drag && dragged ? { index: drag.to, qty: dragged.buy + dragged.sell, buy: dragged.buy > 0 } : null,
        },
        position: view.position ? { ...view.position, tick: view.tick, step: view.step } : null,
      })
      // 读数写在 DOM 里：换了一档（或读数、位置变了）才回报，不是每动一个像素回报一次。
      const key = nextHover
        ? `${nextHover.lot?.id}|${nextHover.lot?.priority}|${nextHover.lot?.remaining}|${nextHover.order?.side}|${nextHover.order?.kind}|${nextHover.order?.price}|${hoverRow}|${nextHover.percent}|${nextHover.left}|${nextHover.right}|${nextHover.y}`
        : ''
      if (key !== hoverKey) {
        hoverKey = key
        report({ hover: nextHover })
      }
    },
    dispose() {
      disposed = true
      clearInterval(sweep)
      stop()
      clearInterval(summarizer)
    },
  }
}

export function groupOrders(book: OrderEventBook, tick: number, step: number) {
  const levels = new Map<number, ReturnType<OrderEventBook['restingOrders']>>()
  // 先按实际报价排，同价维持接收顺序。合档不把较差报价插到队首。
  const resting = book
    .restingOrders()
    .sort((a, b) =>
      a.side !== b.side ? (a.side === 'buy' ? -1 : 1) : a.side === 'buy' ? b.price - a.price : a.price - b.price,
    )
  for (const order of resting) {
    const index = (order.side === 'buy' ? bidBucket : askBucket)(Math.round(order.price / tick), step)
    const queue = levels.get(index)
    if (queue) queue.push(order)
    else levels.set(index, [order])
  }
  return levels
}
