import { tradeBars, type Bar, type Datafeed, type Trade, type TradeBarRule, type TradeBars } from '@katanaview/chart'

// 逐笔建柱的数据服务（#101、#102）：在订单流 Worker 里按天取逐笔、建柱，再接着实时成交往下建；图表只收建好的柱。
// 柱每个 UTC 日开头断开（图表包决策记录 0011），所以按整天取：先建今天（从 0 点到现在），出图，再一天一天往前补到「加载天数」
// （照 ATAS 每个周期的默认加载天数）。今天的柱要从 0 点算起，没法先出最近的几根；建的时候报进度。
// 先订实时再取历史：取历史期间到的实时成交先排着，今天建完再接上，按「历史取到的最后一毫秒 + 那一毫秒的成交 id」去重。

export const DAY = 86_400_000
/** 取逐笔的时间窗：一次一分钟；一个窗里的成交撞上上限（可能被截掉了一段）就把窗减半重取，取到了再慢慢放回一分钟。 */
const WINDOW = 60_000
const LIMIT = 50_000
/** 一天最多建多少根：再多是柱子设得太小，图也看不清，还会把内存吃满。 */
export const MAX_BARS_PER_DAY = 20_000
/** 连续算多久让一下，好处理关闭这类消息（毫秒）。 */
const SLICE_MS = 50

export type SeriesOptions = { symbol: string; rule: TradeBarRule; tickSize: number; days: number }

/**
 * 服务往外报的事：
 * - building：正在建第 day 天（0 是今天，1 是昨天…）的柱，done 是这一天建到了几成。
 * - bars：今天的柱建好了（整份），之后的实时更新按它的序号。
 * - update：实时成交改了今天的柱：从第 from 根起换成 bars（第一根可能是改最后一根，其余是新开的）。
 * - older：更早的一天建好了，接在左边。
 * - done：加载天数都补完了，或者再往前没有成交了。
 * - live：实时连接的状态；error：建不下去了。
 */
export type SeriesEvent =
  | { type: 'building'; day: number; done: number }
  | { type: 'bars'; bars: Bar[] }
  | { type: 'update'; from: number; bars: Bar[] }
  | { type: 'older'; bars: Bar[] }
  | { type: 'done' }
  | { type: 'live'; live: boolean; message?: string }
  | { type: 'error'; message: string }

/** 时钟与让步：now 是现在的 epoch 毫秒（决定今天是哪天），clock 是单调时钟（切片用），pause 让出线程一下。 */
export type SeriesEnv = { now(): number; clock(): number; pause(): Promise<void> }

class TooDense extends Error {}

/** 打开一条柱序列：订实时、建今天、往前补；返回关闭函数（取消进行中的请求、退订）。 */
export function openTradeSeries(feed: Datafeed, options: SeriesOptions, emit: (event: SeriesEvent) => void, env: SeriesEnv): () => void {
  const getTrades = feed.getTrades?.bind(feed)
  const subscribeTrades = feed.subscribeTrades?.bind(feed)
  if (!getTrades || !subscribeTrades) {
    emit({ type: 'error', message: '这个数据源没有逐笔成交，建不了非时间柱。' })
    return () => {}
  }
  const abort = new AbortController()
  const { signal } = abort
  const { symbol, rule, tickSize } = options
  const today = tradeBars(rule, tickSize)
  // 今天的历史取到哪一毫秒、那一毫秒有哪几笔：实时成交里早于它的、同一毫秒已经算过的不再算。
  let edge = { time: -Infinity, ids: new Set<string>() }
  let queue: Trade[] | null = []

  const absorb = (batch: readonly Trade[]) => today.push(batch.filter((trade) => trade.time > edge.time || (trade.time === edge.time && !edge.ids.has(trade.id))))
  const unsubscribe = subscribeTrades({ symbol }, (batch) => {
    if (signal.aborted) return
    if (queue) { queue.push(...batch); return }
    const from = absorb(batch)
    if (from < today.bars.length) emit({ type: 'update', from, bars: today.bars.slice(from) })
  }, (live, message) => { if (!signal.aborted) emit({ type: 'live', live, message }) })

  const end = env.now()
  const start = Math.floor(end / DAY) * DAY

  /** 把 [from, to] 的逐笔按时间窗取来建进 builder；onTrades 看每一批（今天用它记历史的边）。 */
  const load = async (builder: TradeBars, day: number, from: number, to: number, onTrades?: (trades: readonly Trade[]) => void) => {
    let at = from
    let span = WINDOW
    let slice = env.clock()
    while (at <= to) {
      const until = Math.min(at + span - 1, to)
      const trades = await getTrades({ symbol, start: at, end: until, limit: LIMIT, signal })
      if (signal.aborted) return
      if (trades.length >= LIMIT) {
        if (until === at) throw new Error(`成交太密：同一毫秒超过 ${LIMIT} 笔，取不全。`)
        span = Math.max(1, Math.floor(span / 2))
        continue
      }
      builder.push(trades)
      if (builder.bars.length > MAX_BARS_PER_DAY) throw new TooDense()
      onTrades?.(trades)
      at = until + 1
      span = Math.min(WINDOW, span * 2)
      if (env.clock() - slice >= SLICE_MS) {
        emit({ type: 'building', day, done: (at - from) / (to - from + 1) })
        await env.pause()
        if (signal.aborted) return
        slice = env.clock()
      }
    }
  }

  void (async () => {
    try {
      emit({ type: 'building', day: 0, done: 0 })
      await load(today, 0, start, end, (trades) => {
        if (trades.length === 0) return
        const last = trades[trades.length - 1].time
        if (last > edge.time) edge = { time: last, ids: new Set() }
        for (let i = trades.length - 1; i >= 0 && trades[i].time === last; i--) edge.ids.add(trades[i].id)
      })
      if (signal.aborted) return
      const queued = queue ?? []
      queue = null
      absorb(queued)
      emit({ type: 'bars', bars: [...today.bars] })
      for (let day = 1; day < options.days; day++) {
        const older = tradeBars(rule, tickSize)
        const from = start - day * DAY
        emit({ type: 'building', day, done: 0 })
        await load(older, day, from, from + DAY - 1)
        if (signal.aborted) return
        if (older.bars.length === 0) break
        emit({ type: 'older', bars: [...older.bars] })
      }
      emit({ type: 'done' })
    } catch (error) {
      if (signal.aborted) return
      emit({ type: 'error', message: error instanceof TooDense
        ? `柱太密：一天超过 ${MAX_BARS_PER_DAY.toLocaleString('en-US')} 根。把柱子调大一些。`
        : error instanceof Error ? error.message : String(error) })
    }
  })()

  return () => {
    abort.abort()
    unsubscribe()
  }
}
